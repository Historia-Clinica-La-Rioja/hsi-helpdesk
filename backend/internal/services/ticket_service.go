package services

import (
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

const CloseRequestCooldown = 5 * time.Minute
const AgentOnlineWindow = 65 * time.Second

var (
	PriorityNameToID = map[string]primitive.ObjectID{
		"Baja":    mustObjectID("6a2023742660243a1e9df8a8"),
		"Media":   mustObjectID("6a2023742660243a1e9df8a9"),
		"Alta":    mustObjectID("6a2023742660243a1e9df8aa"),
		"Crítica": mustObjectID("6a2023742660243a1e9df8ab"),
	}

	PriorityIDToName = map[primitive.ObjectID]string{
		mustObjectID("6a2023742660243a1e9df8a8"): "Baja",
		mustObjectID("6a2023742660243a1e9df8a9"): "Media",
		mustObjectID("6a2023742660243a1e9df8aa"): "Alta",
		mustObjectID("6a2023742660243a1e9df8ab"): "Crítica",
	}

	StateNameToID = map[string]primitive.ObjectID{
		"abierto":     mustObjectID("6a20234c2660243a1e9df8a3"),
		"en_progreso": mustObjectID("6a20234c2660243a1e9df8a4"),
		"resuelto":    mustObjectID("6a20234c2660243a1e9df8a6"),
		"cerrado":     mustObjectID("6a20234c2660243a1e9df8a6"),
		"transferido": mustObjectID("6a20234c2660243a1e9df8a5"),
		"reabierto":   mustObjectID("6a216e36c50ba547a89df8a3"),
	}

	StateIDToName = map[primitive.ObjectID]string{
		mustObjectID("6a20234c2660243a1e9df8a3"): "abierto",
		mustObjectID("6a20234c2660243a1e9df8a4"): "en_progreso",
		mustObjectID("6a20234c2660243a1e9df8a5"): "transferido",
		mustObjectID("6a20234c2660243a1e9df8a6"): "resuelto",
		mustObjectID("6a20234c2660243a1e9df8a7"): "resuelto",
		mustObjectID("6a216e36c50ba547a89df8a3"): "reabierto",
	}
)

func mustObjectID(hex string) primitive.ObjectID {
	id, err := primitive.ObjectIDFromHex(hex)
	if err != nil {
		panic(err)
	}
	return id
}

type TicketService interface {
	CreateTicket(createdBy primitive.ObjectID, req *models.APITicket) (*models.APITicket, error)
	GetTickets(userObjectID primitive.ObjectID, role string) ([]models.APITicket, error)
	GetTicket(ticketID primitive.ObjectID) (*models.APITicket, error)
	UpdateTicket(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, req *models.APITicket) (*models.APITicket, error)
	AddMessage(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, text string, attachments ...string) (*models.APIMessage, error)
	UpdateTicketStatus(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, newStatus string) (*models.APITicket, error)
	AssignTicket(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, agentObjectID primitive.ObjectID, reason string) (*models.APITicket, error)
	GetAgents() ([]models.APIAgent, error)
	GetTags() ([]models.Tag, error)
	ConfirmClose(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID) (*models.APITicket, error)
	RejectClose(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID) (*models.APITicket, error)
	ChangeTicketPriority(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, newPriority string) (*models.APITicket, error)
	RecordTransferAttempt(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, status, reason string, targetAgentID *primitive.ObjectID) error
}

type ticketService struct {
	ticketRepo   repositories.TicketRepository
	eventRepo    repositories.EventRepository
	emailService EmailService
}

func NewTicketService(ticketRepo repositories.TicketRepository, eventRepo repositories.EventRepository, emailSvc ...EmailService) TicketService {
	var es EmailService
	if len(emailSvc) > 0 {
		es = emailSvc[0]
	}
	return &ticketService{
		ticketRepo:   ticketRepo,
		eventRepo:    eventRepo,
		emailService: es,
	}
}

func (s *ticketService) recordEventAsync(ev *models.TicketEvent) {
	if s.eventRepo == nil || ev == nil {
		return
	}
	go func(e *models.TicketEvent) {
		_ = s.eventRepo.InsertTicketEvent(e)
	}(ev)
}

func (s *ticketService) CreateTicket(createdBy primitive.ObjectID, req *models.APITicket) (*models.APITicket, error) {
	if len(req.Tags) < 1 || len(req.Tags) > 5 {
		return nil, errors.New("el ticket debe tener entre 1 y 5 etiquetas")
	}

	user, _ := s.ticketRepo.FindUserByID(createdBy)
	var contactEmail string
	if user != nil && user.EmailVerified {
		if validEmail, err := ValidateEmailFormat(user.Email); err == nil {
			contactEmail = validEmail
		}
	}

	inst, err := s.ticketRepo.FindOrCreateInstitutionByName(req.Institution)
	if err != nil {
		return nil, fmt.Errorf("failed to resolve institution: %w", err)
	}

	priorityID := s.resolvePriorityID(req.Priority, PriorityNameToID["Media"])

	defaultTagNames := map[string]string{
		"6a4bb000a9ad10c7c59df8a3": "Acceso",
		"6a4bb000a9ad10c7c59df8a4": "Autenticación",
		"6a4bb000a9ad10c7c59df8a5": "Historia clínica",
		"6a4bb000a9ad10c7c59df8a6": "Odontología",
		"6a4bb000a9ad10c7c59df8a7": "Snomed CT",
		"6a4bb000a9ad10c7c59df8a8": "Administración",
		"6a4cfe0a923044c942ffc27b": "Facturación",
		"6a4bb000a9ad10c7c59df8aa": "Turnos",
	}

	tagIDs := make([]primitive.ObjectID, 0, len(req.Tags))
	for _, tagRef := range req.Tags {
		if objID, err := primitive.ObjectIDFromHex(tagRef); err == nil {
			if tag, err := s.ticketRepo.FindTagByID(objID); err == nil {
				tagIDs = append(tagIDs, tag.ID)
				continue
			}
			if knownName, ok := defaultTagNames[strings.ToLower(tagRef)]; ok {
				tagRef = knownName
			}
		}
		if tag, err := s.ticketRepo.FindOrCreateTagByName(tagRef); err == nil {
			tagIDs = append(tagIDs, tag.ID)
		}
	}

	attachments := req.Attachments
	if attachments == nil {
		attachments = []string{}
	}

	now := time.Now().UTC()
	dbTicket := &models.DBTicket{
		ID:            primitive.NewObjectID(),
		Title:         req.Title,
		Body:          req.Description,
		CreatedBy:     createdBy,
		AssignedTo:    nil,
		Institution:   inst.ID,
		Attachments:   attachments,
		Tags:          tagIDs,
		ContactEmail:  contactEmail,
		CreatedAt:     now,
		UpdatedAt:     now,
		PriorityID:    priorityID,
		StateID:       StateNameToID["abierto"],
		EditCount:     0,
		TransferCount: 0,
	}

	if err := s.ticketRepo.Create(dbTicket); err != nil {
		return nil, err
	}

	fullName := formatUserDisplayName(user, "Usuario HSI", false)
	username := createdBy.Hex()
	if user != nil && user.Username != "" {
		username = user.Username
	}

	s.recordAuditAsync(dbTicket.ID, createdBy, fmt.Sprintf("Usuario %s creó el ticket desde %s", fullName, inst.Name))
	s.recordEventAsync(&models.TicketEvent{
		TicketID:  dbTicket.ID,
		EventType: models.EventTicketCreated,
		ActorID:   createdBy,
		ActorRole: "user",
		ToState:   "abierto",
		Metadata: map[string]interface{}{
			"institution": inst.Name,
			"priority":    PriorityIDToName[priorityID],
		},
		CreatedAt: dbTicket.CreatedAt,
	})

	tagMap := s.getTagMap()
	resolvedTags := make([]string, 0, len(dbTicket.Tags))
	for _, tagID := range dbTicket.Tags {
		if name, exists := tagMap[tagID]; exists {
			resolvedTags = append(resolvedTags, name)
		} else {
			resolvedTags = append(resolvedTags, tagID.Hex())
		}
	}

	priorityName := PriorityIDToName[priorityID]
	if priorityName == "" {
		if dbPrio, err := s.ticketRepo.FindPriorityByID(priorityID); err == nil && dbPrio != nil {
			priorityName = dbPrio.Name
		} else {
			priorityName = req.Priority
		}
	}
	if strings.TrimSpace(priorityName) == "" {
		priorityName = "Media"
	}
	s.dispatchNewTicketToOnlineAgents(dbTicket, createdBy, fullName, inst.Name, priorityName, resolvedTags, now)

	req.ID = dbTicket.ID.Hex()
	req.UserID = username
	req.Institution = inst.Name
	req.Status = "abierto"
	req.CreatedAt = dbTicket.CreatedAt
	req.UpdatedAt = dbTicket.UpdatedAt
	req.EditCount = dbTicket.EditCount
	req.Tags = resolvedTags
	req.Attachments = attachments
	req.ContactEmail = contactEmail

	return req, nil
}

func (s *ticketService) GetTickets(userObjectID primitive.ObjectID, role string) ([]models.APITicket, error) {
	var filterID *primitive.ObjectID
	if strings.ToLower(role) == "user" {
		filterID = &userObjectID
	}

	dbTickets, err := s.ticketRepo.GetTickets(filterID)
	if err != nil {
		return nil, err
	}
	if len(dbTickets) == 0 {
		return []models.APITicket{}, nil
	}

	ticketIDs := make([]primitive.ObjectID, 0, len(dbTickets))
	userIDsSet := make(map[primitive.ObjectID]struct{})
	instIDsSet := make(map[primitive.ObjectID]struct{})

	for _, t := range dbTickets {
		ticketIDs = append(ticketIDs, t.ID)
		userIDsSet[t.CreatedBy] = struct{}{}
		instIDsSet[t.Institution] = struct{}{}
		if t.AssignedTo != nil {
			userIDsSet[*t.AssignedTo] = struct{}{}
		}
	}

	var (
		tagMap     map[primitive.ObjectID]string
		msgsByTick map[primitive.ObjectID][]models.DBMessage
		userCache  = make(map[primitive.ObjectID]*models.User, len(userIDsSet))
		instCache  = make(map[primitive.ObjectID]string, len(instIDsSet))
		wg         sync.WaitGroup
	)

	wg.Add(4)
	go func() {
		defer wg.Done()
		tagMap = s.getTagMap()
	}()
	go func() {
		defer wg.Done()
		if grouped, err := s.ticketRepo.GetMessagesByTicketIDs(ticketIDs); err == nil {
			msgsByTick = grouped
		}
	}()
	go func() {
		defer wg.Done()
		if users, err := s.ticketRepo.FindUsersByIDs(keysToSlice(userIDsSet)); err == nil {
			for i := range users {
				u := users[i]
				userCache[u.ID] = &u
			}
		}
	}()
	go func() {
		defer wg.Done()
		if insts, err := s.ticketRepo.FindInstitutionsByIDs(keysToSlice(instIDsSet)); err == nil {
			for _, inst := range insts {
				instCache[inst.ID] = inst.Name
			}
		}
	}()
	wg.Wait()

	missingSenderIDs := make(map[primitive.ObjectID]struct{})
	for _, msgs := range msgsByTick {
		for _, m := range msgs {
			if senderObjID, err := primitive.ObjectIDFromHex(m.SenderID); err == nil {
				if _, exists := userCache[senderObjID]; !exists {
					missingSenderIDs[senderObjID] = struct{}{}
				}
			}
		}
	}
	if len(missingSenderIDs) > 0 {
		if extraUsers, err := s.ticketRepo.FindUsersByIDs(keysToSlice(missingSenderIDs)); err == nil {
			for i := range extraUsers {
				u := extraUsers[i]
				userCache[u.ID] = &u
			}
		}
	}

	apiTickets := make([]models.APITicket, 0, len(dbTickets))
	for i := range dbTickets {
		dbT := &dbTickets[i]
		apiT := s.populateAPITicket(dbT, tagMap, userCache, instCache)
		if msgs := msgsByTick[dbT.ID]; len(msgs) > 0 {
			apiT.Messages = buildAPIMessages(msgs, userCache)
		}
		apiTickets = append(apiTickets, *apiT)
	}

	return apiTickets, nil
}

func (s *ticketService) GetTicket(ticketID primitive.ObjectID) (*models.APITicket, error) {
	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}
	return s.buildFullAPITicket(dbT), nil
}

func (s *ticketService) UpdateTicket(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, req *models.APITicket) (*models.APITicket, error) {
	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}
	if dbT.CreatedBy != userObjectID {
		return nil, errors.New("no tenés permisos para editar este ticket")
	}
	if StateIDToName[dbT.StateID] != "abierto" {
		return nil, errors.New("solo se pueden editar los tickets con estado abierto")
	}
	if dbT.EditCount >= 1 {
		return nil, errors.New("límite de 1 edición alcanzado")
	}

	dbMsgs, err := s.ticketRepo.GetMessagesByTicketID(ticketID)
	if err == nil {
		for _, msg := range dbMsgs {
			if isSupportRole(msg.Role) && !msg.IsAutoGenerated {
				return nil, errors.New("no se puede editar el ticket porque ya ha sido respondido por un agente")
			}
		}
	}

	dbT.Body = req.Description
	dbT.PriorityID = s.resolvePriorityID(req.Priority, dbT.PriorityID)
	dbT.EditCount++
	dbT.UpdatedAt = time.Now().UTC()

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Usuario HSI", false)
	s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Usuario %s editó el ticket", fullName))
	s.recordEventAsync(&models.TicketEvent{
		TicketID:  dbT.ID,
		EventType: models.EventTicketUpdated,
		ActorID:   userObjectID,
		ActorRole: strings.ToLower(role),
		FromState: "abierto",
		ToState:   "abierto",
		CreatedAt: dbT.UpdatedAt,
	})

	return s.buildFullAPITicket(dbT), nil
}

func (s *ticketService) AddMessage(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, text string, attachments ...string) (*models.APIMessage, error) {
	roleLower := strings.ToLower(role)

	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, fmt.Errorf("ticket not found: %w", err)
	}

	if dbT.CreatedBy != userObjectID {
		if dbT.AssignedTo != nil && *dbT.AssignedTo != userObjectID {
			return nil, errors.New("solo el agente asignado o el creador del ticket pueden responder")
		}
	}

	user, _ := s.ticketRepo.FindUserByID(userObjectID)
	fullName := formatUserDisplayName(user, "Usuario", false)

	status := StateIDToName[dbT.StateID]
	wasUnassigned := dbT.AssignedTo == nil
	wasResolved := status == "resuelto" || status == "cerrado"
	wasPending := dbT.PendingAgentReply
	now := time.Now().UTC().Truncate(time.Millisecond)
	msgID := primitive.NewObjectID()

	var (
		stateChangeAudit   string
		pendingStateEvent  *models.TicketEvent
		shouldNotifyAssign bool
		shouldNotifyAgent  bool
	)

	if isSupportRole(roleLower) {
		if dbT.FirstAgentReplyAt == nil {
			t := now
			dbT.FirstAgentReplyAt = &t
		}

		if wasResolved {
			dbT.StateID = StateNameToID["reabierto"]
			if dbT.AssignedTo == nil {
				dbT.AssignedTo = &userObjectID
			}
			dbT.ReopenedAt = &now
			dbT.ResolvedAt = nil
			dbT.ClosedAt = nil
			dbT.CloseRequested = false
			dbT.CloseRequestedBy = nil
			dbT.CloseRejectedAt = nil
			stateChangeAudit = fmt.Sprintf("Agente %s reabrió el ticket.", fullName)
			pendingStateEvent = &models.TicketEvent{
				TicketID:  ticketID,
				EventType: models.EventTicketReopened,
				ActorID:   userObjectID,
				ActorRole: roleLower,
				FromState: status,
				ToState:   "reabierto",
				CreatedAt: now,
			}
		} else if status == "abierto" || dbT.AssignedTo == nil {
			dbT.AssignedTo = &userObjectID
			dbT.StateID = StateNameToID["en_progreso"]
			stateChangeAudit = fmt.Sprintf("Agente %s tomó el ticket y comenzó a responder. Estado cambiado a En progreso.", fullName)
			agentID := userObjectID
			pendingStateEvent = &models.TicketEvent{
				TicketID:  ticketID,
				EventType: models.EventTicketAssigned,
				ActorID:   userObjectID,
				ActorRole: roleLower,
				ToAgentID: &agentID,
				FromState: status,
				ToState:   "en_progreso",
				CreatedAt: now,
			}
		} else if status == "reabierto" {
			if dbT.ReopenedAt != nil && !now.After(dbT.ReopenedAt.UTC().Truncate(time.Millisecond)) {
				now = dbT.ReopenedAt.UTC().Truncate(time.Millisecond).Add(time.Millisecond)
			}
			dbT.StateID = StateNameToID["en_progreso"]
			stateChangeAudit = fmt.Sprintf("Agente %s respondió al ticket reabierto. Estado cambiado a En progreso.", fullName)
			pendingStateEvent = &models.TicketEvent{
				TicketID:  ticketID,
				EventType: models.EventTicketUpdated,
				ActorID:   userObjectID,
				ActorRole: roleLower,
				FromState: "reabierto",
				ToState:   "en_progreso",
				CreatedAt: now,
			}
		}

		// Al responder el agente, el ticket deja de estar pendiente de respuesta
		dbT.PendingAgentReply = false

		if wasUnassigned && dbT.AssignedTo != nil && dbT.FirstAssignedAt == nil {
			assignedAt := now
			dbT.FirstAssignedAt = &assignedAt
			shouldNotifyAssign = true
		}
	} else if roleLower == "user" {
		// Si el usuario envía una respuesta luego de rechazar una solicitud de cierre, el timer queda obsoleto
		dbT.CloseRejectedAt = nil

		if wasResolved {
			dbT.StateID = StateNameToID["reabierto"]
			dbT.ReopenedAt = &now
			dbT.ResolvedAt = nil
			dbT.ClosedAt = nil
			dbT.CloseRequested = false
			dbT.CloseRequestedBy = nil
			stateChangeAudit = fmt.Sprintf("Usuario %s reabrió el ticket.", fullName)
			pendingStateEvent = &models.TicketEvent{
				TicketID:  ticketID,
				EventType: models.EventTicketReopened,
				ActorID:   userObjectID,
				ActorRole: roleLower,
				FromState: status,
				ToState:   "reabierto",
				CreatedAt: now,
			}
		}

		dbT.PendingAgentReply = true
		dbT.LastUserMessageID = &msgID

		// Notificar al agente responsable solo en el primer mensaje pendiente (o al reabrir un ticket resuelto)
		if dbT.AssignedTo != nil && (wasResolved || !wasPending) {
			if dbT.LastNotifiedMessageID == nil || *dbT.LastNotifiedMessageID != msgID {
				dbT.LastNotifiedMessageID = &msgID
				shouldNotifyAgent = true
			}
		}
	}

	dbT.UpdatedAt = now
	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, fmt.Errorf("error updating ticket: %w", err)
	}

	if stateChangeAudit != "" {
		s.recordAuditAsync(ticketID, userObjectID, stateChangeAudit)
	}
	if pendingStateEvent != nil {
		s.recordEventAsync(pendingStateEvent)
	}

	cleanAttachments := make([]string, 0, len(attachments))
	for _, att := range attachments {
		if trimmed := strings.TrimSpace(att); trimmed != "" {
			cleanAttachments = append(cleanAttachments, trimmed)
		}
	}

	dbMsg := &models.DBMessage{
		ID:          msgID,
		TicketID:    ticketID,
		SenderID:    userObjectID.Hex(),
		Role:        roleLower,
		Text:        text,
		Attachments: cleanAttachments,
		IsInternal:  false,
		SentAt:      now,
	}
	if err := s.ticketRepo.InsertMessage(dbMsg); err != nil {
		return nil, err
	}

	roleLabel := "Usuario"
	msgEventType := models.EventTicketMessageUser
	if isSupportRole(roleLower) {
		roleLabel = "Soporte Técnico"
		msgEventType = models.EventTicketMessageAgent
	}

	auditDesc := fmt.Sprintf("%s %s comentó el ticket", roleLabel, fullName)
	if len(cleanAttachments) > 0 {
		if strings.TrimSpace(text) == "" {
			auditDesc = fmt.Sprintf("%s %s adjuntó %d archivo(s) al ticket", roleLabel, fullName, len(cleanAttachments))
		} else {
			auditDesc = fmt.Sprintf("%s %s comentó el ticket con %d archivo(s) adjunto(s)", roleLabel, fullName, len(cleanAttachments))
		}
	}
	s.recordAuditAsync(ticketID, userObjectID, auditDesc)
	s.recordEventAsync(&models.TicketEvent{
		TicketID:  ticketID,
		EventType: msgEventType,
		ActorID:   userObjectID,
		ActorRole: roleLower,
		CreatedAt: now,
	})

	if s.emailService != nil {
		if isSupportRole(roleLower) && !dbMsg.IsInternal {
			s.emailService.CancelPendingAgentReplies(dbT.ID)
			if shouldNotifyAssign && dbT.AssignedTo != nil {
				s.dispatchTicketAssignedEmail(dbT, *dbT.AssignedTo, formatUserDisplayName(user, "Agente de Soporte", true), now)
			}
		} else if roleLower == "user" && shouldNotifyAgent && dbT.AssignedTo != nil {
			agentEmail, _ := s.resolveAgentRecipientEmail(*dbT.AssignedTo)
			if agentEmail != "" {
				s.emailService.NotifyAgentPendingReply(
					dbT.ID,
					dbMsg.ID,
					*dbT.AssignedTo,
					agentEmail,
					dbT.Title,
					fullName,
					dbMsg.Text,
					len(dbMsg.Attachments),
					dbMsg.SentAt,
					wasResolved,
				)
			} else {
				log.Printf("Agente %s sin correo verificado en UsersHSI; se omitió notificación de pendiente para ticket %s", dbT.AssignedTo.Hex(), dbT.ID.Hex())
			}
		}
	}

	apiMsg := &models.APIMessage{
		ID:          dbMsg.ID.Hex(),
		SenderID:    userObjectID.Hex(),
		Role:        roleLower,
		Content:     dbMsg.Text,
		Attachments: dbMsg.Attachments,
		CreatedAt:   dbMsg.SentAt,
	}
	if user != nil && user.Username != "" {
		apiMsg.SenderID = user.Username
	}

	return apiMsg, nil
}

func (s *ticketService) UpdateTicketStatus(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, newStatus string) (*models.APITicket, error) {
	roleLower := strings.ToLower(role)
	if roleLower == "user" {
		return nil, errors.New("solo el personal de soporte puede cambiar el estado de los tickets")
	}

	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}

	if isSupportRole(roleLower) && dbT.AssignedTo != nil && *dbT.AssignedTo != userObjectID {
		return nil, errors.New("solo el agente asignado puede cambiar el estado de este ticket")
	}

	now := time.Now().UTC()
	prevStatus := StateIDToName[dbT.StateID]
	dbT.UpdatedAt = now
	fullName := s.resolveUserDisplayName(userObjectID, "Agente de Soporte", false)
	statusLower := strings.ToLower(newStatus)

	if statusLower == "resuelto" || statusLower == "cerrado" {
		if prevStatus == "resuelto" || prevStatus == "cerrado" {
			return nil, errors.New("el ticket ya se encuentra resuelto")
		}
		if dbT.CloseRequested {
			return nil, errors.New("ya existe una solicitud de resolución pendiente de confirmación")
		}

		// 1. Verificar cooldown de 5 minutos tras un rechazo del usuario (si el usuario no respondió aún)
		if dbT.CloseRejectedAt != nil {
			elapsed := time.Since(*dbT.CloseRejectedAt)
			if elapsed < CloseRequestCooldown {
				remaining := CloseRequestCooldown - elapsed
				mins := int(remaining.Minutes())
				secs := int(remaining.Seconds()) % 60
				return nil, fmt.Errorf("el usuario rechazó la solicitud recientemente. Podrás volver a solicitar resolver el ticket en %02d:%02d o cuando el usuario envíe una respuesta", mins, secs)
			}
		}

		// 2. Verificar que un agente haya interactuado realmente (excluyendo el saludo automático de transferencia)
		dbMsgs, err := s.ticketRepo.GetMessagesByTicketID(ticketID)
		if err != nil {
			return nil, fmt.Errorf("error loading messages: %w", err)
		}
		hasAgentComment := false
		for _, msg := range dbMsgs {
			if isSupportRole(msg.Role) && !msg.IsAutoGenerated {
				if dbT.ReopenedAt != nil {
					if msg.SentAt.UTC().Truncate(time.Millisecond).After(dbT.ReopenedAt.UTC().Truncate(time.Millisecond)) {
						hasAgentComment = true
						break
					}
				} else {
					hasAgentComment = true
					break
				}
			}
		}
		if !hasAgentComment {
			if dbT.ReopenedAt != nil {
				return nil, errors.New("debes interactuar con el usuario al menos una vez luego de reabrir el ticket antes de poder solicitar resolverlo")
			}
			return nil, errors.New("debes responder al ticket al menos una vez antes de poder resolverlo")
		}

		dbT.CloseRequested = true
		dbT.CloseRequestedBy = &userObjectID
		dbT.CloseRejectedAt = nil
		if err := s.ticketRepo.Update(dbT); err != nil {
			return nil, err
		}

		s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Agente %s propuso resolver el ticket. Esperando confirmación del usuario.", fullName))
		s.recordEventAsync(&models.TicketEvent{
			TicketID:  dbT.ID,
			EventType: models.EventCloseRequested,
			ActorID:   userObjectID,
			ActorRole: roleLower,
			FromState: prevStatus,
			ToState:   prevStatus,
			CreatedAt: now,
		})
	} else {
		stateID, ok := StateNameToID[statusLower]
		if !ok {
			return nil, errors.New("estado de ticket inválido")
		}
		dbT.StateID = stateID
		if err := s.ticketRepo.Update(dbT); err != nil {
			return nil, err
		}

		s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Agente %s cambió el estado del ticket a %s", fullName, newStatus))
		s.recordEventAsync(&models.TicketEvent{
			TicketID:  dbT.ID,
			EventType: models.EventTicketUpdated,
			ActorID:   userObjectID,
			ActorRole: roleLower,
			FromState: prevStatus,
			ToState:   statusLower,
			CreatedAt: now,
		})
	}

	return s.buildFullAPITicket(dbT), nil
}

func (s *ticketService) AssignTicket(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, agentObjectID primitive.ObjectID, reason string) (*models.APITicket, error) {
	roleLower := strings.ToLower(role)
	if roleLower == "user" {
		return nil, errors.New("solo el personal de soporte puede reasignar tickets")
	}

	if agentObjectID == userObjectID {
		return nil, errors.New("no podés transferir un ticket a vos mismo")
	}

	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}

	currStatus := StateIDToName[dbT.StateID]
	if currStatus == "resuelto" || currStatus == "cerrado" {
		return nil, errors.New("no se puede transferir un ticket resuelto hasta que sea reabierto")
	}

	if isSupportRole(roleLower) && dbT.AssignedTo != nil && *dbT.AssignedTo != userObjectID {
		return nil, errors.New("solo el agente asignado puede reasignar este ticket")
	}

	if dbT.AssignedTo != nil && *dbT.AssignedTo == agentObjectID {
		return nil, errors.New("el ticket ya está asignado a este agente")
	}

	agent, err := s.ticketRepo.FindUserByID(agentObjectID)
	if err != nil {
		return nil, errors.New("el agente de destino no existe")
	}

	var prevAssignedID *primitive.ObjectID
	var fromAgentForEvent *primitive.ObjectID
	if dbT.AssignedTo != nil {
		prev := *dbT.AssignedTo
		prevAssignedID = &prev
		fromAgentForEvent = &prev
	} else {
		actor := userObjectID
		fromAgentForEvent = &actor
	}

	now := time.Now().UTC()
	dbT.AssignedTo = &agentObjectID
	dbT.StateID = StateNameToID["transferido"]
	dbT.TransferReason = reason
	dbT.TransferCount++
	dbT.UpdatedAt = now
	dbT.PendingAgentReply = false

	shouldNotifyAssign := false
	if prevAssignedID == nil && dbT.FirstAssignedAt == nil {
		assignedAt := now
		dbT.FirstAssignedAt = &assignedAt
		shouldNotifyAssign = true
	}

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Agente de Soporte", true)
	formattedAgentName := formatUserDisplayName(agent, agentObjectID.Hex(), true)

	desc := fmt.Sprintf("Agente %s reasignó el ticket a %s", fullName, formattedAgentName)
	if reason != "" {
		desc = fmt.Sprintf("%s. Motivo: %s", desc, reason)
	}
	s.recordAuditAsync(dbT.ID, userObjectID, desc)

	toAgent := agentObjectID
	s.recordEventAsync(&models.TicketEvent{
		TicketID:    dbT.ID,
		EventType:   models.EventTransferCompleted,
		ActorID:     userObjectID,
		ActorRole:   roleLower,
		FromAgentID: fromAgentForEvent,
		ToAgentID:   &toAgent,
		FromState:   currStatus,
		ToState:     "transferido",
		Reason:      strings.TrimSpace(reason),
		Metadata: map[string]interface{}{
			"transfer_number": dbT.TransferCount,
		},
		CreatedAt: now,
	})

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        fmt.Sprintf("Han transferido tu ticket a un usuario especializado en el tema que están tratando -> %s", formattedAgentName),
		Attachments: []string{},
		SentAt:      now,
	})

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:              primitive.NewObjectID(),
		TicketID:        ticketID,
		SenderID:        agentObjectID.Hex(),
		Role:            "agent",
		Text:            fmt.Sprintf("Hola soy %s, y ya puedo ver todo el historial de mensajes anteriores para continuar con la resolución de tu consulta.", formattedAgentName),
		Attachments:     []string{},
		SentAt:          now.Add(time.Second),
		IsAutoGenerated: true,
	})

	if s.emailService != nil {
		// Cancelar posibles reintentos de avisos pendientes dirigidos al agente anterior
		s.emailService.CancelPendingAgentReplies(dbT.ID)

		if shouldNotifyAssign {
			s.dispatchTicketAssignedEmail(dbT, agentObjectID, formattedAgentName, now)
		} else if prevAssignedID != nil {
			if recipient := s.resolveTicketRecipientEmail(dbT); recipient != "" {
				fromAgentName := s.resolveUserDisplayName(*prevAssignedID, fullName, true)
				s.emailService.NotifyTicketTransferred(
					dbT.ID,
					userObjectID,
					agentObjectID,
					recipient,
					dbT.Title,
					fromAgentName,
					formattedAgentName,
					reason,
					now,
				)
			}
		}
	}

	return s.buildFullAPITicket(dbT), nil
}

func (s *ticketService) RecordTransferAttempt(
	userObjectID primitive.ObjectID,
	role string,
	ticketID primitive.ObjectID,
	status, reason string,
	targetAgentID *primitive.ObjectID,
) error {
	roleLower := strings.ToLower(role)
	if !isSupportRole(roleLower) {
		return errors.New("solo el personal de soporte puede registrar intentos de transferencia")
	}
	if s.eventRepo == nil {
		return nil
	}

	if !strings.EqualFold(strings.TrimSpace(status), "failed") {
		return nil
	}

	fromAgent := userObjectID
	return s.eventRepo.InsertTicketEvent(&models.TicketEvent{
		TicketID:    ticketID,
		EventType:   models.EventTransferFailed,
		ActorID:     userObjectID,
		ActorRole:   roleLower,
		FromAgentID: &fromAgent,
		ToAgentID:   targetAgentID,
		Reason:      strings.TrimSpace(reason),
		CreatedAt:   time.Now().UTC(),
	})
}

func (s *ticketService) GetAgents() ([]models.APIAgent, error) {
	dbAgents, err := s.ticketRepo.GetAgents()
	if err != nil {
		return nil, err
	}
	if len(dbAgents) == 0 {
		return []models.APIAgent{}, nil
	}

	agentIDs := make([]primitive.ObjectID, 0, len(dbAgents))
	for _, a := range dbAgents {
		agentIDs = append(agentIDs, a.ID)
	}

	var (
		tags         []models.DBTag
		activeCounts map[primitive.ObjectID]int
		wg           sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		if t, err := s.ticketRepo.GetAllTags(); err == nil {
			tags = t
		}
	}()
	go func() {
		defer wg.Done()
		if counts, err := s.ticketRepo.CountActiveTicketsByAgents(agentIDs); err == nil {
			activeCounts = counts
		}
	}()
	wg.Wait()

	tagNames := make([]string, 0, len(tags))
	for _, tag := range tags {
		if isHexObjectID(tag.Name) {
			continue
		}
		tagNames = append(tagNames, tag.Name)
	}
	if len(tagNames) == 0 {
		tagNames = []string{
			"Acceso", "Autenticación", "Historia clínica",
			"Odontología", "Snomed CT", "Administración",
			"Facturacion", "Turnos",
		}
	}

	apiAgents := make([]models.APIAgent, 0, len(dbAgents))
	for _, dbA := range dbAgents {
		spec := dbA.Specialization
		if spec == "" {
			tagIndex := int(dbA.ID[11]) % len(tagNames)
			spec = tagNames[tagIndex]
		}
		spec = resolveSpecialization(spec, tags)

		apiAgents = append(apiAgents, models.APIAgent{
			ID:             dbA.ID.Hex(),
			Username:       dbA.Username,
			Role:           dbA.Role,
			IsActive:       dbA.IsActive,
			FirstName:      dbA.FirstName,
			LastName:       dbA.LastName,
			Specialization: spec,
			ActiveChats:    activeCounts[dbA.ID],
		})
	}

	return apiAgents, nil
}

func (s *ticketService) GetTags() ([]models.Tag, error) {
	dbTags, err := s.ticketRepo.GetAllTags()
	if err != nil {
		return nil, err
	}

	tags := make([]models.Tag, 0, len(dbTags))
	for _, t := range dbTags {
		if isHexObjectID(t.Name) {
			continue
		}
		tags = append(tags, models.Tag{
			ID:   t.ID,
			Name: t.Name,
		})
	}
	return tags, nil
}

func (s *ticketService) ConfirmClose(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID) (*models.APITicket, error) {
	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}
	if strings.ToLower(role) == "user" && dbT.CreatedBy != userObjectID {
		return nil, errors.New("no tenés permisos para confirmar el cierre de este ticket")
	}
	if !dbT.CloseRequested {
		return nil, errors.New("no se ha solicitado el cierre de este ticket")
	}

	prevStatus := StateIDToName[dbT.StateID]
	now := time.Now().UTC()
	resolvedBy := dbT.CloseRequestedBy
	if resolvedBy == nil {
		resolvedBy = dbT.AssignedTo
	}

	dbT.StateID = StateNameToID["resuelto"]
	dbT.ResolvedAt = &now
	dbT.ClosedAt = &now
	dbT.ResolvedBy = resolvedBy
	dbT.CloseRequested = false
	dbT.CloseRequestedBy = nil
	dbT.CloseRejectedAt = nil
	dbT.PendingAgentReply = false
	dbT.UpdatedAt = now

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	resSec := int64(now.Sub(dbT.CreatedAt).Seconds())
	if resSec < 0 {
		resSec = 0
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Usuario", false)
	s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Usuario %s aceptó resolver el ticket. Ticket Cerrado.", fullName))
	s.recordEventAsync(&models.TicketEvent{
		TicketID:          dbT.ID,
		EventType:         models.EventTicketResolved,
		ActorID:           userObjectID,
		ActorRole:         strings.ToLower(role),
		ResolvedByID:      resolvedBy,
		FromState:         prevStatus,
		ToState:           "resuelto",
		ResolutionSeconds: &resSec,
		CreatedAt:         now,
	})

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        "El usuario aceptó resolver el ticket. Ticket cerrado exitosamente.",
		Attachments: []string{},
		SentAt:      now,
	})

	apiTicket := s.buildFullAPITicket(dbT)

	if s.emailService != nil {
		s.emailService.CancelPendingAgentReplies(dbT.ID)

		if dbT.ResolvedAt != nil {
			if recipient := s.resolveTicketRecipientEmail(dbT); recipient != "" {
				resolverName := "Equipo de Soporte HSI"
				if dbT.ResolvedBy != nil {
					resolverName = s.resolveUserDisplayName(*dbT.ResolvedBy, resolverName, true)
				} else if apiTicket.AgentName != "" {
					resolverName = apiTicket.AgentName
				}

				resolutionText, resolutionAttachments := s.findLastAgentResolution(dbT.ID)

				s.emailService.NotifyTicketResolved(
					dbT.ID,
					userObjectID,
					recipient,
					dbT.Title,
					apiTicket.Tags,
					resolverName,
					resolutionText,
					resolutionAttachments,
					dbT.CreatedAt,
					*dbT.ResolvedAt,
				)
			}
		}
	}

	return apiTicket, nil
}

func (s *ticketService) RejectClose(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID) (*models.APITicket, error) {
	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}
	if strings.ToLower(role) == "user" && dbT.CreatedBy != userObjectID {
		return nil, errors.New("no tenés permisos para rechazar el cierre de este ticket")
	}
	if !dbT.CloseRequested {
		return nil, errors.New("no se ha solicitado el cierre de este ticket")
	}

	currStatus := StateIDToName[dbT.StateID]
	now := time.Now().UTC().Truncate(time.Millisecond)
	dbT.CloseRequested = false
	dbT.CloseRequestedBy = nil
	dbT.CloseRejectedAt = &now
	dbT.UpdatedAt = now

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Usuario", false)
	s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Usuario %s rechazó resolver el ticket. El ticket continúa abierto.", fullName))
	s.recordEventAsync(&models.TicketEvent{
		TicketID:  dbT.ID,
		EventType: models.EventCloseRejected,
		ActorID:   userObjectID,
		ActorRole: strings.ToLower(role),
		FromState: currStatus,
		ToState:   currStatus,
		CreatedAt: now,
	})

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        "El usuario rechazó la resolución del ticket. El ticket continúa abierto.",
		Attachments: []string{},
		SentAt:      now,
	})

	return s.buildFullAPITicket(dbT), nil
}

func (s *ticketService) ChangeTicketPriority(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, newPriority string) (*models.APITicket, error) {
	if strings.ToLower(role) == "user" {
		return nil, errors.New("solo el personal de soporte puede cambiar la prioridad de los tickets")
	}

	dbT, err := s.ticketRepo.GetTicketByID(ticketID)
	if err != nil {
		return nil, err
	}

	currStatus := StateIDToName[dbT.StateID]
	if currStatus == "resuelto" || currStatus == "cerrado" {
		return nil, errors.New("no se puede cambiar la prioridad de un ticket resuelto hasta que sea reabierto")
	}

	var lookupKey string
	switch strings.ToLower(newPriority) {
	case "baja":
		lookupKey = "Baja"
	case "media":
		lookupKey = "Media"
	case "alta":
		lookupKey = "Alta"
	case "urgente", "critica", "crítica":
		lookupKey = "Crítica"
	default:
		return nil, errors.New("prioridad inválida")
	}

	prioID, ok := PriorityNameToID[lookupKey]
	if !ok {
		return nil, errors.New("prioridad inválida")
	}

	if dbT.AssignedTo != nil && *dbT.AssignedTo != userObjectID {
		return nil, errors.New("solo el agente asignado a este ticket puede modificar su prioridad")
	}

	prevPriority := PriorityIDToName[dbT.PriorityID]
	wasUnassigned := dbT.AssignedTo == nil
	alreadyAssigned := dbT.AssignedTo != nil && *dbT.AssignedTo == userObjectID
	now := time.Now().UTC()

	dbT.PriorityID = prioID
	if !alreadyAssigned {
		dbT.AssignedTo = &userObjectID
	}

	shouldNotifyAssign := false
	if wasUnassigned && dbT.AssignedTo != nil && dbT.FirstAssignedAt == nil {
		assignedAt := now
		dbT.FirstAssignedAt = &assignedAt
		shouldNotifyAssign = true
	}
	dbT.UpdatedAt = now

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Agente de Soporte", true)
	msgText := fmt.Sprintf("El agente %s cambió la prioridad a %s y se autoasignó el ticket.", fullName, lookupKey)
	auditText := fmt.Sprintf("Agente %s cambió la prioridad a %s (Auto-asignado)", fullName, lookupKey)
	if alreadyAssigned {
		msgText = fmt.Sprintf("El agente %s cambió la prioridad a %s.", fullName, lookupKey)
		auditText = fmt.Sprintf("Agente %s cambió la prioridad a %s", fullName, lookupKey)
	}

	s.recordAuditAsync(dbT.ID, userObjectID, auditText)
	s.recordEventAsync(&models.TicketEvent{
		TicketID:  dbT.ID,
		EventType: models.EventPriorityChanged,
		ActorID:   userObjectID,
		ActorRole: strings.ToLower(role),
		FromState: currStatus,
		ToState:   currStatus,
		Metadata: map[string]interface{}{
			"from_priority": prevPriority,
			"to_priority":   lookupKey,
			"auto_assigned": !alreadyAssigned,
		},
		CreatedAt: now,
	})
	if !alreadyAssigned {
		agentID := userObjectID
		s.recordEventAsync(&models.TicketEvent{
			TicketID:  dbT.ID,
			EventType: models.EventTicketAssigned,
			ActorID:   userObjectID,
			ActorRole: strings.ToLower(role),
			ToAgentID: &agentID,
			FromState: currStatus,
			ToState:   currStatus,
			CreatedAt: now,
		})
	}

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        msgText,
		Attachments: []string{},
		SentAt:      now,
	})

	if s.emailService != nil && shouldNotifyAssign && dbT.AssignedTo != nil {
		s.dispatchTicketAssignedEmail(dbT, *dbT.AssignedTo, fullName, now)
	}

	return s.buildFullAPITicket(dbT), nil
}

// --- Helpers internos ---

func isAgentOnline(u *models.User, now time.Time) bool {
	if u == nil || !u.IsActive || u.DeletedAt != nil {
		return false
	}
	if u.IsOnlineForcedOff || u.LastSeenAt == nil {
		return false
	}
	return now.Sub(*u.LastSeenAt) <= AgentOnlineWindow
}

func (s *ticketService) dispatchNewTicketToOnlineAgents(
	dbT *models.DBTicket,
	creatorID primitive.ObjectID,
	creatorName, instName, priorityName string,
	resolvedTags []string,
	now time.Time,
) {
	if s.emailService == nil || dbT == nil {
		return
	}

	agents, err := s.ticketRepo.GetAgents()
	if err != nil {
		log.Printf("Error consultando agentes para notificar ticket nuevo %s: %v", dbT.ID.Hex(), err)
		return
	}

	sentRecipients := make(map[string]struct{})
	for i := range agents {
		ag := &agents[i]
		if ag.ID == creatorID {
			continue
		}
		if !isAgentOnline(ag, now) {
			continue
		}
		if !ag.EmailVerified {
			continue
		}
		validEmail, err := ValidateEmailFormat(ag.Email)
		if err != nil {
			continue
		}
		if _, dup := sentRecipients[validEmail]; dup {
			continue
		}
		sentRecipients[validEmail] = struct{}{}

		s.emailService.NotifyNewTicketToAgent(
			dbT.ID,
			creatorID,
			ag.ID,
			validEmail,
			dbT.Title,
			dbT.Body,
			instName,
			priorityName,
			resolvedTags,
			creatorName,
			len(dbT.Attachments),
			dbT.CreatedAt,
		)
	}
}

func (s *ticketService) dispatchTicketAssignedEmail(dbT *models.DBTicket, agentID primitive.ObjectID, agentName string, assignedAt time.Time) {
	if s.emailService == nil || dbT == nil {
		return
	}
	recipient := s.resolveTicketRecipientEmail(dbT)
	if recipient == "" {
		return
	}

	instName := ""
	if inst, err := s.ticketRepo.FindInstitutionByID(dbT.Institution); err == nil && inst != nil {
		instName = inst.Name
	}

	priorityName := "Media"
	if name, ok := PriorityIDToName[dbT.PriorityID]; ok {
		priorityName = name
	} else if dbPrio, err := s.ticketRepo.FindPriorityByID(dbT.PriorityID); err == nil && dbPrio != nil {
		priorityName = dbPrio.Name
	}

	s.emailService.NotifyTicketAssigned(
		dbT.ID,
		agentID,
		recipient,
		dbT.Title,
		instName,
		priorityName,
		agentName,
		assignedAt,
	)
}

func (s *ticketService) findLastAgentResolution(ticketID primitive.ObjectID) (string, int) {
	dbMsgs, err := s.ticketRepo.GetMessagesByTicketID(ticketID)
	if err != nil || len(dbMsgs) == 0 {
		return "", 0
	}

	var fallbackAttachments int
	for i := len(dbMsgs) - 1; i >= 0; i-- {
		m := dbMsgs[i]
		if !isSupportRole(m.Role) || m.IsInternal || m.IsAutoGenerated {
			continue
		}
		if strings.TrimSpace(m.Text) != "" {
			return strings.TrimSpace(m.Text), len(m.Attachments)
		}
		if len(m.Attachments) > 0 && fallbackAttachments == 0 {
			fallbackAttachments = len(m.Attachments)
		}
	}
	return "", fallbackAttachments
}

func (s *ticketService) resolveTicketRecipientEmail(dbT *models.DBTicket) string {
	if dbT == nil {
		return ""
	}
	if user, err := s.ticketRepo.FindUserByID(dbT.CreatedBy); err == nil && user != nil {
		if user.EmailVerified {
			if valid, err := ValidateEmailFormat(user.Email); err == nil {
				return valid
			}
		}
	}
	if valid, err := ValidateEmailFormat(dbT.ContactEmail); err == nil {
		return valid
	}
	return ""
}

func (s *ticketService) resolveAgentRecipientEmail(agentID primitive.ObjectID) (string, *models.User) {
	agent, err := s.ticketRepo.FindUserByID(agentID)
	if err != nil || agent == nil {
		return "", nil
	}
	if agent.EmailVerified {
		if valid, err := ValidateEmailFormat(agent.Email); err == nil {
			return valid, agent
		}
	}
	return "", agent
}

func (s *ticketService) buildFullAPITicket(dbT *models.DBTicket) *models.APITicket {
	var (
		tagMap    map[primitive.ObjectID]string
		dbMsgs    []models.DBMessage
		instCache = make(map[primitive.ObjectID]string, 1)
		wg        sync.WaitGroup
	)

	wg.Add(3)
	go func() {
		defer wg.Done()
		tagMap = s.getTagMap()
	}()
	go func() {
		defer wg.Done()
		if msgs, err := s.ticketRepo.GetMessagesByTicketID(dbT.ID); err == nil {
			dbMsgs = msgs
		}
	}()
	go func() {
		defer wg.Done()
		if inst, err := s.ticketRepo.FindInstitutionByID(dbT.Institution); err == nil {
			instCache[dbT.Institution] = inst.Name
		}
	}()
	wg.Wait()

	userIDsSet := map[primitive.ObjectID]struct{}{
		dbT.CreatedBy: {},
	}
	if dbT.AssignedTo != nil {
		userIDsSet[*dbT.AssignedTo] = struct{}{}
	}
	for _, m := range dbMsgs {
		if senderObjID, err := primitive.ObjectIDFromHex(m.SenderID); err == nil {
			userIDsSet[senderObjID] = struct{}{}
		}
	}

	userCache := make(map[primitive.ObjectID]*models.User, len(userIDsSet))
	if users, err := s.ticketRepo.FindUsersByIDs(keysToSlice(userIDsSet)); err == nil {
		for i := range users {
			u := users[i]
			userCache[u.ID] = &u
		}
	}

	apiT := s.populateAPITicket(dbT, tagMap, userCache, instCache)
	if len(dbMsgs) > 0 {
		apiT.Messages = buildAPIMessages(dbMsgs, userCache)
	}
	return apiT
}

func (s *ticketService) populateAPITicket(
	dbT *models.DBTicket,
	tagMap map[primitive.ObjectID]string,
	userCache map[primitive.ObjectID]*models.User,
	instCache map[primitive.ObjectID]string,
) *models.APITicket {
	apiT := &models.APITicket{
		ID:              dbT.ID.Hex(),
		Title:           dbT.Title,
		Description:     dbT.Body,
		UserID:          "Usuario General",
		CreatorName:     "Usuario General",
		ContactEmail:    dbT.ContactEmail,
		Institution:     dbT.Institution.Hex(),
		Priority:        "Media",
		Status:          "abierto",
		Tags:            []string{},
		Attachments:     dbT.Attachments,
		CreatedAt:       dbT.CreatedAt,
		UpdatedAt:       dbT.UpdatedAt,
		EditCount:       dbT.EditCount,
		ClosedAt:        dbT.ClosedAt,
		ResolvedAt:      dbT.ResolvedAt,
		ReopenedAt:      dbT.ReopenedAt,
		TransferReason:  dbT.TransferReason,
		CloseRequested:  dbT.CloseRequested,
		CloseRejectedAt: dbT.CloseRejectedAt,
	}

	if dbT.CloseRequestedBy != nil {
		apiT.CloseRequestedBy = dbT.CloseRequestedBy.Hex()
	}
	if dbT.ResolvedBy != nil {
		apiT.ResolvedBy = dbT.ResolvedBy.Hex()
	}

	tagsList := make([]string, 0, len(dbT.Tags))
	for _, tagID := range dbT.Tags {
		if name, ok := tagMap[tagID]; ok {
			tagsList = append(tagsList, name)
		} else {
			tagsList = append(tagsList, tagID.Hex())
		}
	}
	apiT.Tags = tagsList
	if apiT.Attachments == nil {
		apiT.Attachments = []string{}
	}

	if dbT.AssignedTo != nil {
		apiT.AssignedTo = dbT.AssignedTo.Hex()

		agent, ok := userCache[*dbT.AssignedTo]
		if !ok {
			if fetched, err := s.ticketRepo.FindUserByID(*dbT.AssignedTo); err == nil && fetched != nil {
				agent = fetched
				userCache[*dbT.AssignedTo] = agent
			}
		}
		apiT.AgentName = formatUserDisplayName(agent, "Agente Desconocido", true)
	}

	creator, ok := userCache[dbT.CreatedBy]
	if !ok {
		if fetched, err := s.ticketRepo.FindUserByID(dbT.CreatedBy); err == nil && fetched != nil {
			creator = fetched
			userCache[dbT.CreatedBy] = creator
		}
	}
	if creator != nil {
		fullName := formatUserDisplayName(creator, "Usuario General", false)
		apiT.UserID = fullName
		apiT.CreatorName = fullName
		apiT.CreatorEmail = creator.Username
	}

	if cachedInst, ok := instCache[dbT.Institution]; ok {
		apiT.Institution = cachedInst
	} else if inst, err := s.ticketRepo.FindInstitutionByID(dbT.Institution); err == nil {
		apiT.Institution = inst.Name
		instCache[dbT.Institution] = inst.Name
	}

	if name, ok := PriorityIDToName[dbT.PriorityID]; ok {
		apiT.Priority = name
	} else if dbPrio, err := s.ticketRepo.FindPriorityByID(dbT.PriorityID); err == nil {
		apiT.Priority = dbPrio.Name
	}

	if stateName, ok := StateIDToName[dbT.StateID]; ok {
		apiT.Status = stateName
	}

	return apiT
}

func (s *ticketService) getTagMap() map[primitive.ObjectID]string {
	tagMap := make(map[primitive.ObjectID]string)
	tags, err := s.ticketRepo.GetAllTags()
	if err != nil {
		return tagMap
	}
	for _, t := range tags {
		if isHexObjectID(t.Name) {
			continue
		}
		tagMap[t.ID] = t.Name
	}
	return tagMap
}

func (s *ticketService) resolvePriorityID(name string, fallback primitive.ObjectID) primitive.ObjectID {
	if dbPrio, err := s.ticketRepo.FindPriorityByName(name); err == nil {
		return dbPrio.ID
	}
	if id, ok := PriorityNameToID[name]; ok {
		return id
	}
	return fallback
}

func (s *ticketService) resolveUserDisplayName(userID primitive.ObjectID, fallback string, applyCasing bool) string {
	user, err := s.ticketRepo.FindUserByID(userID)
	if err != nil {
		return fallback
	}
	return formatUserDisplayName(user, fallback, applyCasing)
}

func (s *ticketService) recordAuditAsync(ticketID, userID primitive.ObjectID, description string) {
	audit := &models.AuditLog{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		UserID:      userID,
		Type:        "MESSAGE",
		Description: description,
		InsertedAt:  time.Now(),
	}
	go func(a *models.AuditLog) {
		_ = s.ticketRepo.InsertAuditLog(a)
	}(audit)
}

func buildAPIMessages(dbMsgs []models.DBMessage, userCache map[primitive.ObjectID]*models.User) []models.APIMessage {
	apiMsgs := make([]models.APIMessage, 0, len(dbMsgs))
	for _, dbM := range dbMsgs {
		sender := dbM.SenderID
		if senderObjID, err := primitive.ObjectIDFromHex(dbM.SenderID); err == nil {
			if user, ok := userCache[senderObjID]; ok && user != nil {
				sender = formatUserDisplayName(user, dbM.SenderID, false)
			}
		}
		attachments := dbM.Attachments
		if attachments == nil {
			attachments = []string{}
		}
		apiMsgs = append(apiMsgs, models.APIMessage{
			ID:          dbM.ID.Hex(),
			SenderID:    sender,
			Role:        dbM.Role,
			Content:     dbM.Text,
			Attachments: attachments,
			CreatedAt:   dbM.SentAt,
		})
	}
	return apiMsgs
}

func formatUserDisplayName(user *models.User, fallback string, applyCasing bool) string {
	if user == nil {
		return fallback
	}
	fullName := strings.TrimSpace(fmt.Sprintf("%s %s", user.FirstName, user.LastName))
	if fullName != "" {
		if applyCasing {
			return formatNameCasing(fullName)
		}
		return fullName
	}
	if user.Username != "" {
		return user.Username
	}
	return fallback
}

func isSupportRole(role string) bool {
	switch strings.ToLower(role) {
	case "agent", "owner", "admin":
		return true
	default:
		return false
	}
}

func isHexObjectID(s string) bool {
	if len(s) != 24 {
		return false
	}
	_, err := primitive.ObjectIDFromHex(s)
	return err == nil
}

func keysToSlice(set map[primitive.ObjectID]struct{}) []primitive.ObjectID {
	out := make([]primitive.ObjectID, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	return out
}

func resolveSpecialization(spec string, tags []models.DBTag) string {
	current := spec
	for depth := 0; depth < 5; depth++ {
		if current == "" {
			break
		}
		specObjID, err := primitive.ObjectIDFromHex(current)
		if err != nil {
			break
		}
		found := false
		for _, tag := range tags {
			if tag.ID == specObjID {
				current = tag.Name
				found = true
				break
			}
		}
		if !found {
			break
		}
	}
	return current
}

func formatNameCasing(name string) string {
	words := strings.Fields(strings.ToLower(name))
	for i, word := range words {
		if len(word) > 0 {
			runes := []rune(word)
			runes[0] = unicode.ToUpper(runes[0])
			words[i] = string(runes)
		}
	}
	return strings.Join(words, " ")
}