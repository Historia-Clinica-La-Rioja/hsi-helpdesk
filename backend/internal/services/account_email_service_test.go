package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type stubAccountEmailSender struct {
	lastOTPCode string
}

func (s *stubAccountEmailSender) ValidateEmail(raw string) (string, error) {
	return ValidateEmailFormat(raw)
}
func (s *stubAccountEmailSender) SendVerificationCode(recipient, userName, code string, expiresMinutes int) error {
	s.lastOTPCode = code
	return nil
}
func (s *stubAccountEmailSender) NotifyNewTicketToAgent(primitive.ObjectID, primitive.ObjectID, primitive.ObjectID, string, string, string, string, string, []string, string, int, time.Time) {
}
func (s *stubAccountEmailSender) NotifyTicketAssigned(primitive.ObjectID, primitive.ObjectID, string, string, string, string, string, time.Time) {
}
func (s *stubAccountEmailSender) NotifyTicketTransferred(primitive.ObjectID, primitive.ObjectID, primitive.ObjectID, string, string, string, string, string, time.Time) {
}
func (s *stubAccountEmailSender) NotifyTicketResolved(primitive.ObjectID, primitive.ObjectID, string, string, []string, string, string, int, time.Time, time.Time) {
}
func (s *stubAccountEmailSender) NotifyAgentPendingReply(primitive.ObjectID, primitive.ObjectID, primitive.ObjectID, string, string, string, string, int, time.Time, bool) {
}
func (s *stubAccountEmailSender) CancelPendingAgentReplies(primitive.ObjectID) {}
func (s *stubAccountEmailSender) StartWorker(context.Context)                  {}

type mockAccountUserRepo struct {
	users map[primitive.ObjectID]*models.User
}

func (m *mockAccountUserRepo) EnsureIndexes(context.Context) {}
func (m *mockAccountUserRepo) FindByID(id primitive.ObjectID) (*models.User, error) {
	u, ok := m.users[id]
	if !ok {
		return nil, mongo.ErrNoDocuments
	}
	cp := *u
	return &cp, nil
}
func (m *mockAccountUserRepo) FindByUsernameAndDNI(string, string) (*models.User, error) {
	return nil, errors.New("not implemented")
}
func (m *mockAccountUserRepo) FindByUsername(string) (*models.User, error) {
	return nil, errors.New("not implemented")
}
func (m *mockAccountUserRepo) FindByHSIID(int) (*models.User, error) {
	return nil, errors.New("not implemented")
}
func (m *mockAccountUserRepo) FindByEmailExcludingUser(email string, excludeUserID primitive.ObjectID) (*models.User, error) {
	for id, u := range m.users {
		if id != excludeUserID && strings.EqualFold(u.Email, email) {
			cp := *u
			return &cp, nil
		}
	}
	return nil, mongo.ErrNoDocuments
}
func (m *mockAccountUserRepo) UpdatePassword(primitive.ObjectID, string) error { return nil }
func (m *mockAccountUserRepo) SetVerifiedEmail(userID primitive.ObjectID, email string, verifiedAt time.Time) (*models.User, error) {
	for id, u := range m.users {
		if id != userID && strings.EqualFold(u.Email, email) {
			return nil, repositories.ErrDuplicateEmail
		}
	}
	u := m.users[userID]
	u.Email = strings.ToLower(strings.TrimSpace(email))
	u.EmailVerified = true
	ts := verifiedAt.UTC()
	u.EmailVerifiedAt = &ts
	u.EmailPromptDismissed = true
	cp := *u
	return &cp, nil
}
func (m *mockAccountUserRepo) DismissEmailPrompt(userID primitive.ObjectID) error {
	m.users[userID].EmailPromptDismissed = true
	return nil
}
func (m *mockAccountUserRepo) GetAgents() ([]models.User, error)          { return nil, nil }
func (m *mockAccountUserRepo) Create(u *models.User) (*models.User, error) { return u, nil }

type mockVerifRepo struct {
	records map[primitive.ObjectID]*models.EmailVerification
}

func (m *mockVerifRepo) EnsureIndexes(context.Context) {}
func (m *mockVerifRepo) FindByUserID(userID primitive.ObjectID) (*models.EmailVerification, error) {
	v, ok := m.records[userID]
	if !ok {
		return nil, mongo.ErrNoDocuments
	}
	cp := *v
	return &cp, nil
}
func (m *mockVerifRepo) Upsert(v *models.EmailVerification) error {
	cp := *v
	m.records[v.UserID] = &cp
	return nil
}
func (m *mockVerifRepo) IncrementAttempts(userID primitive.ObjectID) error {
	if v, ok := m.records[userID]; ok {
		v.Attempts++
	}
	return nil
}
func (m *mockVerifRepo) DeleteByUserID(userID primitive.ObjectID) error {
	delete(m.records, userID)
	return nil
}

func TestAccountEmailVerificationFlow(t *testing.T) {
	user1ID := primitive.NewObjectID()
	user2ID := primitive.NewObjectID()
	user3ID := primitive.NewObjectID()

	userRepo := &mockAccountUserRepo{
		users: map[primitive.ObjectID]*models.User{
			user1ID: {ID: user1ID, Username: "humberto", FirstName: "Humberto", LastName: "Perez", Role: "user"},
			user2ID: {ID: user2ID, Username: "agente1", Email: "ocupado@gmail.com", EmailVerified: true, Role: "AGENT"},
			user3ID: {ID: user3ID, Username: "omitido", FirstName: "Luis", Role: "user"},
		},
	}
	verifRepo := &mockVerifRepo{records: make(map[primitive.ObjectID]*models.EmailVerification)}
	sender := &stubAccountEmailSender{}
	svc := NewAccountEmailService(userRepo, verifRepo, sender)

	// 1. Primer ingreso: debe mostrar el pop-up
	u1, _ := svc.GetEmailStatus(user1ID)
	if !u1.ShouldPromptEmail() {
		t.Fatalf("expected ShouldPromptEmail()=true on first login")
	}

	// 2. Rechaza correo ya usado por otra cuenta
	if _, _, err := svc.RequestVerificationCode(user1ID, "ocupado@gmail.com"); err == nil {
		t.Fatalf("expected duplicate email error")
	}

	// 3. Solicitud válida genera código de 6 dígitos y activa cooldown de 60 s
	norm, cooldown, err := svc.RequestVerificationCode(user1ID, "Humberto.Perez@gmail.com")
	if err != nil {
		t.Fatalf("RequestVerificationCode failed: %v", err)
	}
	if norm != "humberto.perez@gmail.com" || cooldown != 60 || len(sender.lastOTPCode) != 6 {
		t.Fatalf("unexpected OTP response: norm=%q cooldown=%d code=%q", norm, cooldown, sender.lastOTPCode)
	}

	if _, rem, err := svc.RequestVerificationCode(user1ID, "humberto.perez@gmail.com"); err == nil || rem <= 0 {
		t.Fatalf("expected cooldown rejection on immediate resend")
	}

	// 4. Código incorrecto falla; código correcto verifica y apaga el pop-up futuro
	wrongCode := "000000"
	if sender.lastOTPCode == wrongCode {
		wrongCode = "111111"
	}
	if _, err := svc.VerifyCode(user1ID, wrongCode); err == nil {
		t.Fatalf("expected wrong OTP to fail")
	}

	verified, err := svc.VerifyCode(user1ID, sender.lastOTPCode)
	if err != nil {
		t.Fatalf("VerifyCode failed: %v", err)
	}
	if !verified.EmailVerified || verified.Email != "humberto.perez@gmail.com" || verified.ShouldPromptEmail() {
		t.Fatalf("expected verified email and ShouldPromptEmail()=false, got %+v", verified)
	}

	// 5. Quien omite en el primer ingreso no vuelve a ver el pop-up
	if err := svc.DismissPrompt(user3ID); err != nil {
		t.Fatalf("DismissPrompt failed: %v", err)
	}
	u3, _ := svc.GetEmailStatus(user3ID)
	if u3.ShouldPromptEmail() || u3.EmailVerified {
		t.Fatalf("expected ShouldPromptEmail()=false and EmailVerified=false after dismiss")
	}
}