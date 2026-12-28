package services

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/pkg/jwt"
	"golang.org/x/crypto/bcrypt"
)

const (
	defaultHSIAPIURL  = "https://hsi-dev.nubecenter.com.ar/api"
	hsiRequestTimeout = 4 * time.Second
)

var ErrUserNotRegistered = errors.New("usuario_no_registrado")

type AuthService interface {
	AuthenticateUser(username, role, dni, password string) (*models.User, string, error)
	AuthenticateSSO(hsiToken string, role string) (*models.User, string, error)
	RegisterAndLoginSSO(username, dni, base64Payload string) (*models.User, string, error)
}

type authService struct {
	userRepo   repositories.UserRepository
	hsiApiUrl  string
	httpClient *http.Client
}

type hsiPublicUserResponse struct {
	FirstName            string `json:"firstName"`
	LastName             string `json:"lastName"`
	IdentificationType   string `json:"identificationType"`
	IdentificationNumber string `json:"identificationNumber"`
	UserID               int    `json:"userId"`
	Username             string `json:"username"`
	FullName             string `json:"fullName"`
}

type hsiPayloadData struct {
	ID        int    `json:"id"`
	Username  string `json:"username"`
	Email     string `json:"email"`
	Token     string `json:"token"`
	PersonDto struct {
		FirstName            string `json:"firstName"`
		LastName             string `json:"lastName"`
		IdentificationNumber string `json:"identificationNumber"`
	} `json:"personDto"`
}

type hsiIdentity struct {
	HSIID     int
	Username  string
	Email     string
	FirstName string
	LastName  string
	DNI       string
}

func NewAuthService(repo repositories.UserRepository, hsiApiUrl string) AuthService {
	cleanURL := strings.TrimRight(hsiApiUrl, "/")
	if cleanURL == "" {
		cleanURL = defaultHSIAPIURL
	}
	return &authService{
		userRepo:   repo,
		hsiApiUrl:  cleanURL,
		httpClient: &http.Client{Timeout: hsiRequestTimeout},
	}
}

func (s *authService) AuthenticateSSO(base64Payload string, role string) (*models.User, string, error) {
	identity, err := s.resolveHSIIdentity(base64Payload)
	if err != nil {
		return nil, "", err
	}

	log.Printf("Identidad SSO procesada -> ID HSI: %d, Username: %s, Email: %s", identity.HSIID, identity.Username, identity.Email)

	var user *models.User
	var dbErr error
	if identity.HSIID > 0 {
		user, dbErr = s.userRepo.FindByHSIID(identity.HSIID)
	}

	if dbErr != nil || user == nil {
		searchIdentifier := identity.identifier()
		log.Printf("Usuario HSI ID %d no existe en Mongo. Requiere registro (identificador: %s)", identity.HSIID, searchIdentifier)

		tempUser := &models.User{
			Username:  searchIdentifier,
			FirstName: identity.FirstName,
			LastName:  identity.LastName,
			DNI:       identity.DNI,
		}
		return tempUser, "", ErrUserNotRegistered
	}

	if isAccountBlocked(user) {
		return nil, "", errors.New("cuenta deshabilitada o eliminada")
	}

	userRole := resolveSSORole(user.Role)
	token, jwtErr := jwt.GenerateToken(user.ID.Hex(), userRole)
	if jwtErr != nil {
		return nil, "", errors.New("error al generar el token interno")
	}

	return user, token, nil
}

func (s *authService) RegisterAndLoginSSO(username, dni, base64Payload string) (*models.User, string, error) {
	log.Printf("Iniciando registro de usuario SSO faltante (Username: %s, DNI: %s)", username, dni)

	identity, err := s.resolveHSIIdentity(base64Payload)
	if err != nil {
		log.Printf("Advertencia: no se pudo extraer perfil completo del payload SSO: %v", err)
		identity = &hsiIdentity{}
	}

	now := time.Now().UTC()
	newUser := models.User{
		HSIID:     identity.HSIID,
		Username:  username,
		Role:      models.RoleUser,
		IsActive:  true,
		FirstName: identity.FirstName,
		LastName:  identity.LastName,
		DNI:       dni,
		CreatedAt: &now,
		UpdatedAt: &now,
	}

	createdUser, createErr := s.userRepo.Create(&newUser)
	if createErr != nil {
		log.Printf("Error al registrar nuevo usuario SSO en BD: %v", createErr)
		return nil, "", errors.New("no se pudo registrar el usuario en el sistema de tickets")
	}

	token, jwtErr := jwt.GenerateToken(createdUser.ID.Hex(), createdUser.Role)
	if jwtErr != nil {
		log.Printf("Error al generar token interno para nuevo usuario SSO: %v", jwtErr)
		return nil, "", errors.New("error al generar el token de inicio de sesión")
	}

	return createdUser, token, nil
}

func (s *authService) AuthenticateUser(username, role, dni, password string) (*models.User, string, error) {
	username = strings.TrimSpace(username)
	dni = strings.TrimSpace(dni)
	switch strings.ToLower(role) {
	case "user":
		if dni == "" {
			return nil, "", errors.New("el DNI es obligatorio para acceder como usuario")
		}
		user, err := s.userRepo.FindByUsernameAndDNI(username, dni)
		if err != nil {
			return nil, "", errors.New("credenciales inválidas")
		}
		if isAccountBlocked(user) {
			return nil, "", errors.New("cuenta deshabilitada o eliminada")
		}

		token, err := jwt.GenerateToken(user.ID.Hex(), models.RoleUser)
		if err != nil {
			return nil, "", err
		}
		return user, token, nil

	case "agent":
		if password == "" {
			return nil, "", errors.New("la contraseña es obligatoria para acceder como agente")
		}
		user, err := s.userRepo.FindByUsername(username)
		if err != nil || user.Password == nil {
			return nil, "", errors.New("credenciales inválidas")
		}
		if isAccountBlocked(user) {
			return nil, "", errors.New("cuenta deshabilitada o eliminada")
		}
		if !isAdminPortalRole(user.Role) {
			return nil, "", errors.New("no tenés permisos para ingresar al portal de soporte")
		}

		if err := s.verifyAndMigratePassword(user, password); err != nil {
			return nil, "", err
		}

		token, err := jwt.GenerateToken(user.ID.Hex(), user.Role)
		if err != nil {
			return nil, "", err
		}
		return user, token, nil

	default:
		return nil, "", errors.New("rol no válido")
	}
}

func (s *authService) resolveHSIIdentity(payload string) (*hsiIdentity, error) {
	if pubUser, err := s.fetchPublicUserFromHSI(payload); err == nil && pubUser != nil {
		return &hsiIdentity{
			HSIID:     pubUser.UserID,
			Username:  pubUser.Username,
			FirstName: pubUser.FirstName,
			LastName:  pubUser.LastName,
			DNI:       pubUser.IdentificationNumber,
		}, nil
	}

	decodedBytes, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		log.Printf("Error al decodificar Base64 y falló /auth/public-user: %v", err)
		return nil, errors.New("datos de identidad inválidos")
	}

	var hsiData hsiPayloadData
	if err := json.Unmarshal(decodedBytes, &hsiData); err != nil {
		log.Printf("Error al parsear JSON del perfil SSO: %v", err)
		return nil, errors.New("formato de perfil incorrecto")
	}

	identity := &hsiIdentity{
		HSIID:     hsiData.ID,
		Username:  hsiData.Username,
		Email:     hsiData.Email,
		FirstName: hsiData.PersonDto.FirstName,
		LastName:  hsiData.PersonDto.LastName,
		DNI:       hsiData.PersonDto.IdentificationNumber,
	}

	if identity.Username == "" && hsiData.Token != "" {
		if pubFromInner, errInner := s.fetchPublicUserFromHSI(hsiData.Token); errInner == nil && pubFromInner != nil {
			identity.Username = pubFromInner.Username
			if identity.HSIID == 0 {
				identity.HSIID = pubFromInner.UserID
			}
			if identity.DNI == "" {
				identity.DNI = pubFromInner.IdentificationNumber
			}
		}
	}

	return identity, nil
}

func (s *authService) fetchPublicUserFromHSI(tokenParam string) (*hsiPublicUserResponse, error) {
	baseURLs := []string{s.hsiApiUrl}
	if s.hsiApiUrl != defaultHSIAPIURL {
		baseURLs = append(baseURLs, defaultHSIAPIURL)
	}

	for _, base := range baseURLs {
		if base == "" {
			continue
		}

		endpoint := fmt.Sprintf("%s/auth/public-user?token=%s", strings.TrimRight(base, "/"), url.QueryEscape(tokenParam))
		req, err := http.NewRequest(http.MethodGet, endpoint, nil)
		if err != nil {
			continue
		}
		req.Header.Set("Accept", "application/json")
		req.Header.Set("token", tokenParam)

		resp, err := s.httpClient.Do(req)
		if err != nil {
			log.Printf("Error de red consultando %s/auth/public-user: %v", base, err)
			continue
		}

		bodyBytes, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()
		if readErr != nil {
			continue
		}

		log.Printf("Respuesta de %s/auth/public-user -> Status: %d", base, resp.StatusCode)

		if resp.StatusCode == http.StatusOK {
			var pubUser hsiPublicUserResponse
			if err := json.Unmarshal(bodyBytes, &pubUser); err == nil && pubUser.Username != "" {
				log.Printf("Usuario obtenido desde /auth/public-user: %s (ID: %d)", pubUser.Username, pubUser.UserID)
				return &pubUser, nil
			}
		}
	}

	return nil, errors.New("no se pudo obtener el usuario desde /auth/public-user")
}

func (s *authService) verifyAndMigratePassword(user *models.User, plainPassword string) error {
	if user.Password == nil || strings.TrimSpace(*user.Password) == "" {
		return errors.New("credenciales inválidas")
	}
	stored := *user.Password
	isBcrypt := strings.HasPrefix(stored, "$2a$") || strings.HasPrefix(stored, "$2b$") || strings.HasPrefix(stored, "$2y$")

	if isBcrypt {
		if err := bcrypt.CompareHashAndPassword([]byte(stored), []byte(plainPassword)); err != nil {
			return errors.New("credenciales inválidas")
		}
		return nil
	}

	if stored != plainPassword {
		return errors.New("credenciales inválidas")
	}

	newHash, err := bcrypt.GenerateFromPassword([]byte(plainPassword), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("failed to hash password: %w", err)
	}
	if err := s.userRepo.UpdatePassword(user.ID, string(newHash)); err != nil {
		return fmt.Errorf("failed to update password in DB: %w", err)
	}
	return nil
}

func (id *hsiIdentity) identifier() string {
	if id.Username != "" {
		return id.Username
	}
	if id.Email != "" {
		return id.Email
	}
	return fmt.Sprintf("hsi_user_%d@hsi.local", id.HSIID)
}

func isAccountBlocked(user *models.User) bool {
	return user == nil || user.DeletedAt != nil || !user.IsActive
}

func isAdminPortalRole(role string) bool {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "agent", "admin", "owner":
		return true
	default:
		return false
	}
}

func resolveSSORole(dbRole string) string {
	r := strings.ToLower(strings.TrimSpace(dbRole))
	if r == "" || r == "agent" || r == "admin" || r == "owner" {
		return models.RoleUser
	}
	return dbRole
}