package services

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

var (
	ErrShiftOverlap   = errors.New("el agente ya tiene un turno asignado que se solapa en ese horario")
	ErrShiftNotFound  = errors.New("turno no encontrado")
	ErrShiftInvalid   = errors.New("datos del turno inválidos")
	ErrAgentNotFound  = errors.New("agente no encontrado o inactivo")
)

var shiftColorPalette = []string{
	"#129b6f", // Verde esmeralda
	"#3b82f6", // Azul brillante
	"#9353d3", // Violeta
	"#e07b24", // Naranja cálido
	"#2563a8", // Azul cobalto
	"#c0392b", // Rojo carmesí
	"#0d9488", // Verde azulado
	"#d97706", // Ámbar
	"#7c3aed", // Púrpura
	"#db2777", // Rosa intenso
	"#0284c7", // Celeste profundo
	"#4f46e5", // Índigo
}

var defaultGuardSpecialties = []string{
	"Odontología",
	"SNOMED CT",
	"Administración",
	"Sistemas",
	"Otra",
}

type ShiftServiceConfig struct {
	HighLoadThreshold int
	LowResolutionPct  float64
	Timezone          string
}

const (
	maxRecurrenceOccurrences = 180
	maxRecurrenceHorizonDays = 366
	maxRecurrenceInterval    = 12
)

type ShiftService interface {
	ListShifts(filter models.ShiftFilter, viewer models.ShiftViewer) (*models.ShiftListResponse, error)
	GetShiftByID(id primitive.ObjectID, viewer models.ShiftViewer) (*models.ShiftResponse, error)
	CreateShift(actorID primitive.ObjectID, req models.CreateShiftRequest) (*models.ShiftResponse, error)
	UpdateShift(id primitive.ObjectID, req models.UpdateShiftRequest) (*models.ShiftResponse, error)
	DeleteShift(id primitive.ObjectID, scope string) (int, error)
}

type shiftService struct {
	repo              repositories.ShiftRepository
	highLoadThreshold int
	lowResolutionPct  float64
	location          *time.Location
}

func NewShiftService(repo repositories.ShiftRepository, cfg ShiftServiceConfig) ShiftService {
	highLoad := cfg.HighLoadThreshold
	if highLoad <= 0 {
		highLoad = 15
	}
	lowRes := cfg.LowResolutionPct
	if lowRes <= 0 {
		lowRes = 40
	}
	loc, err := time.LoadLocation(strings.TrimSpace(cfg.Timezone))
	if err != nil || loc == nil {
		loc = time.FixedZone("ART", -3*3600)
	}

	return &shiftService{
		repo:              repo,
		highLoadThreshold: highLoad,
		lowResolutionPct:  lowRes,
		location:          loc,
	}
}

func (s *shiftService) ListShifts(filter models.ShiftFilter, viewer models.ShiftViewer) (*models.ShiftListResponse, error) {
	agents, err := s.repo.GetActiveAgents()
	if err != nil {
		return nil, err
	}
	tags, _ := s.repo.GetTags()

	now := time.Now().UTC()
	agentMap, agentOptions := buildAgentCatalog(agents, tags, now)
	specialties := buildSpecialtiesList(tags, agentOptions)

	if filter.NoAgentsSelected {
		return &models.ShiftListResponse{
			Shifts:      []models.ShiftResponse{},
			KPIs:        models.ShiftKPIs{},
			Agents:      agentOptions,
			Specialties: specialties,
		}, nil
	}

	shifts, err := s.repo.FindShifts(filter)
	if err != nil {
		return nil, err
	}

	// Calcular la ventana UTC total cubierta por todos los turnos para consultar actividad en lote
	var minUTC, maxUTC time.Time
	agentIDSet := make(map[primitive.ObjectID]struct{}, len(shifts))
	windows := make([][2]time.Time, len(shifts))

	for i, sh := range shifts {
		startUTC, endUTC, ok := s.shiftWindowUTC(sh.Date, sh.StartTime, sh.EndTime)
		if !ok {
			continue
		}
		windows[i] = [2]time.Time{startUTC, endUTC}
		agentIDSet[sh.AgentID] = struct{}{}
		if minUTC.IsZero() || startUTC.Before(minUTC) {
			minUTC = startUTC
		}
		if maxUTC.IsZero() || endUTC.After(maxUTC) {
			maxUTC = endUTC
		}
	}

	activity := &repositories.ShiftActivityData{}
	if len(agentIDSet) > 0 && !minUTC.IsZero() && maxUTC.After(minUTC) {
		ids := make([]primitive.ObjectID, 0, len(agentIDSet))
		for id := range agentIDSet {
			ids = append(ids, id)
		}
		if fetched, fetchErr := s.repo.FetchActivityInWindow(ids, minUTC, maxUTC); fetchErr == nil && fetched != nil {
			activity = fetched
		}
	}

	responses := make([]models.ShiftResponse, 0, len(shifts))
	totalResolved := 0
	totalAlerts := 0

	for i, sh := range shifts {
		metrics := computeShiftMetrics(sh.AgentID, windows[i][0], windows[i][1], activity)
		alerts := []string{}
		if viewer.CanViewAlertsFor(sh.AgentID) {
			alerts = s.evaluateAlerts(metrics)
		}

		agentOpt := resolveAgentOption(sh.AgentID, agentMap)
		responses = append(responses, models.ShiftResponse{
			ID:                sh.ID.Hex(),
			AgentID:           sh.AgentID.Hex(),
			AgentName:         agentOpt.Name,
			AgentShortName:    agentOpt.ShortName,
			AgentColor:        agentOpt.Color,
			Date:              sh.Date,
			StartTime:         sh.StartTime,
			EndTime:           sh.EndTime,
			DurationHours:     sh.DurationHours,
			Specialty:         normalizeSpecialtyName(sh.Specialty),
			IsRecurring:       sh.IsRecurring,
			RecurrenceGroupID: sh.RecurrenceGroupID,
			RecurrenceRule:    sh.RecurrenceRule,
			InternalNotes:     sh.InternalNotes,
			Metrics:           metrics,
			Alerts:            alerts,
		})

		totalResolved += metrics.Resolved
		totalAlerts += len(alerts)
	}

	// Agentes activos ahora (presencia real en línea desde UsersHSI)
	filterAgentSet := make(map[string]struct{}, len(filter.AgentIDs))
	for _, id := range filter.AgentIDs {
		filterAgentSet[id.Hex()] = struct{}{}
	}
	activeNow := 0
	for _, a := range agentOptions {
		if len(filterAgentSet) > 0 {
			if _, ok := filterAgentSet[a.ID]; !ok {
				continue
			}
		}
		if a.IsOnline {
			activeNow++
		}
	}

	return &models.ShiftListResponse{
		Shifts: responses,
		KPIs: models.ShiftKPIs{
			ScheduledShifts: len(responses),
			ActiveAgentsNow: activeNow,
			ResolvedTickets: totalResolved,
			ActiveAlerts:    totalAlerts,
		},
		Agents:      agentOptions,
		Specialties: specialties,
	}, nil
}

func (s *shiftService) GetShiftByID(id primitive.ObjectID, viewer models.ShiftViewer) (*models.ShiftResponse, error) {
	sh, err := s.repo.FindShiftByID(id)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, ErrShiftNotFound
		}
		return nil, err
	}

	agents, _ := s.repo.GetActiveAgents()
	tags, _ := s.repo.GetTags()
	agentMap, _ := buildAgentCatalog(agents, tags, time.Now().UTC())

	return s.hydrateSingleShift(sh, agentMap, viewer), nil
}

func (s *shiftService) CreateShift(actorID primitive.ObjectID, req models.CreateShiftRequest) (*models.ShiftResponse, error) {
	agentID, err := primitive.ObjectIDFromHex(strings.TrimSpace(req.AgentID))
	if err != nil {
		return nil, fmt.Errorf("%w: agentId inválido", ErrShiftInvalid)
	}

	if _, err := s.repo.FindAgentByID(agentID); err != nil {
		return nil, ErrAgentNotFound
	}

	dateStr, startStr, endStr, durationHours, err := validateShiftSchedule(req.Date, req.StartTime, req.EndTime)
	if err != nil {
		return nil, err
	}

	specialty := normalizeSpecialtyName(req.Specialty)
	if specialty == "" {
		return nil, fmt.Errorf("%w: la especialidad es obligatoria", ErrShiftInvalid)
	}

	notes := strings.TrimSpace(req.InternalNotes)
	if utf8.RuneCountInString(notes) > 200 {
		return nil, fmt.Errorf("%w: las notas internas no pueden superar los 200 caracteres", ErrShiftInvalid)
	}

	dates, normalizedRule, err := normalizeAndGenerateRecurrence(dateStr, req.Recurrence)
	if err != nil {
		return nil, err
	}

	if len(dates) == 1 && normalizedRule == nil {
		overlap, err := s.repo.FindOverlappingShift(agentID, dates[0], startStr, endStr, nil)
		if err != nil {
			return nil, err
		}
		if overlap != nil {
			return nil, formatOverlapError([]models.DBShift{*overlap})
		}

		dbShift := &models.DBShift{
			AgentID:       agentID,
			Date:          dates[0],
			StartTime:     startStr,
			EndTime:       endStr,
			DurationHours: durationHours,
			Specialty:     specialty,
			IsRecurring:   false,
			InternalNotes: notes,
			CreatedBy:     actorID,
		}

		created, err := s.repo.CreateShift(dbShift)
		if err != nil {
			return nil, err
		}

		agents, _ := s.repo.GetActiveAgents()
		tags, _ := s.repo.GetTags()
		agentMap, _ := buildAgentCatalog(agents, tags, time.Now().UTC())
		res := s.hydrateSingleShift(created, agentMap, models.ShiftViewer{UserID: actorID, Role: models.RoleOwner})
		res.CreatedCount = 1
		return res, nil
	}

	conflicts, err := s.repo.FindOverlappingShiftsForDates(agentID, dates, startStr, endStr, nil)
	if err != nil {
		return nil, err
	}
	if len(conflicts) > 0 {
		return nil, formatOverlapError(conflicts)
	}

	groupID := primitive.NewObjectID().Hex()
	toCreate := make([]models.DBShift, 0, len(dates))
	for _, d := range dates {
		ruleCopy := cloneRecurrenceRule(normalizedRule)
		toCreate = append(toCreate, models.DBShift{
			AgentID:           agentID,
			Date:              d,
			StartTime:         startStr,
			EndTime:           endStr,
			DurationHours:     durationHours,
			Specialty:         specialty,
			IsRecurring:       true,
			RecurrenceGroupID: groupID,
			RecurrenceRule:    ruleCopy,
			InternalNotes:     notes,
			CreatedBy:         actorID,
		})
	}

	createdShifts, err := s.repo.CreateShifts(toCreate)
	if err != nil {
		return nil, err
	}

	agents, _ := s.repo.GetActiveAgents()
	tags, _ := s.repo.GetTags()
	agentMap, _ := buildAgentCatalog(agents, tags, time.Now().UTC())
	res := s.hydrateSingleShift(&createdShifts[0], agentMap, models.ShiftViewer{UserID: actorID, Role: models.RoleOwner})
	res.CreatedCount = len(createdShifts)
	return res, nil
}

func (s *shiftService) UpdateShift(id primitive.ObjectID, req models.UpdateShiftRequest) (*models.ShiftResponse, error) {
	existing, err := s.repo.FindShiftByID(id)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, ErrShiftNotFound
		}
		return nil, err
	}

	agentID := existing.AgentID
	if rawAgent := strings.TrimSpace(req.AgentID); rawAgent != "" {
		parsed, parseErr := primitive.ObjectIDFromHex(rawAgent)
		if parseErr != nil {
			return nil, fmt.Errorf("%w: agentId inválido", ErrShiftInvalid)
		}
		if _, err := s.repo.FindAgentByID(parsed); err != nil {
			return nil, ErrAgentNotFound
		}
		agentID = parsed
	}

	dateStr := existing.Date
	if strings.TrimSpace(req.Date) != "" {
		dateStr = req.Date
	}
	startStr := existing.StartTime
	if strings.TrimSpace(req.StartTime) != "" {
		startStr = req.StartTime
	}
	endStr := existing.EndTime
	if strings.TrimSpace(req.EndTime) != "" {
		endStr = req.EndTime
	}

	dateStr, startStr, endStr, durationHours, err := validateShiftSchedule(dateStr, startStr, endStr)
	if err != nil {
		return nil, err
	}

	specialty := existing.Specialty
	if strings.TrimSpace(req.Specialty) != "" {
		specialty = normalizeSpecialtyName(req.Specialty)
	}
	if specialty == "" {
		return nil, fmt.Errorf("%w: la especialidad es obligatoria", ErrShiftInvalid)
	}

	notes := existing.InternalNotes
	if req.InternalNotes != nil {
		notes = strings.TrimSpace(*req.InternalNotes)
		if utf8.RuneCountInString(notes) > 200 {
			return nil, fmt.Errorf("%w: las notas internas no pueden superar los 200 caracteres", ErrShiftInvalid)
		}
	}

	scope, err := normalizeRecurrenceScope(req.Scope)
	if err != nil {
		return nil, err
	}

	ownerViewer := models.ShiftViewer{Role: models.RoleOwner}
	agents, _ := s.repo.GetActiveAgents()
	tags, _ := s.repo.GetTags()
	agentMap, _ := buildAgentCatalog(agents, tags, time.Now().UTC())

	// Caso A: El turno no pertenecía a ninguna serie recurrente
	if strings.TrimSpace(existing.RecurrenceGroupID) == "" {
		if req.Recurrence != nil && !isNoneRecurrence(req.Recurrence) {
			dates, normalizedRule, recErr := normalizeAndGenerateRecurrence(dateStr, req.Recurrence)
			if recErr != nil {
				return nil, recErr
			}

			conflicts, err := s.repo.FindOverlappingShiftsForDates(agentID, dates, startStr, endStr, []primitive.ObjectID{id})
			if err != nil {
				return nil, err
			}
			if len(conflicts) > 0 {
				return nil, formatOverlapError(conflicts)
			}

			groupID := primitive.NewObjectID().Hex()
			firstDate := dates[0]
			updated, err := s.repo.UpdateShift(id, bson.M{
				"agent_id":            agentID,
				"date":                firstDate,
				"start_time":          startStr,
				"end_time":            endStr,
				"duration_hours":      durationHours,
				"specialty":           specialty,
				"is_recurring":        true,
				"recurrence_group_id": groupID,
				"recurrence_rule":     cloneRecurrenceRule(normalizedRule),
				"internal_notes":      notes,
			})
			if err != nil {
				return nil, err
			}

			if len(dates) > 1 {
				extras := make([]models.DBShift, 0, len(dates)-1)
				for _, d := range dates[1:] {
					extras = append(extras, models.DBShift{
						AgentID:           agentID,
						Date:              d,
						StartTime:         startStr,
						EndTime:           endStr,
						DurationHours:     durationHours,
						Specialty:         specialty,
						IsRecurring:       true,
						RecurrenceGroupID: groupID,
						RecurrenceRule:    cloneRecurrenceRule(normalizedRule),
						InternalNotes:     notes,
						CreatedBy:         existing.CreatedBy,
					})
				}
				if _, err := s.repo.CreateShifts(extras); err != nil {
					return nil, err
				}
			}

			res := s.hydrateSingleShift(updated, agentMap, ownerViewer)
			res.UpdatedCount = len(dates)
			return res, nil
		}

		// Edición simple de turno no recurrente
		overlap, err := s.repo.FindOverlappingShift(agentID, dateStr, startStr, endStr, &id)
		if err != nil {
			return nil, err
		}
		if overlap != nil {
			return nil, formatOverlapError([]models.DBShift{*overlap})
		}

		setFields := bson.M{
			"agent_id":            agentID,
			"date":                dateStr,
			"start_time":          startStr,
			"end_time":            endStr,
			"duration_hours":      durationHours,
			"specialty":           specialty,
			"is_recurring":        false,
			"recurrence_group_id": "",
			"recurrence_rule":     nil,
			"internal_notes":      notes,
		}

		updated, err := s.repo.UpdateShift(id, setFields)
		if err != nil {
			return nil, err
		}
		res := s.hydrateSingleShift(updated, agentMap, ownerViewer)
		res.UpdatedCount = 1
		return res, nil
	}

	// Caso B: El turno pertenece a una serie recurrente
	if scope == models.RecurrenceScopeSingle {
		overlap, err := s.repo.FindOverlappingShift(agentID, dateStr, startStr, endStr, &id)
		if err != nil {
			return nil, err
		}
		if overlap != nil {
			return nil, formatOverlapError([]models.DBShift{*overlap})
		}

		setFields := bson.M{
			"agent_id":       agentID,
			"date":           dateStr,
			"start_time":     startStr,
			"end_time":       endStr,
			"duration_hours": durationHours,
			"specialty":      specialty,
			"internal_notes": notes,
		}
		if req.Recurrence != nil && isNoneRecurrence(req.Recurrence) {
			setFields["is_recurring"] = false
			setFields["recurrence_group_id"] = ""
			setFields["recurrence_rule"] = nil
		}

		updated, err := s.repo.UpdateShift(id, setFields)
		if err != nil {
			return nil, err
		}
		res := s.hydrateSingleShift(updated, agentMap, ownerViewer)
		res.UpdatedCount = 1
		return res, nil
	}

	// scope == "following" || scope == "all"
	fromDate := ""
	if scope == models.RecurrenceScopeFollowing {
		fromDate = existing.Date
	}
	targets, err := s.repo.FindShiftsByRecurrenceGroup(existing.RecurrenceGroupID, fromDate)
	if err != nil {
		return nil, err
	}
	if len(targets) == 0 {
		targets = []models.DBShift{*existing}
	}

	targetIDs := make([]primitive.ObjectID, 0, len(targets))
	targetDates := make([]string, 0, len(targets))
	for _, t := range targets {
		targetIDs = append(targetIDs, t.ID)
		targetDates = append(targetDates, t.Date)
	}

	// Si el usuario quitó la recurrencia para following/all, conservar solo el turno actual sin recurrencia
	if req.Recurrence != nil && isNoneRecurrence(req.Recurrence) {
		conflicts, err := s.repo.FindOverlappingShiftsForDates(agentID, []string{dateStr}, startStr, endStr, targetIDs)
		if err != nil {
			return nil, err
		}
		if len(conflicts) > 0 {
			return nil, formatOverlapError(conflicts)
		}

		otherIDs := make([]primitive.ObjectID, 0, len(targetIDs))
		for _, tid := range targetIDs {
			if tid != id {
				otherIDs = append(otherIDs, tid)
			}
		}
		if len(otherIDs) > 0 {
			if _, err := s.repo.DeleteShiftsByIDs(otherIDs); err != nil {
				return nil, err
			}
		}

		updated, err := s.repo.UpdateShift(id, bson.M{
			"agent_id":            agentID,
			"date":                dateStr,
			"start_time":          startStr,
			"end_time":            endStr,
			"duration_hours":      durationHours,
			"specialty":           specialty,
			"is_recurring":        false,
			"recurrence_group_id": "",
			"recurrence_rule":     nil,
			"internal_notes":      notes,
		})
		if err != nil {
			return nil, err
		}
		res := s.hydrateSingleShift(updated, agentMap, ownerViewer)
		res.UpdatedCount = 1
		return res, nil
	}

	// Verificar si se debe regenerar la serie por cambio en regla de recurrencia o cambio de fecha
	shouldRegenerate := false
	var candidateRule *models.ShiftRecurrenceRule
	if req.Recurrence != nil && !isNoneRecurrence(req.Recurrence) {
		candidateRule = req.Recurrence
		if !recurrenceRulesEqual(existing.RecurrenceRule, candidateRule) || dateStr != existing.Date {
			shouldRegenerate = true
		}
	} else if dateStr != existing.Date && existing.RecurrenceRule != nil {
		candidateRule = existing.RecurrenceRule
		shouldRegenerate = true
	}

	if shouldRegenerate && candidateRule != nil {
		anchorDate := dateStr
		if scope == models.RecurrenceScopeAll && dateStr == existing.Date && len(targets) > 0 {
			anchorDate = targets[0].Date
		}
		newDates, normalizedRule, recErr := normalizeAndGenerateRecurrence(anchorDate, candidateRule)
		if recErr != nil {
			return nil, recErr
		}

		conflicts, err := s.repo.FindOverlappingShiftsForDates(agentID, newDates, startStr, endStr, targetIDs)
		if err != nil {
			return nil, err
		}
		if len(conflicts) > 0 {
			return nil, formatOverlapError(conflicts)
		}

		newGroupID := existing.RecurrenceGroupID
		if scope == models.RecurrenceScopeFollowing {
			newGroupID = primitive.NewObjectID().Hex()
		}

		if _, err := s.repo.DeleteShiftsByIDs(targetIDs); err != nil {
			return nil, err
		}

		toCreate := make([]models.DBShift, 0, len(newDates))
		primaryIdx := 0
		for idx, d := range newDates {
			if d == dateStr {
				primaryIdx = idx
			}
			shDoc := models.DBShift{
				AgentID:           agentID,
				Date:              d,
				StartTime:         startStr,
				EndTime:           endStr,
				DurationHours:     durationHours,
				Specialty:         specialty,
				IsRecurring:       true,
				RecurrenceGroupID: newGroupID,
				RecurrenceRule:    cloneRecurrenceRule(normalizedRule),
				InternalNotes:     notes,
				CreatedBy:         existing.CreatedBy,
			}
			toCreate = append(toCreate, shDoc)
		}
		toCreate[primaryIdx].ID = id

		createdShifts, err := s.repo.CreateShifts(toCreate)
		if err != nil {
			return nil, err
		}

		res := s.hydrateSingleShift(&createdShifts[primaryIdx], agentMap, ownerViewer)
		res.UpdatedCount = len(createdShifts)
		return res, nil
	}

	// Actualización en lote de horario / especialidad / notas / agente manteniendo las fechas existentes
	conflicts, err := s.repo.FindOverlappingShiftsForDates(agentID, targetDates, startStr, endStr, targetIDs)
	if err != nil {
		return nil, err
	}
	if len(conflicts) > 0 {
		return nil, formatOverlapError(conflicts)
	}

	setFields := bson.M{
		"agent_id":       agentID,
		"start_time":     startStr,
		"end_time":       endStr,
		"duration_hours": durationHours,
		"specialty":      specialty,
		"internal_notes": notes,
	}
	if _, err := s.repo.UpdateShiftsByIDs(targetIDs, setFields); err != nil {
		return nil, err
	}

	updated, err := s.repo.FindShiftByID(id)
	if err != nil {
		return nil, err
	}
	res := s.hydrateSingleShift(updated, agentMap, ownerViewer)
	res.UpdatedCount = len(targetIDs)
	return res, nil
}

func (s *shiftService) DeleteShift(id primitive.ObjectID, rawScope string) (int, error) {
	scope, err := normalizeRecurrenceScope(rawScope)
	if err != nil {
		return 0, err
	}

	if scope == models.RecurrenceScopeSingle {
		err := s.repo.DeleteShift(id)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return 0, ErrShiftNotFound
		}
		if err != nil {
			return 0, err
		}
		return 1, nil
	}

	existing, err := s.repo.FindShiftByID(id)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return 0, ErrShiftNotFound
		}
		return 0, err
	}

	if strings.TrimSpace(existing.RecurrenceGroupID) == "" {
		if err := s.repo.DeleteShift(id); err != nil {
			if errors.Is(err, mongo.ErrNoDocuments) {
				return 0, ErrShiftNotFound
			}
			return 0, err
		}
		return 1, nil
	}

	fromDate := ""
	if scope == models.RecurrenceScopeFollowing {
		fromDate = existing.Date
	}

	targets, err := s.repo.FindShiftsByRecurrenceGroup(existing.RecurrenceGroupID, fromDate)
	if err != nil {
		return 0, err
	}

	idSet := make(map[primitive.ObjectID]struct{}, len(targets)+1)
	ids := make([]primitive.ObjectID, 0, len(targets)+1)
	for _, t := range targets {
		if _, ok := idSet[t.ID]; !ok {
			idSet[t.ID] = struct{}{}
			ids = append(ids, t.ID)
		}
	}
	if _, ok := idSet[existing.ID]; !ok {
		ids = append(ids, existing.ID)
	}

	deleted, err := s.repo.DeleteShiftsByIDs(ids)
	if err != nil {
		return 0, err
	}
	if deleted == 0 {
		return 0, ErrShiftNotFound
	}
	return int(deleted), nil
}

func (s *shiftService) hydrateSingleShift(sh *models.DBShift, agentMap map[primitive.ObjectID]models.ShiftAgentOption, viewer models.ShiftViewer) *models.ShiftResponse {
	startUTC, endUTC, ok := s.shiftWindowUTC(sh.Date, sh.StartTime, sh.EndTime)
	activity := &repositories.ShiftActivityData{}
	if ok {
		if fetched, err := s.repo.FetchActivityInWindow([]primitive.ObjectID{sh.AgentID}, startUTC, endUTC); err == nil && fetched != nil {
			activity = fetched
		}
	}

	metrics := computeShiftMetrics(sh.AgentID, startUTC, endUTC, activity)
	alerts := []string{}
	if viewer.CanViewAlertsFor(sh.AgentID) {
		alerts = s.evaluateAlerts(metrics)
	}
	agentOpt := resolveAgentOption(sh.AgentID, agentMap)

	return &models.ShiftResponse{
		ID:                sh.ID.Hex(),
		AgentID:           sh.AgentID.Hex(),
		AgentName:         agentOpt.Name,
		AgentShortName:    agentOpt.ShortName,
		AgentColor:        agentOpt.Color,
		Date:              sh.Date,
		StartTime:         sh.StartTime,
		EndTime:           sh.EndTime,
		DurationHours:     sh.DurationHours,
		Specialty:         normalizeSpecialtyName(sh.Specialty),
		IsRecurring:       sh.IsRecurring,
		RecurrenceGroupID: sh.RecurrenceGroupID,
		RecurrenceRule:    sh.RecurrenceRule,
		InternalNotes:     sh.InternalNotes,
		Metrics:           metrics,
		Alerts:            alerts,
	}
}

func (s *shiftService) evaluateAlerts(m models.ShiftMetrics) []string {
	alerts := []string{}
	if m.Taken >= s.highLoadThreshold {
		alerts = append(alerts, models.ShiftAlertHighLoad)
	}
	if m.Taken > 0 {
		resolutionPct := (float64(m.Resolved) / float64(m.Taken)) * 100.0
		if resolutionPct < s.lowResolutionPct {
			alerts = append(alerts, models.ShiftAlertLowResolution)
		}
	}
	return alerts
}

func (s *shiftService) shiftWindowUTC(dateStr, startStr, endStr string) (time.Time, time.Time, bool) {
	startLocal, err := time.ParseInLocation("2006-01-02 15:04", dateStr+" "+startStr, s.location)
	if err != nil {
		return time.Time{}, time.Time{}, false
	}
	endLocal, err := time.ParseInLocation("2006-01-02 15:04", dateStr+" "+endStr, s.location)
	if err != nil {
		return time.Time{}, time.Time{}, false
	}
	return startLocal.UTC(), endLocal.UTC(), endLocal.After(startLocal)
}

func validateShiftSchedule(rawDate, rawStart, rawEnd string) (string, string, string, float64, error) {
	dateStr := strings.TrimSpace(rawDate)
	startStr := strings.TrimSpace(rawStart)
	endStr := strings.TrimSpace(rawEnd)

	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		return "", "", "", 0, fmt.Errorf("%w: formato de fecha inválido (use YYYY-MM-DD)", ErrShiftInvalid)
	}

	startMin, err := parseClockMinutes(startStr)
	if err != nil {
		return "", "", "", 0, fmt.Errorf("%w: hora de inicio inválida (use HH:mm)", ErrShiftInvalid)
	}
	endMin, err := parseClockMinutes(endStr)
	if err != nil {
		return "", "", "", 0, fmt.Errorf("%w: hora de fin inválida (use HH:mm)", ErrShiftInvalid)
	}
	if endMin <= startMin {
		return "", "", "", 0, fmt.Errorf("%w: la hora de fin debe ser posterior a la hora de inicio", ErrShiftInvalid)
	}

	durationHours := math.Round((float64(endMin-startMin)/60.0)*100) / 100
	return dateStr, formatClockMinutes(startMin), formatClockMinutes(endMin), durationHours, nil
}

func parseClockMinutes(hhmm string) (int, error) {
	t, err := time.Parse("15:04", hhmm)
	if err != nil {
		return 0, err
	}
	return t.Hour()*60 + t.Minute(), nil
}

func formatClockMinutes(total int) string {
	return fmt.Sprintf("%02d:%02d", total/60, total%60)
}

func normalizeRecurrenceScope(raw string) (string, error) {
	scope := strings.ToLower(strings.TrimSpace(raw))
	if scope == "" {
		return models.RecurrenceScopeSingle, nil
	}
	switch scope {
	case models.RecurrenceScopeSingle, models.RecurrenceScopeFollowing, models.RecurrenceScopeAll:
		return scope, nil
	default:
		return "", fmt.Errorf("%w: alcance de recurrencia inválido", ErrShiftInvalid)
	}
}

func isNoneRecurrence(rule *models.ShiftRecurrenceRule) bool {
	if rule == nil {
		return true
	}
	freq := strings.ToLower(strings.TrimSpace(rule.Frequency))
	return freq == "" || freq == models.RecurrenceFreqNone
}

func cloneRecurrenceRule(rule *models.ShiftRecurrenceRule) *models.ShiftRecurrenceRule {
	if rule == nil {
		return nil
	}
	cp := *rule
	if len(rule.DaysOfWeek) > 0 {
		cp.DaysOfWeek = append([]int(nil), rule.DaysOfWeek...)
	}
	return &cp
}

func recurrenceRulesEqual(a, b *models.ShiftRecurrenceRule) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(a.Frequency), strings.TrimSpace(b.Frequency)) {
		return false
	}
	intA := a.Interval
	if intA <= 0 {
		intA = 1
	}
	intB := b.Interval
	if intB <= 0 {
		intB = 1
	}
	if intA != intB {
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(a.EndType), strings.TrimSpace(b.EndType)) {
		return false
	}
	if strings.TrimSpace(a.UntilDate) != strings.TrimSpace(b.UntilDate) {
		return false
	}
	if a.Count != b.Count {
		return false
	}
	daysA := normalizeDaysOfWeek(a.DaysOfWeek)
	daysB := normalizeDaysOfWeek(b.DaysOfWeek)
	if len(daysA) != len(daysB) {
		return false
	}
	for i := range daysA {
		if daysA[i] != daysB[i] {
			return false
		}
	}
	return true
}

func normalizeDaysOfWeek(raw []int) []int {
	seen := make(map[int]struct{}, len(raw))
	out := make([]int, 0, len(raw))
	for _, d := range raw {
		if d < 0 || d > 6 {
			continue
		}
		if _, ok := seen[d]; ok {
			continue
		}
		seen[d] = struct{}{}
		out = append(out, d)
	}
	// Orden lunes a domingo (1,2,3,4,5,6,0)
	order := func(wd int) int {
		if wd == 0 {
			return 7
		}
		return wd
	}
	sort.Slice(out, func(i, j int) bool {
		return order(out[i]) < order(out[j])
	})
	return out
}

func normalizeAndGenerateRecurrence(startDateStr string, rawRule *models.ShiftRecurrenceRule) ([]string, *models.ShiftRecurrenceRule, error) {
	if isNoneRecurrence(rawRule) {
		return []string{startDateStr}, nil, nil
	}

	startDate, err := time.Parse("2006-01-02", startDateStr)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: fecha de inicio inválida", ErrShiftInvalid)
	}

	freq := strings.ToLower(strings.TrimSpace(rawRule.Frequency))
	switch freq {
	case models.RecurrenceFreqDaily, models.RecurrenceFreqWeekdays, models.RecurrenceFreqWeekly, models.RecurrenceFreqMonthly:
	default:
		return nil, nil, fmt.Errorf("%w: frecuencia de recurrencia inválida", ErrShiftInvalid)
	}

	interval := rawRule.Interval
	if interval <= 0 {
		interval = 1
	}
	if interval > maxRecurrenceInterval {
		return nil, nil, fmt.Errorf("%w: el intervalo de repetición no puede superar %d", ErrShiftInvalid, maxRecurrenceInterval)
	}

	var daysOfWeek []int
	switch freq {
	case models.RecurrenceFreqWeekdays:
		interval = 1
		daysOfWeek = []int{1, 2, 3, 4, 5}
	case models.RecurrenceFreqWeekly:
		daysOfWeek = normalizeDaysOfWeek(rawRule.DaysOfWeek)
		if len(daysOfWeek) == 0 {
			daysOfWeek = []int{int(startDate.Weekday())}
		}
	}

	endType := strings.ToLower(strings.TrimSpace(rawRule.EndType))
	if endType == "" {
		if strings.TrimSpace(rawRule.UntilDate) != "" {
			endType = models.RecurrenceEndUntil
		} else {
			endType = models.RecurrenceEndCount
		}
	}

	var untilDate time.Time
	count := rawRule.Count

	switch endType {
	case models.RecurrenceEndUntil:
		untilStr := strings.TrimSpace(rawRule.UntilDate)
		parsedUntil, parseErr := time.Parse("2006-01-02", untilStr)
		if parseErr != nil {
			return nil, nil, fmt.Errorf("%w: fecha de finalización inválida (use YYYY-MM-DD)", ErrShiftInvalid)
		}
		if parsedUntil.Before(startDate) {
			return nil, nil, fmt.Errorf("%w: la fecha de finalización debe ser igual o posterior a la fecha de inicio", ErrShiftInvalid)
		}
		maxUntil := startDate.AddDate(0, 0, maxRecurrenceHorizonDays)
		if parsedUntil.After(maxUntil) {
			return nil, nil, fmt.Errorf("%w: la recurrencia no puede superar 1 año desde la fecha de inicio", ErrShiftInvalid)
		}
		untilDate = parsedUntil
		count = 0

	case models.RecurrenceEndCount:
		if count < 1 || count > maxRecurrenceOccurrences {
			return nil, nil, fmt.Errorf("%w: la cantidad de turnos debe estar entre 1 y %d", ErrShiftInvalid, maxRecurrenceOccurrences)
		}

	default:
		return nil, nil, fmt.Errorf("%w: tipo de finalización de recurrencia inválido", ErrShiftInvalid)
	}

	normalized := &models.ShiftRecurrenceRule{
		Frequency:  freq,
		Interval:   interval,
		DaysOfWeek: daysOfWeek,
		EndType:    endType,
		Count:      count,
	}
	if endType == models.RecurrenceEndUntil {
		normalized.UntilDate = untilDate.Format("2006-01-02")
	}

	dates := make([]string, 0, 16)
	appendDate := func(d time.Time) error {
		if len(dates) >= maxRecurrenceOccurrences {
			return fmt.Errorf("%w: no se pueden programar más de %d turnos recurrentes a la vez", ErrShiftInvalid, maxRecurrenceOccurrences)
		}
		dates = append(dates, d.Format("2006-01-02"))
		return nil
	}

	switch freq {
	case models.RecurrenceFreqDaily:
		for k := 0; k < maxRecurrenceHorizonDays+1; k++ {
			d := startDate.AddDate(0, 0, k*interval)
			if endType == models.RecurrenceEndUntil && d.After(untilDate) {
				break
			}
			if err := appendDate(d); err != nil {
				return nil, nil, err
			}
			if endType == models.RecurrenceEndCount && len(dates) >= count {
				break
			}
		}

	case models.RecurrenceFreqWeekdays:
		for k := 0; k < maxRecurrenceHorizonDays*2; k++ {
			d := startDate.AddDate(0, 0, k)
			if endType == models.RecurrenceEndUntil && d.After(untilDate) {
				break
			}
			wd := d.Weekday()
			if wd >= time.Monday && wd <= time.Friday {
				if err := appendDate(d); err != nil {
					return nil, nil, err
				}
				if endType == models.RecurrenceEndCount && len(dates) >= count {
					break
				}
			}
		}

	case models.RecurrenceFreqWeekly:
		daySet := make(map[int]struct{}, len(daysOfWeek))
		for _, wd := range daysOfWeek {
			daySet[wd] = struct{}{}
		}
		offsetToMon := (int(startDate.Weekday()) + 6) % 7
		monday := startDate.AddDate(0, 0, -offsetToMon)

		for w := 0; w < 520; w += interval {
			weekStart := monday.AddDate(0, 0, w*7)
			if endType == models.RecurrenceEndUntil && weekStart.After(untilDate) {
				break
			}
			reachedLimit := false
			for dayOffset := 0; dayOffset < 7; dayOffset++ {
				d := weekStart.AddDate(0, 0, dayOffset)
				if d.Before(startDate) {
					continue
				}
				if endType == models.RecurrenceEndUntil && d.After(untilDate) {
					reachedLimit = true
					break
				}
				if _, match := daySet[int(d.Weekday())]; match {
					if err := appendDate(d); err != nil {
						return nil, nil, err
					}
					if endType == models.RecurrenceEndCount && len(dates) >= count {
						reachedLimit = true
						break
					}
				}
			}
			if reachedLimit {
				break
			}
		}

	case models.RecurrenceFreqMonthly:
		startY, startM, targetDay := startDate.Date()
		for k := 0; k < maxRecurrenceOccurrences+1; k++ {
			totalMonths := (int(startM) - 1) + k*interval
			y := startY + totalMonths/12
			m := time.Month(totalMonths%12 + 1)
			lastDayOfMonth := time.Date(y, m+1, 0, 0, 0, 0, 0, time.UTC).Day()
			day := targetDay
			if day > lastDayOfMonth {
				day = lastDayOfMonth
			}
			d := time.Date(y, m, day, 0, 0, 0, 0, time.UTC)
			if endType == models.RecurrenceEndUntil && d.After(untilDate) {
				break
			}
			if err := appendDate(d); err != nil {
				return nil, nil, err
			}
			if endType == models.RecurrenceEndCount && len(dates) >= count {
				break
			}
		}
	}

	if len(dates) == 0 {
		return nil, nil, fmt.Errorf("%w: la configuración de recurrencia no generó ninguna fecha válida", ErrShiftInvalid)
	}

	return dates, normalized, nil
}

func formatOverlapError(conflicts []models.DBShift) error {
	if len(conflicts) == 0 {
		return ErrShiftOverlap
	}
	first := conflicts[0]
	displayDate := first.Date
	if parsed, err := time.Parse("2006-01-02", first.Date); err == nil {
		displayDate = parsed.Format("02/01/2006")
	}
	if len(conflicts) == 1 {
		return fmt.Errorf("%w el %s (%s – %s)", ErrShiftOverlap, displayDate, first.StartTime, first.EndTime)
	}
	return fmt.Errorf("%w el %s (%s – %s) y en %d fecha(s) más", ErrShiftOverlap, displayDate, first.StartTime, first.EndTime, len(conflicts)-1)
}

func computeShiftMetrics(agentID primitive.ObjectID, startUTC, endUTC time.Time, activity *repositories.ShiftActivityData) models.ShiftMetrics {
	if activity == nil || startUTC.IsZero() || !endUTC.After(startUTC) {
		return models.ShiftMetrics{}
	}

	inWindow := func(ts time.Time) bool {
		return !ts.IsZero() && !ts.Before(startUTC) && !ts.After(endUTC)
	}

	takenSet := make(map[primitive.ObjectID]struct{})
	resolvedSet := make(map[primitive.ObjectID]struct{})
	resSecondsByTicket := make(map[primitive.ObjectID]int64)
	transferred := 0
	var lastAction *time.Time

	updateLast := func(ts time.Time) {
		if !inWindow(ts) {
			return
		}
		if lastAction == nil || ts.After(*lastAction) {
			cp := ts
			lastAction = &cp
		}
	}

	// 1. Tickets asignados o resueltos dentro de la ventana del turno
	for _, t := range activity.Tickets {
		if t.AssignedTo != nil && *t.AssignedTo == agentID {
			if inWindow(t.CreatedAt) || inWindow(t.UpdatedAt) {
				takenSet[t.ID] = struct{}{}
				if inWindow(t.UpdatedAt) {
					updateLast(t.UpdatedAt)
				} else {
					updateLast(t.CreatedAt)
				}
			}
		}

		if repositories.IsResolvedTicketState(t.StateID) && t.ResolvedBy != nil && *t.ResolvedBy == agentID && t.ResolvedAt != nil && inWindow(*t.ResolvedAt) {
			takenSet[t.ID] = struct{}{}
			resolvedSet[t.ID] = struct{}{}
			sec := int64(t.ResolvedAt.Sub(t.CreatedAt).Seconds())
			if sec < 0 {
				sec = 0
			}
			resSecondsByTicket[t.ID] = sec
			updateLast(*t.ResolvedAt)
		}
	}

	// 2. Mensajes reales del agente dentro del turno
	agentHex := agentID.Hex()
	for _, m := range activity.Messages {
		if m.SenderID == agentHex && inWindow(m.SentAt) {
			takenSet[m.TicketID] = struct{}{}
			updateLast(m.SentAt)
		}
	}

	// 3. Eventos en TicketEvents dentro del turno
	for _, ev := range activity.Events {
		if !inWindow(ev.CreatedAt) {
			continue
		}

		switch ev.EventType {
		case models.EventTicketAssigned:
			if ev.ActorID == agentID || (ev.ToAgentID != nil && *ev.ToAgentID == agentID) {
				takenSet[ev.TicketID] = struct{}{}
				updateLast(ev.CreatedAt)
			}

		case models.EventTicketMessageAgent:
			if ev.ActorID == agentID {
				takenSet[ev.TicketID] = struct{}{}
				updateLast(ev.CreatedAt)
			}

		case models.EventTransferCompleted:
			fromID := ev.ActorID
			if ev.FromAgentID != nil {
				fromID = *ev.FromAgentID
			}
			if fromID == agentID {
				transferred++
				takenSet[ev.TicketID] = struct{}{}
				updateLast(ev.CreatedAt)
			} else if ev.ToAgentID != nil && *ev.ToAgentID == agentID {
				takenSet[ev.TicketID] = struct{}{}
			}

		case models.EventTicketResolved:
			if ev.ResolvedByID != nil && *ev.ResolvedByID == agentID {
				takenSet[ev.TicketID] = struct{}{}
				resolvedSet[ev.TicketID] = struct{}{}
				if ev.ResolutionSeconds != nil && *ev.ResolutionSeconds >= 0 {
					resSecondsByTicket[ev.TicketID] = *ev.ResolutionSeconds
				}
				updateLast(ev.CreatedAt)
			}

		default:
			if ev.ActorID == agentID {
				updateLast(ev.CreatedAt)
			}
		}
	}

	avgMinutes := 0
	if len(resSecondsByTicket) > 0 {
		var sumSec int64
		for _, sec := range resSecondsByTicket {
			sumSec += sec
		}
		avgSec := float64(sumSec) / float64(len(resSecondsByTicket))
		avgMinutes = int(math.Round(avgSec / 60.0))
	}

	return models.ShiftMetrics{
		Taken:                len(takenSet),
		Resolved:             len(resolvedSet),
		Transferred:          transferred,
		AvgResolutionMinutes: avgMinutes,
		LastActionAt:         lastAction,
	}
}

func buildAgentCatalog(agents []models.User, tags []models.DBTag, now time.Time) (map[primitive.ObjectID]models.ShiftAgentOption, []models.ShiftAgentOption) {
	catalogMap := make(map[primitive.ObjectID]models.ShiftAgentOption, len(agents))
	options := make([]models.ShiftAgentOption, 0, len(agents))

	for idx, a := range agents {
		fullName := repositories.FormatAgentFullName(&a, a.Username)
		shortName := extractShortName(&a, fullName)
		spec := normalizeSpecialtyName(resolveSpecialization(a.Specialization, tags))
		color := shiftColorPalette[idx%len(shiftColorPalette)]

		opt := models.ShiftAgentOption{
			ID:             a.ID.Hex(),
			Name:           fullName,
			ShortName:      shortName,
			Username:       a.Username,
			Color:          color,
			Specialization: spec,
			IsOnline:       repositories.IsUserOnline(&a, now),
			IsActive:       a.IsActive,
		}
		catalogMap[a.ID] = opt
		options = append(options, opt)
	}

	sort.Slice(options, func(i, j int) bool {
		return strings.ToLower(options[i].Name) < strings.ToLower(options[j].Name)
	})

	return catalogMap, options
}

func resolveAgentOption(id primitive.ObjectID, catalog map[primitive.ObjectID]models.ShiftAgentOption) models.ShiftAgentOption {
	if opt, ok := catalog[id]; ok {
		return opt
	}
	colorIdx := int(id[11]) % len(shiftColorPalette)
	return models.ShiftAgentOption{
		ID:        id.Hex(),
		Name:      "Agente",
		ShortName: "Agente",
		Color:     shiftColorPalette[colorIdx],
	}
}

func extractShortName(u *models.User, fullName string) string {
	if u != nil && strings.TrimSpace(u.FirstName) != "" {
		fields := strings.Fields(strings.TrimSpace(u.FirstName))
		if len(fields) > 0 {
			return fields[0]
		}
	}
	fields := strings.Fields(strings.TrimSpace(fullName))
	if len(fields) > 0 {
		return fields[0]
	}
	return fullName
}

func buildSpecialtiesList(tags []models.DBTag, agents []models.ShiftAgentOption) []string {
	seen := make(map[string]struct{})
	result := make([]string, 0, len(defaultGuardSpecialties)+len(tags))

	addSpec := func(raw string) {
		norm := normalizeSpecialtyName(raw)
		if norm == "" || isHexObjectID(norm) {
			return
		}
		key := strings.ToLower(norm)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		result = append(result, norm)
	}

	for _, d := range defaultGuardSpecialties {
		addSpec(d)
	}
	for _, t := range tags {
		addSpec(t.Name)
	}
	for _, a := range agents {
		addSpec(a.Specialization)
	}
	return result
}

func normalizeSpecialtyName(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	switch strings.ToLower(trimmed) {
	case "snomed ct", "snomed":
		return "SNOMED CT"
	case "odontologia", "odontología":
		return "Odontología"
	case "administracion", "administración":
		return "Administración"
	case "sistemas":
		return "Sistemas"
	case "otra", "otro", "otros":
		return "Otra"
	default:
		return trimmed
	}
}
