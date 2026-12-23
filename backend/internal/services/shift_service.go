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

type ShiftService interface {
	ListShifts(filter models.ShiftFilter) (*models.ShiftListResponse, error)
	GetShiftByID(id primitive.ObjectID) (*models.ShiftResponse, error)
	CreateShift(actorID primitive.ObjectID, req models.CreateShiftRequest) (*models.ShiftResponse, error)
	UpdateShift(id primitive.ObjectID, req models.UpdateShiftRequest) (*models.ShiftResponse, error)
	DeleteShift(id primitive.ObjectID) error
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

func (s *shiftService) ListShifts(filter models.ShiftFilter) (*models.ShiftListResponse, error) {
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
		alerts := s.evaluateAlerts(metrics)

		agentOpt := resolveAgentOption(sh.AgentID, agentMap)
		responses = append(responses, models.ShiftResponse{
			ID:             sh.ID.Hex(),
			AgentID:        sh.AgentID.Hex(),
			AgentName:      agentOpt.Name,
			AgentShortName: agentOpt.ShortName,
			AgentColor:     agentOpt.Color,
			Date:           sh.Date,
			StartTime:      sh.StartTime,
			EndTime:        sh.EndTime,
			DurationHours:  sh.DurationHours,
			Specialty:      normalizeSpecialtyName(sh.Specialty),
			IsRecurring:    sh.IsRecurring,
			InternalNotes:  sh.InternalNotes,
			NotifyOnStart:  sh.NotifyOnStart,
			Metrics:        metrics,
			Alerts:         alerts,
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

func (s *shiftService) GetShiftByID(id primitive.ObjectID) (*models.ShiftResponse, error) {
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

	return s.hydrateSingleShift(sh, agentMap), nil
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

	overlap, err := s.repo.FindOverlappingShift(agentID, dateStr, startStr, endStr, nil)
	if err != nil {
		return nil, err
	}
	if overlap != nil {
		return nil, fmt.Errorf("%w (%s – %s)", ErrShiftOverlap, overlap.StartTime, overlap.EndTime)
	}

	notifyOnStart := true
	if req.NotifyOnStart != nil {
		notifyOnStart = *req.NotifyOnStart
	}

	dbShift := &models.DBShift{
		AgentID:       agentID,
		Date:          dateStr,
		StartTime:     startStr,
		EndTime:       endStr,
		DurationHours: durationHours,
		Specialty:     specialty,
		IsRecurring:   req.IsRecurring,
		InternalNotes: notes,
		NotifyOnStart: notifyOnStart,
		CreatedBy:     actorID,
	}

	created, err := s.repo.CreateShift(dbShift)
	if err != nil {
		return nil, err
	}

	agents, _ := s.repo.GetActiveAgents()
	tags, _ := s.repo.GetTags()
	agentMap, _ := buildAgentCatalog(agents, tags, time.Now().UTC())
	return s.hydrateSingleShift(created, agentMap), nil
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

	isRecurring := existing.IsRecurring
	if req.IsRecurring != nil {
		isRecurring = *req.IsRecurring
	}

	notes := existing.InternalNotes
	if req.InternalNotes != nil {
		notes = strings.TrimSpace(*req.InternalNotes)
		if utf8.RuneCountInString(notes) > 200 {
			return nil, fmt.Errorf("%w: las notas internas no pueden superar los 200 caracteres", ErrShiftInvalid)
		}
	}

	notifyOnStart := existing.NotifyOnStart
	if req.NotifyOnStart != nil {
		notifyOnStart = *req.NotifyOnStart
	}

	overlap, err := s.repo.FindOverlappingShift(agentID, dateStr, startStr, endStr, &id)
	if err != nil {
		return nil, err
	}
	if overlap != nil {
		return nil, fmt.Errorf("%w (%s – %s)", ErrShiftOverlap, overlap.StartTime, overlap.EndTime)
	}

	setFields := bson.M{
		"agent_id":        agentID,
		"date":            dateStr,
		"start_time":      startStr,
		"end_time":        endStr,
		"duration_hours":  durationHours,
		"specialty":       specialty,
		"is_recurring":    isRecurring,
		"internal_notes":  notes,
		"notify_on_start": notifyOnStart,
	}

	updated, err := s.repo.UpdateShift(id, setFields)
	if err != nil {
		return nil, err
	}

	agents, _ := s.repo.GetActiveAgents()
	tags, _ := s.repo.GetTags()
	agentMap, _ := buildAgentCatalog(agents, tags, time.Now().UTC())
	return s.hydrateSingleShift(updated, agentMap), nil
}

func (s *shiftService) DeleteShift(id primitive.ObjectID) error {
	err := s.repo.DeleteShift(id)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return ErrShiftNotFound
	}
	return err
}

func (s *shiftService) hydrateSingleShift(sh *models.DBShift, agentMap map[primitive.ObjectID]models.ShiftAgentOption) *models.ShiftResponse {
	startUTC, endUTC, ok := s.shiftWindowUTC(sh.Date, sh.StartTime, sh.EndTime)
	activity := &repositories.ShiftActivityData{}
	if ok {
		if fetched, err := s.repo.FetchActivityInWindow([]primitive.ObjectID{sh.AgentID}, startUTC, endUTC); err == nil && fetched != nil {
			activity = fetched
		}
	}

	metrics := computeShiftMetrics(sh.AgentID, startUTC, endUTC, activity)
	alerts := s.evaluateAlerts(metrics)
	agentOpt := resolveAgentOption(sh.AgentID, agentMap)

	return &models.ShiftResponse{
		ID:             sh.ID.Hex(),
		AgentID:        sh.AgentID.Hex(),
		AgentName:      agentOpt.Name,
		AgentShortName: agentOpt.ShortName,
		AgentColor:     agentOpt.Color,
		Date:           sh.Date,
		StartTime:      sh.StartTime,
		EndTime:        sh.EndTime,
		DurationHours:  sh.DurationHours,
		Specialty:      normalizeSpecialtyName(sh.Specialty),
		IsRecurring:    sh.IsRecurring,
		InternalNotes:  sh.InternalNotes,
		NotifyOnStart:  sh.NotifyOnStart,
		Metrics:        metrics,
		Alerts:         alerts,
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
