package services

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

const (
	otpTTL         = 15 * time.Minute
	otpCooldown    = 60 * time.Second
	otpMaxAttempts = 5
	otpMaxPerHour  = 5
	otpRateWindow  = 1 * time.Hour
)

type AccountEmailService interface {
	GetEmailStatus(userID primitive.ObjectID) (*models.User, error)
	RequestVerificationCode(userID primitive.ObjectID, rawEmail string) (normalizedEmail string, cooldownSeconds int, err error)
	VerifyCode(userID primitive.ObjectID, rawCode string) (*models.User, error)
	DismissPrompt(userID primitive.ObjectID) error
}

type accountEmailService struct {
	userRepo     repositories.UserRepository
	verifRepo    repositories.EmailVerificationRepository
	emailService EmailService
}

func NewAccountEmailService(
	userRepo repositories.UserRepository,
	verifRepo repositories.EmailVerificationRepository,
	emailService EmailService,
) AccountEmailService {
	return &accountEmailService{
		userRepo:     userRepo,
		verifRepo:    verifRepo,
		emailService: emailService,
	}
}

func (s *accountEmailService) GetEmailStatus(userID primitive.ObjectID) (*models.User, error) {
	user, err := s.userRepo.FindByID(userID)
	if err != nil {
		return nil, errors.New("usuario no encontrado")
	}
	return user, nil
}

func (s *accountEmailService) RequestVerificationCode(userID primitive.ObjectID, rawEmail string) (string, int, error) {
	if s.emailService == nil {
		return "", 0, errors.New("el servicio de correo no está disponible")
	}

	user, err := s.userRepo.FindByID(userID)
	if err != nil {
		return "", 0, errors.New("usuario no encontrado")
	}

	normalized, err := s.emailService.ValidateEmail(rawEmail)
	if err != nil {
		return "", 0, err
	}

	if user.EmailVerified && strings.EqualFold(user.Email, normalized) {
		return "", 0, errors.New("este correo electrónico ya está verificado en tu cuenta")
	}

	// Control de unicidad sin revelar datos de otra cuenta
	existing, err := s.userRepo.FindByEmailExcludingUser(normalized, userID)
	if err == nil && existing != nil {
		return "", 0, repositories.ErrDuplicateEmail
	}
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return "", 0, errors.New("no se pudo validar la disponibilidad del correo electrónico")
	}

	now := time.Now().UTC()
	resendCount := 1
	windowStart := now

	prev, prevErr := s.verifRepo.FindByUserID(userID)
	if prevErr == nil && prev != nil {
		elapsed := now.Sub(prev.LastSentAt)
		if elapsed < otpCooldown {
			remaining := int((otpCooldown - elapsed).Seconds()) + 1
			return "", remaining, fmt.Errorf("esperá %d segundos antes de solicitar un nuevo código", remaining)
		}

		if now.Sub(prev.WindowStart) < otpRateWindow {
			if prev.ResendCount >= otpMaxPerHour {
				return "", 0, errors.New("alcanzaste el límite de envíos por hora. Intentá nuevamente más tarde")
			}
			resendCount = prev.ResendCount + 1
			windowStart = prev.WindowStart
		}
	}

	code, err := generateSixDigitOTP()
	if err != nil {
		return "", 0, errors.New("error interno generando el código de verificación")
	}

	displayName := formatUserDisplayName(user, "Usuario HSI", true)
	if err := s.emailService.SendVerificationCode(normalized, displayName, code, int(otpTTL.Minutes())); err != nil {
		return "", 0, err
	}

	record := &models.EmailVerification{
		UserID:      userID,
		Email:       normalized,
		CodeHash:    hashOTP(userID, normalized, code),
		ExpiresAt:   now.Add(otpTTL),
		Attempts:    0,
		MaxAttempts: otpMaxAttempts,
		LastSentAt:  now,
		ResendCount: resendCount,
		WindowStart: windowStart,
		CreatedAt:   now,
	}

	if err := s.verifRepo.Upsert(record); err != nil {
		return "", 0, errors.New("no se pudo registrar la verificación pendiente")
	}

	return normalized, int(otpCooldown.Seconds()), nil
}

func (s *accountEmailService) VerifyCode(userID primitive.ObjectID, rawCode string) (*models.User, error) {
	code := strings.TrimSpace(rawCode)
	if len(code) != 6 || !isAllDigits(code) {
		return nil, errors.New("ingresá un código numérico válido de 6 dígitos")
	}

	record, err := s.verifRepo.FindByUserID(userID)
	if err != nil || record == nil {
		return nil, errors.New("no hay un código de verificación pendiente. Solicitá uno nuevo")
	}

	now := time.Now().UTC()
	if now.After(record.ExpiresAt) {
		_ = s.verifRepo.DeleteByUserID(userID)
		return nil, errors.New("el código venció. Solicitá uno nuevo")
	}

	maxAttempts := record.MaxAttempts
	if maxAttempts <= 0 {
		maxAttempts = otpMaxAttempts
	}
	if record.Attempts >= maxAttempts {
		_ = s.verifRepo.DeleteByUserID(userID)
		return nil, errors.New("superaste el máximo de intentos fallidos. Solicitá un nuevo código")
	}

	expectedHash := hashOTP(userID, record.Email, code)
	if subtle.ConstantTimeCompare([]byte(expectedHash), []byte(record.CodeHash)) != 1 {
		_ = s.verifRepo.IncrementAttempts(userID)
		remaining := maxAttempts - (record.Attempts + 1)
		if remaining <= 0 {
			_ = s.verifRepo.DeleteByUserID(userID)
			return nil, errors.New("código incorrecto. Superaste el límite de intentos, solicitá un nuevo código")
		}
		return nil, fmt.Errorf("código incorrecto. Te quedan %d intento(s)", remaining)
	}

	updatedUser, err := s.userRepo.SetVerifiedEmail(userID, record.Email, now)
	if err != nil {
		if errors.Is(err, repositories.ErrDuplicateEmail) {
			return nil, repositories.ErrDuplicateEmail
		}
		return nil, errors.New("no se pudo guardar el correo verificado")
	}

	_ = s.verifRepo.DeleteByUserID(userID)
	return updatedUser, nil
}

func (s *accountEmailService) DismissPrompt(userID primitive.ObjectID) error {
	if err := s.userRepo.DismissEmailPrompt(userID); err != nil {
		return errors.New("no se pudo actualizar la preferencia")
	}
	return nil
}

func generateSixDigitOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func hashOTP(userID primitive.ObjectID, normalizedEmail, code string) string {
	sum := sha256.Sum256([]byte(userID.Hex() + ":" + normalizedEmail + ":" + code))
	return hex.EncodeToString(sum[:])
}

func isAllDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}