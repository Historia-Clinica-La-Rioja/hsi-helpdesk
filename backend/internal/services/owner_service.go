package services

import (
	"errors"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"golang.org/x/crypto/bcrypt"
)

type OwnerService interface {
	VerifyActiveOwner(actorID primitive.ObjectID) error
	GetDashboard(from, to *time.Time) (*models.OwnerDashboardResponse, error)
	ListTickets(filter models.OwnerTicketFilter) (*models.OwnerTicketListResponse, error)
	GetTicketDetail(ticketID primitive.ObjectID) (*models.OwnerTicketDetail, error)
	ListTransfers(page, limit int, from, to *time.Time, agentID, ticketID *primitive.ObjectID) (*models.OwnerTransferListResponse, error)
	GetTransferStats(from, to *time.Time) (*models.OwnerTransferStatsResponse, error)
	GetAgentsMonitoring(from, to *time.Time, institutionID *primitive.ObjectID) ([]models.OwnerAgentMonitor, error)
	GetAgentActivity(agentID primitive.ObjectID, from, to *time.Time, institutionID *primitive.ObjectID) (*models.OwnerAgentActivityResponse, error)
	GetAgentRanking(from, to *time.Time) (*models.OwnerAgentRankingResponse, error)
	ListUsers(page, limit int, role, search string) (*models.OwnerUserListResponse, error)
	CreateUser(actorID primitive.ObjectID, req models.CreateOwnerUserRequest) (*models.OwnerUserDTO, error)
	UpdateUser(actorID, targetID primitive.ObjectID, req models.UpdateOwnerUserRequest) (*models.OwnerUserDTO, error)
	UpdateUserRole(actorID, targetID primitive.ObjectID, newRole string) (*models.OwnerUserDTO, error)
	DeleteUser(actorID, targetID primitive.ObjectID) error
	GetTicketsFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error)
	GetChatbotFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error)
}

type ownerService struct {
	repo repositories.OwnerRepository
}

func NewOwnerService(repo repositories.OwnerRepository) OwnerService {
	return &ownerService{repo: repo}
}

func (s *ownerService) VerifyActiveOwner(actorID primitive.ObjectID) error {
	ok, err := s.repo.IsActiveOwner(actorID)
	if err != nil {
		return errors.New("error verificando permisos de propietario")
	}
	if !ok {
		return errors.New("acceso denegado: se requiere rol owner activo")
	}
	return nil
}

func (s *ownerService) GetDashboard(from, to *time.Time) (*models.OwnerDashboardResponse, error) {
	return s.repo.GetDashboard(from, to)
}

func (s *ownerService) ListTickets(filter models.OwnerTicketFilter) (*models.OwnerTicketListResponse, error) {
	return s.repo.ListTickets(filter)
}

func (s *ownerService) GetTicketDetail(ticketID primitive.ObjectID) (*models.OwnerTicketDetail, error) {
	return s.repo.GetTicketDetail(ticketID)
}

func (s *ownerService) ListTransfers(page, limit int, from, to *time.Time, agentID, ticketID *primitive.ObjectID) (*models.OwnerTransferListResponse, error) {
	return s.repo.ListTransfers(page, limit, from, to, agentID, ticketID)
}

func (s *ownerService) GetTransferStats(from, to *time.Time) (*models.OwnerTransferStatsResponse, error) {
	return s.repo.GetTransferStats(from, to)
}

func (s *ownerService) GetAgentsMonitoring(from, to *time.Time, institutionID *primitive.ObjectID) ([]models.OwnerAgentMonitor, error) {
	return s.repo.GetAgentsMonitoring(from, to, institutionID)
}

func (s *ownerService) GetAgentActivity(agentID primitive.ObjectID, from, to *time.Time, institutionID *primitive.ObjectID) (*models.OwnerAgentActivityResponse, error) {
	return s.repo.GetAgentActivity(agentID, from, to, institutionID)
}

func (s *ownerService) GetAgentRanking(from, to *time.Time) (*models.OwnerAgentRankingResponse, error) {
	agents, err := s.repo.GetAgentsMonitoring(from, to, nil)
	if err != nil {
		return nil, err
	}

	resp := &models.OwnerAgentRankingResponse{
		TopThree:  []models.OwnerAgentMonitor{},
		AllAgents: agents,
	}
	if len(agents) == 0 {
		return resp, nil
	}

	top := agents[0]
	low := agents[len(agents)-1]
	resp.TopResolver = &top
	resp.LowestResolver = &low

	limit := 3
	if len(agents) < limit {
		limit = len(agents)
	}
	resp.TopThree = agents[:limit]

	return resp, nil
}

func (s *ownerService) ListUsers(page, limit int, role, search string) (*models.OwnerUserListResponse, error) {
	return s.repo.ListUsers(page, limit, role, search)
}

func (s *ownerService) CreateUser(actorID primitive.ObjectID, req models.CreateOwnerUserRequest) (*models.OwnerUserDTO, error) {
	if err := s.VerifyActiveOwner(actorID); err != nil {
		return nil, err
	}

	username := strings.TrimSpace(req.Username)
	firstName := strings.TrimSpace(req.FirstName)
	lastName := strings.TrimSpace(req.LastName)
	if username == "" || firstName == "" || lastName == "" {
		return nil, errors.New("usuario, nombre y apellido son obligatorios")
	}

	canonicalRole, err := normalizeCanonicalRole(req.Role)
	if err != nil {
		return nil, err
	}

	if existing, err := s.repo.FindActiveUserByUsername(username); err == nil && existing != nil {
		return nil, errors.New("ya existe una cuenta registrada con ese nombre de usuario")
	}

	var passwordPtr *string
	rawPassword := strings.TrimSpace(req.Password)
	if canonicalRole == models.RoleAgent || canonicalRole == models.RoleOwner {
		if len(rawPassword) < 6 {
			return nil, errors.New("la contraseña debe tener al menos 6 caracteres para agentes y propietarios")
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(rawPassword), bcrypt.DefaultCost)
		if err != nil {
			return nil, errors.New("error procesando la contraseña")
		}
		hashStr := string(hash)
		passwordPtr = &hashStr
	} else if rawPassword != "" {
		if len(rawPassword) < 6 {
			return nil, errors.New("la contraseña debe tener al menos 6 caracteres")
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(rawPassword), bcrypt.DefaultCost)
		if err != nil {
			return nil, errors.New("error procesando la contraseña")
		}
		hashStr := string(hash)
		passwordPtr = &hashStr
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	newUser := &models.User{
		Username:       username,
		Password:       passwordPtr,
		Role:           canonicalRole,
		IsActive:       isActive,
		DNI:            strings.TrimSpace(req.DNI),
		FirstName:      firstName,
		LastName:       lastName,
		Specialization: strings.TrimSpace(req.Specialization),
	}

	created, err := s.repo.CreateUser(newUser)
	if err != nil {
		return nil, err
	}

	dto := buildOwnerUserDTO(created)
	return &dto, nil
}

func (s *ownerService) UpdateUser(actorID, targetID primitive.ObjectID, req models.UpdateOwnerUserRequest) (*models.OwnerUserDTO, error) {
	if err := s.VerifyActiveOwner(actorID); err != nil {
		return nil, err
	}

	target, err := s.repo.FindUserByID(targetID)
	if err != nil || target.DeletedAt != nil {
		return nil, errors.New("usuario no encontrado")
	}

	setFields := bson.M{}

	if u := strings.TrimSpace(req.Username); u != "" && !strings.EqualFold(u, target.Username) {
		if existing, err := s.repo.FindActiveUserByUsername(u); err == nil && existing != nil && existing.ID != targetID {
			return nil, errors.New("ese nombre de usuario ya está en uso")
		}
		setFields["username"] = u
	}

	if fn := strings.TrimSpace(req.FirstName); fn != "" {
		setFields["first_name"] = fn
	}
	if ln := strings.TrimSpace(req.LastName); ln != "" {
		setFields["last_name"] = ln
	}
	if req.DNI != "" {
		setFields["identification_number"] = strings.TrimSpace(req.DNI)
	}
	if req.Specialization != "" {
		setFields["specialization"] = strings.TrimSpace(req.Specialization)
	}

	targetIsOwner := strings.EqualFold(target.Role, models.RoleOwner)

	if req.IsActive != nil {
		if targetIsOwner && !*req.IsActive {
			if actorID == targetID {
				return nil, errors.New("no podés desactivar tu propia cuenta de propietario")
			}
			if err := s.ensureNotLastOwner(); err != nil {
				return nil, err
			}
		}
		setFields["enable"] = *req.IsActive
	}

	if strings.TrimSpace(req.Role) != "" {
		canonicalRole, err := normalizeCanonicalRole(req.Role)
		if err != nil {
			return nil, err
		}
		if targetIsOwner && !strings.EqualFold(canonicalRole, models.RoleOwner) {
			if err := s.ensureNotLastOwner(); err != nil {
				return nil, err
			}
		}
		setFields["role"] = canonicalRole
	}

	if rawPwd := strings.TrimSpace(req.Password); rawPwd != "" {
		if len(rawPwd) < 6 {
			return nil, errors.New("la contraseña debe tener al menos 6 caracteres")
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(rawPwd), bcrypt.DefaultCost)
		if err != nil {
			return nil, errors.New("error procesando la contraseña")
		}
		setFields["password"] = string(hash)
	}

	if len(setFields) == 0 {
		dto := buildOwnerUserDTO(target)
		return &dto, nil
	}

	updated, err := s.repo.UpdateUser(targetID, setFields)
	if err != nil {
		return nil, err
	}

	dto := buildOwnerUserDTO(updated)
	return &dto, nil
}

func (s *ownerService) UpdateUserRole(actorID, targetID primitive.ObjectID, newRole string) (*models.OwnerUserDTO, error) {
	if err := s.VerifyActiveOwner(actorID); err != nil {
		return nil, err
	}

	canonicalRole, err := normalizeCanonicalRole(newRole)
	if err != nil {
		return nil, err
	}

	target, err := s.repo.FindUserByID(targetID)
	if err != nil || target.DeletedAt != nil {
		return nil, errors.New("usuario no encontrado")
	}

	if strings.EqualFold(target.Role, models.RoleOwner) && !strings.EqualFold(canonicalRole, models.RoleOwner) {
		if err := s.ensureNotLastOwner(); err != nil {
			return nil, err
		}
	}

	updated, err := s.repo.UpdateUser(targetID, bson.M{"role": canonicalRole})
	if err != nil {
		return nil, err
	}

	dto := buildOwnerUserDTO(updated)
	return &dto, nil
}

func (s *ownerService) DeleteUser(actorID, targetID primitive.ObjectID) error {
	if err := s.VerifyActiveOwner(actorID); err != nil {
		return err
	}

	if actorID == targetID {
		return errors.New("no podés eliminar tu propia cuenta de propietario")
	}

	target, err := s.repo.FindUserByID(targetID)
	if err != nil || target.DeletedAt != nil {
		return errors.New("usuario no encontrado")
	}

	if strings.EqualFold(target.Role, models.RoleOwner) {
		if err := s.ensureNotLastOwner(); err != nil {
			return err
		}
	}

	return s.repo.SoftDeleteUser(targetID)
}

func (s *ownerService) GetTicketsFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error) {
	return s.repo.GetTicketsFaqStats(period, from, to, limit)
}

func (s *ownerService) GetChatbotFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error) {
	return s.repo.GetChatbotFaqStats(period, from, to, limit)
}

func (s *ownerService) ensureNotLastOwner() error {
	ownersCount, err := s.repo.CountActiveOwners()
	if err != nil {
		return errors.New("no se pudo verificar la cantidad de propietarios activos")
	}
	if ownersCount <= 1 {
		return errors.New("operación bloqueada: no se puede eliminar ni degradar al último propietario del sistema")
	}
	return nil
}

func normalizeCanonicalRole(role string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "owner":
		return models.RoleOwner, nil
	case "agent", "admin":
		return models.RoleAgent, nil
	case "user":
		return models.RoleUser, nil
	default:
		return "", errors.New("rol inválido: los roles permitidos son owner, agent y user")
	}
}

func buildOwnerUserDTO(u *models.User) models.OwnerUserDTO {
	createdAt := u.ID.Timestamp()
	if u.CreatedAt != nil && !u.CreatedAt.IsZero() {
		createdAt = *u.CreatedAt
	} else if u.CreatedOn != nil && !u.CreatedOn.IsZero() {
		createdAt = *u.CreatedOn
	}
	fullName := strings.TrimSpace(u.FirstName + " " + u.LastName)
	if fullName == "" {
		fullName = u.Username
	}
	isOnline := !u.IsOnlineForcedOff && u.LastSeenAt != nil && time.Since(*u.LastSeenAt) <= 65*time.Second
	return models.OwnerUserDTO{
		ID:             u.ID.Hex(),
		Username:       u.Username,
		FirstName:      u.FirstName,
		LastName:       u.LastName,
		FullName:       fullName,
		Role:           u.Role,
		DNI:            u.DNI,
		Specialization: u.Specialization,
		HasPassword:    u.Password != nil && strings.TrimSpace(*u.Password) != "",
		IsActive:       u.IsActive,
		IsOnline:       isOnline,
		LastSeenAt:     u.LastSeenAt,
		CreatedAt:      createdAt,
	}
}