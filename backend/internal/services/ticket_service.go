package services

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

const CloseRequestCooldown = 5 * time.Minute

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
	AddMessage(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, text string) (*models.APIMessage, error)
	UpdateTicketStatus(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, newStatus string) (*models.APITicket, error)
	AssignTicket(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, agentObjectID primitive.ObjectID, reason string) (*models.APITicket, error)
	GetAgents() ([]models.APIAgent, error)
	GetTags() ([]models.Tag, error)
	ConfirmClose(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID) (*models.APITicket, error)
	RejectClose(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID) (*models.APITicket, error)
	ChangeTicketPriority(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, newPriority string) (*models.APITicket, error)
}

type ticketService struct {
	ticketRepo repositories.TicketRepository
}

func NewTicketService(ticketRepo repositories.TicketRepository) TicketService {
	return &ticketService{
		ticketRepo: ticketRepo,
	}
}

func (s *ticketService) CreateTicket(createdBy primitive.ObjectID, req *models.APITicket) (*models.APITicket, error) {
	if len(req.Tags) < 1 || len(req.Tags) > 5 {
		return nil, errors.New("el ticket debe tener entre 1 y 5 etiquetas")
	}

	inst, err := s.ticketRepo.FindOrCreateInstitutionByName(req.Institution)
	if err != nil {
		return nil, fmt.Errorf("failed to resolve institution: %w", err)
	}

	priorityID := s.resolvePriorityID(req.Priority, PriorityNameToID["Media"])

	tagIDs := make([]primitive.ObjectID, 0, len(req.Tags))
	for _, tagRef := range req.Tags {
		if objID, err := primitive.ObjectIDFromHex(tagRef); err == nil {
			if tag, err := s.ticketRepo.FindTagByID(objID); err == nil {
				tagIDs = append(tagIDs, tag.ID)
				continue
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

	now := time.Now()
	dbTicket := &models.DBTicket{
		ID:          primitive.NewObjectID(),
		Title:       req.Title,
		Body:        req.Description,
		CreatedBy:   createdBy,
		AssignedTo:  nil,
		Institution: inst.ID,
		Attachments: attachments,
		Tags:        tagIDs,
		CreatedAt:   now,
		UpdatedAt:   now,
		PriorityID:  priorityID,
		StateID:     StateNameToID["abierto"],
		EditCount:   0,
	}

	if err := s.ticketRepo.Create(dbTicket); err != nil {
		return nil, err
	}

	user, _ := s.ticketRepo.FindUserByID(createdBy)
	fullName := formatUserDisplayName(user, "Usuario HSI", false)
	username := createdBy.Hex()
	if user != nil && user.Username != "" {
		username = user.Username
	}

	s.recordAuditAsync(dbTicket.ID, createdBy, fmt.Sprintf("Usuario %s creó el ticket desde %s", fullName, inst.Name))

	tagMap := s.getTagMap()
	resolvedTags := make([]string, 0, len(dbTicket.Tags))
	for _, tagID := range dbTicket.Tags {
		if name, exists := tagMap[tagID]; exists {
			resolvedTags = append(resolvedTags, name)
		} else {
			resolvedTags = append(resolvedTags, tagID.Hex())
		}
	}

	req.ID = dbTicket.ID.Hex()
	req.UserID = username
	req.Institution = inst.Name
	req.Status = "abierto"
	req.CreatedAt = dbTicket.CreatedAt
	req.UpdatedAt = dbTicket.UpdatedAt
	req.EditCount = dbTicket.EditCount
	req.Tags = resolvedTags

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
			if isSupportRole(msg.Role) {
				return nil, errors.New("no se puede editar el ticket porque ya ha sido respondido por un agente")
			}
		}
	}

	dbT.Body = req.Description
	dbT.PriorityID = s.resolvePriorityID(req.Priority, dbT.PriorityID)
	dbT.EditCount++
	dbT.UpdatedAt = time.Now()

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Usuario HSI", false)
	s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Usuario %s editó el ticket", fullName))

	return s.buildFullAPITicket(dbT), nil
}

func (s *ticketService) AddMessage(userObjectID primitive.ObjectID, role string, ticketID primitive.ObjectID, text string) (*models.APIMessage, error) {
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
	now := time.Now()
	var stateChangeAudit string
	now := time.Now().UTC().Truncate(time.Millisecond)

	if roleLower == "agent" || roleLower == "owner" || roleLower == "admin" {
		if status == "resuelto" || status == "cerrado" {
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
			dbT.UpdatedAt = now
			stateChanged = true
			stateChangeAudit = fmt.Sprintf("Agente %s reabrió el ticket.", fullName)
		} else if status == "abierto" || dbT.AssignedTo == nil {
			dbT.AssignedTo = &userObjectID
			dbT.StateID = StateNameToID["en_progreso"]
			dbT.UpdatedAt = now
			stateChanged = true
			stateChangeAudit = fmt.Sprintf("Agente %s tomó el ticket y comenzó a responder. Estado cambiado a En progreso.", fullName)
		} else if status == "reabierto" {
			if dbT.ReopenedAt != nil && !now.After(dbT.ReopenedAt.UTC().Truncate(time.Millisecond)) {
				now = dbT.ReopenedAt.UTC().Truncate(time.Millisecond).Add(time.Millisecond)
			}
			dbT.StateID = StateNameToID["en_progreso"]
			dbT.UpdatedAt = now
			stateChanged = true
			stateChangeAudit = fmt.Sprintf("Agente %s respondió al ticket reabierto. Estado cambiado a En progreso.", fullName)
		}
	} else if roleLower == "user" {
		// Si el usuario envía una respuesta luego de rechazar una solicitud de cierre, el timer queda obsoleto
		dbT.CloseRejectedAt = nil

		if status == "resuelto" || status == "cerrado" {
			dbT.StateID = StateNameToID["reabierto"]
			dbT.ReopenedAt = &now
			dbT.ResolvedAt = nil
			dbT.ClosedAt = nil
			dbT.CloseRequested = false
			dbT.CloseRequestedBy = nil
			dbT.UpdatedAt = now
			stateChanged = true
			stateChangeAudit = fmt.Sprintf("Usuario %s reabrió el ticket.", fullName)
		}
	}

	// Always update the ticket's UpdateAt timestamp and save it in repository
	dbT.UpdatedAt = now
	err = s.ticketRepo.Update(dbT)
	if err != nil {
		return nil, fmt.Errorf("error updating ticket: %w", err)
	}

	if stateChanged {
		auditState := &models.AuditLog{
			ID:          primitive.NewObjectID(),
			TicketID:    ticketID,
			UserID:      userObjectID,
			Type:        "MESSAGE",
			Description: stateChangeAudit,
			InsertedAt:  now,
		}
		// OPTIMIZACIÓN: Ejecutar en segundo plano
		go func(a *models.AuditLog) { _ = s.ticketRepo.InsertAuditLog(a) }(auditState)
	}

	dbMsg := &models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    userObjectID.Hex(),
		Role:        roleLower,
		Text:        text,
		Attachments: []string{},
		SentAt:      now,
	}
	if err := s.ticketRepo.InsertMessage(dbMsg); err != nil {
		return nil, err
	}

	roleLabel := "Usuario"
	if roleLower == "agent" || roleLower == "owner" {
		roleLabel = "Soporte Técnico"
	}
	s.recordAuditAsync(ticketID, userObjectID, fmt.Sprintf("%s %s comentó el ticket", roleLabel, fullName))

	apiMsg := &models.APIMessage{
		ID:        dbMsg.ID.Hex(),
		SenderID:  userObjectID.Hex(),
		Role:      roleLower,
		Content:   dbMsg.Text,
		CreatedAt: dbMsg.SentAt,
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

	dbT.UpdatedAt = time.Now()
	fullName := s.resolveUserDisplayName(userObjectID, "Agente de Soporte", false)
	statusLower := strings.ToLower(newStatus)

	user, err := s.ticketRepo.FindUserByID(userObjectID)
	fullName := "Agente de Soporte"
	if err == nil && user != nil {
		fullName = strings.TrimSpace(fmt.Sprintf("%s %s", user.FirstName, user.LastName))
		if fullName == "" {
			fullName = user.Username
		}
	}

	if strings.ToLower(newStatus) == "resuelto" || strings.ToLower(newStatus) == "cerrado" {
		currStatus := StateIDToName[dbT.StateID]
		if currStatus == "resuelto" || currStatus == "cerrado" {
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

		// 2. Verificar que el agente haya interactuado al menos una vez (y si fue reabierto, al menos una vez luego de reabrirlo)
		dbMsgs, err := s.ticketRepo.GetMessagesByTicketID(ticketID)
		if err != nil {
			return nil, fmt.Errorf("error loading messages: %w", err)
		}
		hasAgentComment := false
		for _, msg := range dbMsgs {
			if msg.Role == "agent" || msg.Role == "admin" || msg.Role == "owner" {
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

		// 3. Proponer resolución (no cambia el estado a resuelto inmediatamente)
		dbT.CloseRequested = true
		dbT.CloseRequestedBy = &userObjectID
		dbT.CloseRejectedAt = nil

		err = s.ticketRepo.Update(dbT)
		if err != nil {
			return nil, err
		}

		s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Agente %s propuso resolver el ticket. Esperando confirmación del usuario.", fullName))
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

	roleLower := strings.ToLower(role)
	if roleLower == "agent" || roleLower == "owner" || roleLower == "admin" {
		if dbT.AssignedTo != nil && *dbT.AssignedTo != userObjectID {
			return nil, errors.New("solo el agente asignado puede reasignar este ticket")
		}
	}

	if dbT.AssignedTo != nil && *dbT.AssignedTo == agentObjectID {
		return nil, errors.New("el ticket ya está asignado a este agente")
	}

	agent, err := s.ticketRepo.FindUserByID(agentObjectID)
	if err != nil {
		return nil, errors.New("el agente de destino no existe")
	}

	dbT.AssignedTo = &agentObjectID
	dbT.StateID = StateNameToID["transferido"]
	dbT.TransferReason = reason
	dbT.UpdatedAt = time.Now()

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

	now := time.Now()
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
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    agentObjectID.Hex(),
		Role:        "agent",
		Text:        fmt.Sprintf("Hola soy %s, y ya puedo ver todo el historial de mensajes anteriores para continuar con la resolución de tu consulta.", formattedAgentName),
		Attachments: []string{},
		SentAt:      now.Add(time.Second),
	})

	return s.buildFullAPITicket(dbT), nil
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

func (s *ticketService) getTagMap() map[primitive.ObjectID]string {
	tagMap := make(map[primitive.ObjectID]string)
	tags, err := s.ticketRepo.GetAllTags()
	if err == nil {
		for _, t := range tags {
			if len(t.Name) == 24 {
				if _, err := primitive.ObjectIDFromHex(t.Name); err == nil {
					continue
				}
			}
			tagMap[t.ID] = t.Name
		}
	}
	return tagMap
}

// OPTIMIZACIÓN: Se añaden diccionarios (caché) como parámetros para no castigar a MongoDB
func (s *ticketService) populateAPITicket(dbT *models.DBTicket, tagMap map[primitive.ObjectID]string, userCache map[primitive.ObjectID]string, instCache map[primitive.ObjectID]string) *models.APITicket {
	apiT := &models.APITicket{
		ID:             dbT.ID.Hex(),
		Title:          dbT.Title,
		Description:    dbT.Body,
		UserID:         "Usuario General",
		Institution:    dbT.Institution.Hex(),
		Priority:       "Media",
		Status:         "abierto",
		Tags:           []string{},
		Attachments:    dbT.Attachments,
		CreatedAt:      dbT.CreatedAt,
		UpdatedAt:      dbT.UpdatedAt,
		EditCount:      dbT.EditCount,
		ClosedAt:       dbT.ClosedAt,
		ResolvedAt:     dbT.ResolvedAt,
		ReopenedAt:     dbT.ReopenedAt,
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

	if apiT.Tags == nil {
		apiT.Tags = []string{}
	}
	if apiT.Attachments == nil {
		apiT.Attachments = []string{}
	}

	if dbT.AssignedTo != nil {
		apiT.AssignedTo = dbT.AssignedTo.Hex()
	}

	// OPTIMIZACIÓN: Resolver Usuario
	if user, err := s.ticketRepo.FindUserByID(dbT.CreatedBy); err == nil {
		fullName := strings.TrimSpace(fmt.Sprintf("%s %s", user.FirstName, user.LastName))
		if fullName != "" {
			apiT.UserID = fullName
			apiT.CreatorName = fullName
		} else {
			apiT.UserID = user.Username
			apiT.CreatorName = user.Username
		}
		apiT.CreatorEmail = user.Username
	} else {
		apiT.UserID = "Usuario General"
		apiT.CreatorName = "Usuario General"
	}

	// OPTIMIZACIÓN: Resolver Institución con Caché
	if cachedInst, ok := instCache[dbT.Institution]; ok {
		apiT.Institution = cachedInst
	} else {
		if inst, err := s.ticketRepo.FindInstitutionByID(dbT.Institution); err == nil {
			apiT.Institution = inst.Name
			instCache[dbT.Institution] = inst.Name
		}
	}

	// OPTIMIZACIÓN: Bypassear la Base de Datos para Prioridades usando el diccionario de Go
	if name, ok := PriorityIDToName[dbT.PriorityID]; ok {
		apiT.Priority = name
	} else {
		// Fallback extremo
		dbPrio, err := s.ticketRepo.FindPriorityByID(dbT.PriorityID)
		if err == nil {
			apiT.Priority = dbPrio.Name
		}
	}

	// Resolve state
	if stateName, ok := StateIDToName[dbT.StateID]; ok {
		apiT.Status = stateName
	}

	return apiT
}

func resolveSpecialization(spec string, tags []models.DBTag) string {
	current := spec
	for depth := 0; depth < 5; depth++ {
		if current == "" {
			break
		}
		if specObjID, err := primitive.ObjectIDFromHex(current); err == nil {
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
		} else {
			break
		}
	}
	return current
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

	now := time.Now()
	dbT.StateID = StateNameToID["resuelto"]
	dbT.ResolvedAt = &now
	dbT.ClosedAt = &now
	dbT.ResolvedBy = dbT.CloseRequestedBy
	dbT.CloseRequested = false
	dbT.CloseRequestedBy = nil
	dbT.CloseRejectedAt = nil
	dbT.UpdatedAt = now

	if err := s.ticketRepo.Update(dbT); err != nil {
		return nil, err
	}

	fullName := s.resolveUserDisplayName(userObjectID, "Usuario", false)
	s.recordAuditAsync(dbT.ID, userObjectID, fmt.Sprintf("Usuario %s aceptó resolver el ticket. Ticket Cerrado.", fullName))

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        "El usuario aceptó resolver el ticket. Ticket cerrado exitosamente.",
		Attachments: []string{},
		SentAt:      time.Now(),
	})

	return s.buildFullAPITicket(dbT), nil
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

	// Cancelar propuesta de resolución y registrar timestamp para cooldown de 5 minutos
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

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        "El usuario rechazó la resolución del ticket. El ticket continúa abierto.",
		Attachments: []string{},
		SentAt:      time.Now(),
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

	normalized := strings.ToLower(newPriority)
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

	alreadyAssigned := dbT.AssignedTo != nil && *dbT.AssignedTo == userObjectID
	dbT.PriorityID = prioID
	if !alreadyAssigned {
		dbT.AssignedTo = &userObjectID
	}
	dbT.UpdatedAt = time.Now()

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

	_ = s.ticketRepo.InsertMessage(&models.DBMessage{
		ID:          primitive.NewObjectID(),
		TicketID:    ticketID,
		SenderID:    "system",
		Role:        "system",
		Text:        msgText,
		Attachments: []string{},
		SentAt:      time.Now(),
	})

	return s.buildFullAPITicket(dbT), nil
}

// --- Helpers internos ---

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
		ID:             dbT.ID.Hex(),
		Title:          dbT.Title,
		Description:    dbT.Body,
		UserID:         "Usuario General",
		CreatorName:    "Usuario General",
		Institution:    dbT.Institution.Hex(),
		Priority:       "Media",
		Status:         "abierto",
		Tags:           []string{},
		Attachments:    dbT.Attachments,
		CreatedAt:      dbT.CreatedAt,
		UpdatedAt:      dbT.UpdatedAt,
		EditCount:      dbT.EditCount,
		ClosedAt:       dbT.ClosedAt,
		ResolvedAt:     dbT.ResolvedAt,
		ReopenedAt:     dbT.ReopenedAt,
		TransferReason: dbT.TransferReason,
		CloseRequested: dbT.CloseRequested,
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
		apiMsgs = append(apiMsgs, models.APIMessage{
			ID:        dbM.ID.Hex(),
			SenderID:  sender,
			Role:      dbM.Role,
			Content:   dbM.Text,
			CreatedAt: dbM.SentAt,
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