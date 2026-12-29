package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestValidateEmailFormat(t *testing.T) {
	valid := []string{
		"usuario@salud.larioja.gob.ar",
		"Nombre.Apellido+hsi@gmail.com",
		"  test@outlook.com  ",
	}
	for _, raw := range valid {
		got, err := ValidateEmailFormat(raw)
		if err != nil {
			t.Errorf("expected %q to be valid, got error: %v", raw, err)
		}
		if got != strings.ToLower(strings.TrimSpace(raw)) {
			t.Errorf("expected normalized email, got %q", got)
		}
	}

	invalid := []string{
		"",
		"sin-arroba.com",
		"usuario@dominio",
		"usuario@dominio.a",
		"usuario..doble@gmail.com",
		"con espacio@gmail.com",
		"Juan <juan@gmail.com>",
		"usuario@-invalido.com",
	}
	for _, raw := range invalid {
		if _, err := ValidateEmailFormat(raw); err == nil {
			t.Errorf("expected %q to be rejected", raw)
		}
	}
}

func TestFormatResolutionDuration(t *testing.T) {
	cases := []struct {
		dur  time.Duration
		want string
	}{
		{30 * time.Second, "Menos de 1 minuto"},
		{1 * time.Minute, "1 minuto"},
		{45 * time.Minute, "45 minutos"},
		{2*time.Hour + 15*time.Minute, "2 horas y 15 minutos"},
		{26*time.Hour + 5*time.Minute, "1 día, 2 horas y 5 minutos"},
	}

	for _, tc := range cases {
		if got := FormatResolutionDuration(tc.dur); got != tc.want {
			t.Errorf("FormatResolutionDuration(%v) = %q; want %q", tc.dur, got, tc.want)
		}
	}
}

type recordedEmailEvent struct {
	kind           string
	recipient      string
	agentID        primitive.ObjectID
	reason         string
	resolutionText string
	isReopened     bool
}

type spyEmailService struct {
	events       []recordedEmailEvent
	cancelCounts int
}

func (s *spyEmailService) NotifyNewTicketToAgent(ticketID, creatorID, agentID primitive.ObjectID, recipient, title, description, institution, priority string, tags []string, userName string, attachmentsCount int, createdAt time.Time) {
	s.events = append(s.events, recordedEmailEvent{
		kind:      models.EmailEventNewTicketAgent,
		recipient: recipient,
		agentID:   agentID,
	})
}

func (s *spyEmailService) ValidateEmail(raw string) (string, error) {
	return ValidateEmailFormat(raw)
}

func (s *spyEmailService) SendVerificationCode(recipient, userName, code string, expiresMinutes int) error {
	return nil
}

func (s *spyEmailService) NotifyTicketAssigned(ticketID, agentID primitive.ObjectID, recipient, title, institution, priority, agentName string, assignedAt time.Time) {
	s.events = append(s.events, recordedEmailEvent{
		kind:      models.EmailEventTicketAssigned,
		recipient: recipient,
		agentID:   agentID,
	})
}

func (s *spyEmailService) NotifyTicketTransferred(ticketID, actorID, toAgentID primitive.ObjectID, recipient, title, fromAgentName, toAgentName, reason string, transferredAt time.Time) {
	s.events = append(s.events, recordedEmailEvent{
		kind:      models.EmailEventTicketTransferred,
		recipient: recipient,
		agentID:   toAgentID,
		reason:    reason,
	})
}

func (s *spyEmailService) NotifyTicketResolved(ticketID, actorID primitive.ObjectID, recipient, title string, tags []string, resolverName, resolutionText string, resolutionAttachments int, createdAt, resolvedAt time.Time) {
	s.events = append(s.events, recordedEmailEvent{
		kind:           models.EmailEventTicketResolved,
		recipient:      recipient,
		resolutionText: resolutionText,
	})
}

func (s *spyEmailService) NotifyAgentPendingReply(ticketID, messageID, agentID primitive.ObjectID, recipient, title, userName, messageContent string, attachmentsCount int, sentAt time.Time, isReopened bool) {
	kind := models.EmailEventAgentPendingReply
	if isReopened {
		kind = models.EmailEventTicketReopened
	}
	s.events = append(s.events, recordedEmailEvent{
		kind:       kind,
		recipient:  recipient,
		agentID:    agentID,
		isReopened: isReopened,
	})
}

func (s *spyEmailService) CancelPendingAgentReplies(ticketID primitive.ObjectID) {
	s.cancelCounts++
}

func (s *spyEmailService) StartWorker(ctx context.Context) {}

type emailFlowTicketRepo struct {
	tickets  map[primitive.ObjectID]*models.DBTicket
	messages map[primitive.ObjectID][]models.DBMessage
	users    map[primitive.ObjectID]*models.User
	insts    map[primitive.ObjectID]*models.DBInstitution
	tags     []models.DBTag
}

func newEmailFlowTicketRepo() *emailFlowTicketRepo {
	return &emailFlowTicketRepo{
		tickets:  make(map[primitive.ObjectID]*models.DBTicket),
		messages: make(map[primitive.ObjectID][]models.DBMessage),
		users:    make(map[primitive.ObjectID]*models.User),
		insts:    make(map[primitive.ObjectID]*models.DBInstitution),
	}
}

func (m *emailFlowTicketRepo) Create(ticket *models.DBTicket) error {
	cp := *ticket
	m.tickets[ticket.ID] = &cp
	return nil
}

func (m *emailFlowTicketRepo) GetTickets(createdByID *primitive.ObjectID) ([]models.DBTicket, error) {
	var res []models.DBTicket
	for _, t := range m.tickets {
		if createdByID == nil || t.CreatedBy == *createdByID {
			res = append(res, *t)
		}
	}
	return res, nil
}

func (m *emailFlowTicketRepo) GetTicketByID(id primitive.ObjectID) (*models.DBTicket, error) {
	t, ok := m.tickets[id]
	if !ok {
		return nil, errors.New("not found")
	}
	cp := *t
	return &cp, nil
}

func (m *emailFlowTicketRepo) Update(ticket *models.DBTicket) error {
	cp := *ticket
	m.tickets[ticket.ID] = &cp
	return nil
}

func (m *emailFlowTicketRepo) FindInstitutionByName(name string) (*models.DBInstitution, error) {
	for _, inst := range m.insts {
		if inst.Name == name {
			return inst, nil
		}
	}
	return nil, errors.New("not found")
}

func (m *emailFlowTicketRepo) FindInstitutionByID(id primitive.ObjectID) (*models.DBInstitution, error) {
	if inst, ok := m.insts[id]; ok {
		return inst, nil
	}
	return nil, errors.New("not found")
}

func (m *emailFlowTicketRepo) FindOrCreateInstitutionByName(name string) (*models.DBInstitution, error) {
	if inst, err := m.FindInstitutionByName(name); err == nil {
		return inst, nil
	}
	id := primitive.NewObjectID()
	inst := &models.DBInstitution{ID: id, Name: name}
	m.insts[id] = inst
	return inst, nil
}

func (m *emailFlowTicketRepo) FindUserByID(id primitive.ObjectID) (*models.User, error) {
	if u, ok := m.users[id]; ok {
		return u, nil
	}
	return nil, errors.New("user not found")
}

func (m *emailFlowTicketRepo) GetAgents() ([]models.User, error) {
	out := make([]models.User, 0)
	for _, u := range m.users {
		if isSupportRole(u.Role) {
			out = append(out, *u)
		}
	}
	return out, nil
}

func (m *emailFlowTicketRepo) CountActiveTicketsByAgent(agentID primitive.ObjectID) (int, error) {
	return 0, nil
}
func (m *emailFlowTicketRepo) CountActiveTicketsByAgents(agentIDs []primitive.ObjectID) (map[primitive.ObjectID]int, error) {
	return make(map[primitive.ObjectID]int), nil
}
func (m *emailFlowTicketRepo) FindPriorityByName(name string) (*models.Priority, error) {
	return nil, errors.New("not found")
}
func (m *emailFlowTicketRepo) FindPriorityByID(id primitive.ObjectID) (*models.Priority, error) {
	return nil, errors.New("not found")
}

func (m *emailFlowTicketRepo) InsertMessage(msg *models.DBMessage) error {
	m.messages[msg.TicketID] = append(m.messages[msg.TicketID], *msg)
	return nil
}

func (m *emailFlowTicketRepo) GetMessagesByTicketID(ticketID primitive.ObjectID) ([]models.DBMessage, error) {
	msgs := m.messages[ticketID]
	out := make([]models.DBMessage, len(msgs))
	copy(out, msgs)
	return out, nil
}

func (m *emailFlowTicketRepo) GetMessagesByTicketIDs(ticketIDs []primitive.ObjectID) (map[primitive.ObjectID][]models.DBMessage, error) {
	grouped := make(map[primitive.ObjectID][]models.DBMessage, len(ticketIDs))
	for _, id := range ticketIDs {
		if msgs := m.messages[id]; len(msgs) > 0 {
			cp := make([]models.DBMessage, len(msgs))
			copy(cp, msgs)
			grouped[id] = cp
		}
	}
	return grouped, nil
}

func (m *emailFlowTicketRepo) InsertAuditLog(log *models.AuditLog) error { return nil }

func (m *emailFlowTicketRepo) FindTagByName(name string) (*models.DBTag, error) {
	for i := range m.tags {
		if strings.EqualFold(m.tags[i].Name, name) {
			return &m.tags[i], nil
		}
	}
	return nil, errors.New("not found")
}

func (m *emailFlowTicketRepo) FindTagByID(id primitive.ObjectID) (*models.DBTag, error) {
	for i := range m.tags {
		if m.tags[i].ID == id {
			return &m.tags[i], nil
		}
	}
	return nil, errors.New("not found")
}

func (m *emailFlowTicketRepo) FindOrCreateTagByName(name string) (*models.DBTag, error) {
	if t, err := m.FindTagByName(name); err == nil {
		return t, nil
	}
	t := models.DBTag{ID: primitive.NewObjectID(), Name: name}
	m.tags = append(m.tags, t)
	return &t, nil
}

func (m *emailFlowTicketRepo) GetAllTags() ([]models.DBTag, error) { return m.tags, nil }

func (m *emailFlowTicketRepo) FindUsersByIDs(ids []primitive.ObjectID) ([]models.User, error) {
	out := make([]models.User, 0, len(ids))
	for _, id := range ids {
		if u, ok := m.users[id]; ok {
			out = append(out, *u)
		}
	}
	return out, nil
}

func (m *emailFlowTicketRepo) FindInstitutionsByIDs(ids []primitive.ObjectID) ([]models.DBInstitution, error) {
	out := make([]models.DBInstitution, 0, len(ids))
	for _, id := range ids {
		if inst, ok := m.insts[id]; ok {
			out = append(out, *inst)
		}
	}
	return out, nil
}

func TestEmailFlow_LifecycleAndPendingRules(t *testing.T) {
	repo := newEmailFlowTicketRepo()
	spy := &spyEmailService{}
	svc := NewTicketService(repo, nil, spy)

	userID := primitive.NewObjectID()
	agent1ID := primitive.NewObjectID()
	agent2ID := primitive.NewObjectID()

	repo.users[userID] = &models.User{
		ID:            userID,
		Username:      "medico1",
		Email:         "ana.lopez@gmail.com",
		EmailVerified: true,
		FirstName:     "Ana",
		LastName:      "Lopez",
		Role:          "user",
	}
	repo.users[agent1ID] = &models.User{
		ID:            agent1ID,
		Username:      "agente1",
		Email:         "agente1@salud.larioja.gob.ar",
		EmailVerified: true,
		FirstName:     "Juan",
		LastName:      "Perez",
		Role:          "AGENT",
	}
	repo.users[agent2ID] = &models.User{
		ID:            agent2ID,
		Username:      "agente2",
		Email:         "agente2@salud.larioja.gob.ar",
		EmailVerified: true,
		FirstName:     "Maria",
		LastName:      "Gomez",
		Role:          "AGENT",
	}

	// 1. Crear ticket toma el correo verificado de la cuenta y NO envía correo si no hay agentes online
	created, err := svc.CreateTicket(userID, &models.APITicket{
		Title:       "Error al firmar",
		Description: "No permite firmar evolución",
		Institution: "Hospital Vera Barros",
		Priority:    "Alta",
		Tags:        []string{"Firma"},
	})
	if err != nil {
		t.Fatalf("CreateTicket failed: %v", err)
	}
	if created.ContactEmail != "ana.lopez@gmail.com" {
		t.Fatalf("expected ContactEmail from verified account, got %q", created.ContactEmail)
	}
	if len(spy.events) != 0 {
		t.Fatalf("expected 0 emails on CreateTicket when no agents are online, got %d", len(spy.events))
	}

	ticketID, _ := primitive.ObjectIDFromHex(created.ID)

	// 2. Primera respuesta del Agente 1 asigna el ticket y envía exactamente 1 correo de asignación al usuario
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Hola Ana, reviso tu caso."); err != nil {
		t.Fatalf("AddMessage agent1 failed: %v", err)
	}
	if len(spy.events) != 1 || spy.events[0].kind != models.EmailEventTicketAssigned || spy.events[0].recipient != "ana.lopez@gmail.com" {
		t.Fatalf("expected 1 ticket_assigned email to user, got %+v", spy.events)
	}

	// 3. Una segunda respuesta del Agente 1 NO envía otro correo al usuario
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "¿Podés pasarme captura?"); err != nil {
		t.Fatalf("second AddMessage agent1 failed: %v", err)
	}
	if len(spy.events) != 1 {
		t.Fatalf("expected no email on intermediate agent reply, got %d events", len(spy.events))
	}

	// 4. El usuario envía 2 mensajes consecutivos: solo el primero notifica al Agente 1
	if _, err := svc.AddMessage(userID, "user", ticketID, "Sí, ahí va la captura."); err != nil {
		t.Fatalf("first user reply failed: %v", err)
	}
	if _, err := svc.AddMessage(userID, "user", ticketID, "También me pasa en otra PC."); err != nil {
		t.Fatalf("second user reply failed: %v", err)
	}
	if len(spy.events) != 2 || spy.events[1].kind != models.EmailEventAgentPendingReply || spy.events[1].recipient != "agente1@salud.larioja.gob.ar" {
		t.Fatalf("expected exactly 1 pending reply email to agent1, got %+v", spy.events)
	}

	// 5. El Agente 1 responde (limpia pendiente) y el usuario vuelve a responder -> nueva notificación
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Gracias, lo reviso ahora."); err != nil {
		t.Fatalf("agent1 reply failed: %v", err)
	}
	if _, err := svc.AddMessage(userID, "user", ticketID, "Quedo atenta."); err != nil {
		t.Fatalf("user reply after agent failed: %v", err)
	}
	if len(spy.events) != 3 || spy.events[2].kind != models.EmailEventAgentPendingReply || spy.events[2].agentID != agent1ID {
		t.Fatalf("expected new pending reply email to agent1 after agent responded, got %+v", spy.events)
	}

	// 6. Transferencia al Agente 2: notifica al usuario con motivo y los próximos pendientes van al Agente 2
	if _, err := svc.AssignTicket(agent1ID, "agent", ticketID, agent2ID, "Especialista en firma digital"); err != nil {
		t.Fatalf("AssignTicket failed: %v", err)
	}
	if len(spy.events) != 4 || spy.events[3].kind != models.EmailEventTicketTransferred || spy.events[3].reason != "Especialista en firma digital" {
		t.Fatalf("expected ticket_transferred email with reason, got %+v", spy.events)
	}

	if _, err := svc.AddMessage(userID, "user", ticketID, "Hola María, te paso el certificado."); err != nil {
		t.Fatalf("user reply after transfer failed: %v", err)
	}
	if len(spy.events) != 5 || spy.events[4].kind != models.EmailEventAgentPendingReply || spy.events[4].recipient != "agente2@salud.larioja.gob.ar" {
		t.Fatalf("expected pending reply email to go to agent2, got %+v", spy.events)
	}

	// 7. Resolución por Agente 2 + confirmación del usuario -> correo de resolución con respuesta del agente
	if _, err := svc.AddMessage(agent2ID, "agent", ticketID, "Certificado regenerado y habilitado correctamente."); err != nil {
		t.Fatalf("agent2 resolution reply failed: %v", err)
	}
	if _, err := svc.UpdateTicketStatus(agent2ID, "agent", ticketID, "resuelto"); err != nil {
		t.Fatalf("UpdateTicketStatus failed: %v", err)
	}
	if _, err := svc.ConfirmClose(userID, "user", ticketID); err != nil {
		t.Fatalf("ConfirmClose failed: %v", err)
	}
	if len(spy.events) != 6 || spy.events[5].kind != models.EmailEventTicketResolved || spy.events[5].resolutionText != "Certificado regenerado y habilitado correctamente." {
		t.Fatalf("expected ticket_resolved email with agent resolution text, got %+v", spy.events)
	}

	// 8. Reapertura por parte del usuario -> notifica al Agente 2 con isReopened=true (sin duplicar si envía otro seguido)
	if _, err := svc.AddMessage(userID, "user", ticketID, "Volvió a fallar hoy a la mañana."); err != nil {
		t.Fatalf("user reopen reply failed: %v", err)
	}
	if _, err := svc.AddMessage(userID, "user", ticketID, "Te adjunto el error nuevo."); err != nil {
		t.Fatalf("second message after reopen failed: %v", err)
	}
	if len(spy.events) != 7 || spy.events[6].kind != models.EmailEventTicketReopened || !spy.events[6].isReopened || spy.events[6].recipient != "agente2@salud.larioja.gob.ar" {
		t.Fatalf("expected 1 ticket_reopened email to agent2, got %+v", spy.events)
	}
}

func TestNewTicket_NotifiesOnlyOnlineVerifiedAgents(t *testing.T) {
	repo := newEmailFlowTicketRepo()
	spy := &spyEmailService{}
	svc := NewTicketService(repo, nil, spy)

	now := time.Now().UTC()
	recent := now.Add(-15 * time.Second)
	stale := now.Add(-2 * time.Minute)
	deletedAt := now.Add(-1 * time.Hour)

	userID := primitive.NewObjectID()
	onlineOK := primitive.NewObjectID()
	offlineForced := primitive.NewObjectID()
	offlineStale := primitive.NewObjectID()
	disabledAgent := primitive.NewObjectID()
	unverifiedAgent := primitive.NewObjectID()
	deletedAgent := primitive.NewObjectID()

	repo.users[userID] = &models.User{ID: userID, Username: "medico1", Email: "medico@gmail.com", EmailVerified: true, Role: "user"}
	repo.users[onlineOK] = &models.User{ID: onlineOK, Username: "ag_ok", Email: "guardia@salud.larioja.gob.ar", EmailVerified: true, IsActive: true, Role: "AGENT", LastSeenAt: &recent}
	repo.users[offlineForced] = &models.User{ID: offlineForced, Username: "ag_off", Email: "desconectado@salud.larioja.gob.ar", EmailVerified: true, IsActive: true, Role: "AGENT", LastSeenAt: &recent, IsOnlineForcedOff: true}
	repo.users[offlineStale] = &models.User{ID: offlineStale, Username: "ag_stale", Email: "inactivo@salud.larioja.gob.ar", EmailVerified: true, IsActive: true, Role: "AGENT", LastSeenAt: &stale}
	repo.users[disabledAgent] = &models.User{ID: disabledAgent, Username: "ag_dis", Email: "bloqueado@salud.larioja.gob.ar", EmailVerified: true, IsActive: false, Role: "AGENT", LastSeenAt: &recent}
	repo.users[unverifiedAgent] = &models.User{ID: unverifiedAgent, Username: "ag_unv", Email: "sinverif@salud.larioja.gob.ar", EmailVerified: false, IsActive: true, Role: "AGENT", LastSeenAt: &recent}
	repo.users[deletedAgent] = &models.User{ID: deletedAgent, Username: "ag_del", Email: "borrado@salud.larioja.gob.ar", EmailVerified: true, IsActive: true, Role: "AGENT", LastSeenAt: &recent, DeletedAt: &deletedAt}

	_, err := svc.CreateTicket(userID, &models.APITicket{
		Title:       "Sin acceso a internación",
		Description: "Pantalla en blanco al cargar paciente",
		Institution: "Hospital Vera Barros",
		Priority:    "Crítica",
		Tags:        []string{"Acceso"},
	})
	if err != nil {
		t.Fatalf("CreateTicket failed: %v", err)
	}

	if len(spy.events) != 1 {
		t.Fatalf("expected exactly 1 email to online verified agent, got %d: %+v", len(spy.events), spy.events)
	}
	if spy.events[0].kind != models.EmailEventNewTicketAgent || spy.events[0].agentID != onlineOK || spy.events[0].recipient != "guardia@salud.larioja.gob.ar" {
		t.Fatalf("unexpected email event: %+v", spy.events[0])
	}
}