package services

import (
	"errors"
	"testing"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type mockTicketRepo struct {
	tickets  map[primitive.ObjectID]*models.DBTicket
	messages map[primitive.ObjectID][]models.DBMessage
	users    map[primitive.ObjectID]*models.User
	insts    map[primitive.ObjectID]*models.DBInstitution
	tags     []models.DBTag
}

func newMockTicketRepo() *mockTicketRepo {
	return &mockTicketRepo{
		tickets:  make(map[primitive.ObjectID]*models.DBTicket),
		messages: make(map[primitive.ObjectID][]models.DBMessage),
		users:    make(map[primitive.ObjectID]*models.User),
		insts:    make(map[primitive.ObjectID]*models.DBInstitution),
	}
}

func (m *mockTicketRepo) Create(ticket *models.DBTicket) error {
	cp := *ticket
	m.tickets[ticket.ID] = &cp
	return nil
}

func (m *mockTicketRepo) GetTickets(createdByID *primitive.ObjectID) ([]models.DBTicket, error) {
	var res []models.DBTicket
	for _, t := range m.tickets {
		if createdByID == nil || t.CreatedBy == *createdByID {
			res = append(res, *t)
		}
	}
	return res, nil
}

func (m *mockTicketRepo) GetTicketByID(id primitive.ObjectID) (*models.DBTicket, error) {
	t, ok := m.tickets[id]
	if !ok {
		return nil, errors.New("not found")
	}
	cp := *t
	return &cp, nil
}

func (m *mockTicketRepo) Update(ticket *models.DBTicket) error {
	cp := *ticket
	m.tickets[ticket.ID] = &cp
	return nil
}

func (m *mockTicketRepo) FindInstitutionByName(name string) (*models.DBInstitution, error) {
	return nil, errors.New("not found")
}

func (m *mockTicketRepo) FindInstitutionByID(id primitive.ObjectID) (*models.DBInstitution, error) {
	if inst, ok := m.insts[id]; ok {
		return inst, nil
	}
	return nil, errors.New("not found")
}

func (m *mockTicketRepo) FindOrCreateInstitutionByName(name string) (*models.DBInstitution, error) {
	id := primitive.NewObjectID()
	inst := &models.DBInstitution{ID: id, Name: name}
	m.insts[id] = inst
	return inst, nil
}

func (m *mockTicketRepo) FindUserByID(id primitive.ObjectID) (*models.User, error) {
	if u, ok := m.users[id]; ok {
		return u, nil
	}
	return nil, errors.New("user not found")
}

func (m *mockTicketRepo) GetAgents() ([]models.User, error) { return nil, nil }
func (m *mockTicketRepo) CountActiveTicketsByAgent(agentID primitive.ObjectID) (int, error) {
	return 0, nil
}
func (m *mockTicketRepo) CountActiveTicketsByAgents(agentIDs []primitive.ObjectID) (map[primitive.ObjectID]int, error) {
	return make(map[primitive.ObjectID]int), nil
}
func (m *mockTicketRepo) FindPriorityByName(name string) (*models.Priority, error) {
	return nil, errors.New("not found")
}
func (m *mockTicketRepo) FindPriorityByID(id primitive.ObjectID) (*models.Priority, error) {
	return nil, errors.New("not found")
}

func (m *mockTicketRepo) InsertMessage(msg *models.DBMessage) error {
	m.messages[msg.TicketID] = append(m.messages[msg.TicketID], *msg)
	return nil
}

func (m *mockTicketRepo) GetMessagesByTicketID(ticketID primitive.ObjectID) ([]models.DBMessage, error) {
	msgs := m.messages[ticketID]
	out := make([]models.DBMessage, len(msgs))
	copy(out, msgs)
	return out, nil
}

func (m *mockTicketRepo) GetMessagesByTicketIDs(ticketIDs []primitive.ObjectID) (map[primitive.ObjectID][]models.DBMessage, error) {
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

func (m *mockTicketRepo) InsertAuditLog(log *models.AuditLog) error { return nil }
func (m *mockTicketRepo) FindTagByName(name string) (*models.DBTag, error) {
	return nil, errors.New("not found")
}
func (m *mockTicketRepo) FindTagByID(id primitive.ObjectID) (*models.DBTag, error) {
	return nil, errors.New("not found")
}
func (m *mockTicketRepo) FindOrCreateTagByName(name string) (*models.DBTag, error) {
	return nil, errors.New("not found")
}
func (m *mockTicketRepo) GetAllTags() ([]models.DBTag, error) { return m.tags, nil }
func (m *mockTicketRepo) FindUsersByIDs(ids []primitive.ObjectID) ([]models.User, error) {
	return nil, nil
}
func (m *mockTicketRepo) FindInstitutionsByIDs(ids []primitive.ObjectID) ([]models.DBInstitution, error) {
	return nil, nil
}

func setupTestFixture() (*mockTicketRepo, TicketService, primitive.ObjectID, primitive.ObjectID, primitive.ObjectID, primitive.ObjectID) {
	repo := newMockTicketRepo()
	svc := NewTicketService(repo, nil)

	userID := primitive.NewObjectID()
	agent1ID := primitive.NewObjectID()
	agent2ID := primitive.NewObjectID()
	instID := primitive.NewObjectID()
	ticketID := primitive.NewObjectID()

	repo.users[userID] = &models.User{ID: userID, FirstName: "Juan", LastName: "Perez", Username: "jperez", Role: "user"}
	repo.users[agent1ID] = &models.User{ID: agent1ID, FirstName: "Ana", LastName: "Soporte", Username: "asoporte", Role: "agent"}
	repo.users[agent2ID] = &models.User{ID: agent2ID, FirstName: "Luis", LastName: "Especialista", Username: "lesp", Role: "agent"}
	repo.insts[instID] = &models.DBInstitution{ID: instID, Name: "Hospital Central"}

	repo.tickets[ticketID] = &models.DBTicket{
		ID:          ticketID,
		Title:       "Error de prueba",
		Body:        "Descripcion del problema",
		CreatedBy:   userID,
		AssignedTo:  &agent1ID,
		Institution: instID,
		PriorityID:  PriorityNameToID["Media"],
		StateID:     StateNameToID["en_progreso"],
		CreatedAt:   time.Now().Add(-10 * time.Minute),
		UpdatedAt:   time.Now().Add(-10 * time.Minute),
	}

	return repo, svc, userID, agent1ID, agent2ID, ticketID
}
func TestAssignTicket_BlocksSelfTransfer(t *testing.T) {
	repo, svc, _, agent1ID, agent2ID, ticketID := setupTestFixture()

	_, err := svc.AssignTicket(agent1ID, "agent", ticketID, agent1ID, "motivo valido")
	if err == nil {
		t.Fatalf("expected error when transferring ticket to self, got nil")
	}
	if len(repo.messages[ticketID]) != 0 {
		t.Fatalf("expected 0 messages inserted on failed self-transfer, got %d", len(repo.messages[ticketID]))
	}

	// Transferring to a different agent succeeds
	updated, err := svc.AssignTicket(agent1ID, "agent", ticketID, agent2ID, "derivado a especialista")
	if err != nil {
		t.Fatalf("expected transfer to another agent to succeed, got error: %v", err)
	}
	if updated.AssignedTo != agent2ID.Hex() {
		t.Fatalf("expected assigned_to=%s, got %s", agent2ID.Hex(), updated.AssignedTo)
	}
	if len(repo.messages[ticketID]) != 2 {
		t.Fatalf("expected 2 transfer messages (system + welcome), got %d", len(repo.messages[ticketID]))
	}
}

func TestResolvedTicket_BlocksPriorityAndTransferUntilReopened(t *testing.T) {
	repo, svc, userID, agent1ID, agent2ID, ticketID := setupTestFixture()
	repo.tickets[ticketID].StateID = StateNameToID["resuelto"]
	now := time.Now()
	repo.tickets[ticketID].ResolvedAt = &now

	// Cannot change priority when resolved
	if _, err := svc.ChangeTicketPriority(agent1ID, "agent", ticketID, "Alta"); err == nil {
		t.Fatalf("expected error changing priority of resolved ticket")
	}

	// Cannot transfer when resolved
	if _, err := svc.AssignTicket(agent1ID, "agent", ticketID, agent2ID, "motivo de transferencia"); err == nil {
		t.Fatalf("expected error transferring resolved ticket")
	}

	// User reopens via message
	if _, err := svc.AddMessage(userID, "user", ticketID, "Todavia tengo el problema"); err != nil {
		t.Fatalf("expected user message to reopen resolved ticket, got: %v", err)
	}
	if StateIDToName[repo.tickets[ticketID].StateID] != "reabierto" {
		t.Fatalf("expected ticket status reabierto, got %s", StateIDToName[repo.tickets[ticketID].StateID])
	}

	// Now priority change and transfer are allowed again
	if _, err := svc.ChangeTicketPriority(agent1ID, "agent", ticketID, "Alta"); err != nil {
		t.Fatalf("expected priority change after reopen to succeed, got: %v", err)
	}
	if _, err := svc.AssignTicket(agent1ID, "agent", ticketID, agent2ID, "motivo de transferencia"); err != nil {
		t.Fatalf("expected transfer after reopen to succeed, got: %v", err)
	}
}

func TestAgentCanReopenResolvedTicketAndMustInteractBeforeResolving(t *testing.T) {
	repo, svc, _, agent1ID, _, ticketID := setupTestFixture()

	// Seed an old agent message prior to resolution
	oldTime := time.Now().Add(-5 * time.Minute)
	_ = repo.InsertMessage(&models.DBMessage{
		ID:       primitive.NewObjectID(),
		TicketID: ticketID,
		SenderID: agent1ID.Hex(),
		Role:     "agent",
		Text:     "Respuesta inicial",
		SentAt:   oldTime,
	})
	repo.tickets[ticketID].StateID = StateNameToID["resuelto"]
	resTime := time.Now().Add(-2 * time.Minute)
	repo.tickets[ticketID].ResolvedAt = &resTime

	// Agent sends comment on resolved ticket -> reopens ticket
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Reabro el ticket para revisar un detalle"); err != nil {
		t.Fatalf("expected agent message to reopen resolved ticket, got: %v", err)
	}
	if StateIDToName[repo.tickets[ticketID].StateID] != "reabierto" {
		t.Fatalf("expected status reabierto after agent message on resolved ticket, got %s", StateIDToName[repo.tickets[ticketID].StateID])
	}

	// Priority can now be changed
	if _, err := svc.ChangeTicketPriority(agent1ID, "agent", ticketID, "Crítica"); err != nil {
		t.Fatalf("expected priority change after agent reopened ticket to succeed, got: %v", err)
	}

	// Cannot immediately request resolution without interacting after reopen
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err == nil {
		t.Fatalf("expected resolve request to be blocked right after reopen without further interaction")
	}

	// Agent sends a follow-up message after reopen -> transitions to en_progreso and unlocks resolution
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Ya quedó validado el cambio"); err != nil {
		t.Fatalf("expected follow-up message to succeed, got: %v", err)
	}
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err != nil {
		t.Fatalf("expected resolve request after post-reopen interaction to succeed, got: %v", err)
	}
}

func TestUserReopen_BlocksResolveUntilAgentRepliesAfterReopen(t *testing.T) {
	repo, svc, userID, agent1ID, _, ticketID := setupTestFixture()

	// Initial agent reply -> resolve -> confirm
	_ = repo.InsertMessage(&models.DBMessage{
		ID:       primitive.NewObjectID(),
		TicketID: ticketID,
		SenderID: agent1ID.Hex(),
		Role:     "agent",
		Text:     "Solucionado",
		SentAt:   time.Now().Add(-5 * time.Minute),
	})
	repo.tickets[ticketID].StateID = StateNameToID["resuelto"]

	// User reopens
	if _, err := svc.AddMessage(userID, "user", ticketID, "Volvió a fallar"); err != nil {
		t.Fatalf("expected user reopen message to succeed, got: %v", err)
	}

	// Agent cannot resolve yet (old agent message before reopen must NOT count)
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err == nil {
		t.Fatalf("expected resolve request to be blocked until agent replies after reopen")
	}

	// Agent replies after reopen -> now can request resolve
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Revisando el nuevo error"); err != nil {
		t.Fatalf("expected agent reply to succeed, got: %v", err)
	}
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err != nil {
		t.Fatalf("expected resolve request to succeed after agent replied, got: %v", err)
	}
}

func TestCloseRequestCooldown_FiveMinutesAndClearedOnUserReply(t *testing.T) {
	repo, svc, userID, agent1ID, _, ticketID := setupTestFixture()

	// Agent replies so resolve can be requested
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Ya apliqué la corrección"); err != nil {
		t.Fatalf("unexpected error adding agent message: %v", err)
	}

	// 1. Agent requests close
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err != nil {
		t.Fatalf("expected first resolve request to succeed, got: %v", err)
	}

	// 2. User rejects close -> starts 5-minute cooldown
	rejectedTicket, err := svc.RejectClose(userID, "user", ticketID)
	if err != nil {
		t.Fatalf("expected reject close to succeed, got: %v", err)
	}
	if rejectedTicket.CloseRejectedAt == nil {
		t.Fatalf("expected close_rejected_at to be set after rejection")
	}

	// 3. Agent immediately retries resolve -> MUST fail due to 5-minute cooldown
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err == nil {
		t.Fatalf("expected resolve request to fail during 5-minute cooldown")
	}

	// 4. Even if agent sends another message without user intervention, cooldown still applies
	if _, err := svc.AddMessage(agent1ID, "agent", ticketID, "Por favor aceptá el cierre"); err != nil {
		t.Fatalf("unexpected error adding agent message: %v", err)
	}
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err == nil {
		t.Fatalf("expected resolve request to STILL fail during cooldown when only agent messaged")
	}

	// 5. User sends a reply -> timer becomes obsolete immediately!
	if _, err := svc.AddMessage(userID, "user", ticketID, "Ahi lo probé de nuevo y ahora sí anda"); err != nil {
		t.Fatalf("unexpected error adding user reply: %v", err)
	}
	if repo.tickets[ticketID].CloseRejectedAt != nil {
		t.Fatalf("expected close_rejected_at to be cleared after user reply")
	}
	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err != nil {
		t.Fatalf("expected resolve request to succeed immediately after user replied, got: %v", err)
	}

	// 6. User rejects again -> simulate 5 minutes elapsed -> agent can request again
	if _, err := svc.RejectClose(userID, "user", ticketID); err != nil {
		t.Fatalf("expected second reject close to succeed, got: %v", err)
	}
	expired := time.Now().Add(-CloseRequestCooldown - time.Second)
	repo.tickets[ticketID].CloseRejectedAt = &expired

	if _, err := svc.UpdateTicketStatus(agent1ID, "agent", ticketID, "resuelto"); err != nil {
		t.Fatalf("expected resolve request to succeed after 5-minute cooldown expired, got: %v", err)
	}
}
