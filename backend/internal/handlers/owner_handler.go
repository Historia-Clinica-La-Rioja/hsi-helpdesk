package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type OwnerHandler struct {
	ownerService services.OwnerService
}

func NewOwnerHandler(ownerService services.OwnerService) *OwnerHandler {
	return &OwnerHandler{ownerService: ownerService}
}

func (h *OwnerHandler) RequireActiveOwnerMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		actorID, ok := extractAuthUserObjectID(c)
		if !ok {
			c.Abort()
			return
		}
		if err := h.ownerService.VerifyActiveOwner(actorID); err != nil {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": err.Error()})
			return
		}
		c.Next()
	}
}

func (h *OwnerHandler) GetDashboard(c *gin.Context) {
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	data, err := h.ownerService.GetDashboard(from, to)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo métricas del dashboard"})
		return
	}
	c.JSON(http.StatusOK, data)
}

func (h *OwnerHandler) ListTickets(c *gin.Context) {
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	page, limit := parsePagination(c, 1, 20)
	filter := models.OwnerTicketFilter{
		Page:       page,
		Limit:      limit,
		Status:     c.Query("status"),
		Tag:        c.Query("tag"),
		Search:     c.Query("search"),
		Unassigned: strings.EqualFold(c.Query("unassigned"), "true"),
		Unanswered: strings.EqualFold(c.Query("unanswered"), "true"),
		From:       from,
		To:         to,
	}

	res, err := h.ownerService.ListTickets(filter)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo listado de tickets"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) GetTicketDetail(c *gin.Context) {
	ticketID, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de ticket inválido"})
		return
	}

	detail, err := h.ownerService.GetTicketDetail(ticketID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Ticket no encontrado"})
		return
	}
	c.JSON(http.StatusOK, detail)
}

func (h *OwnerHandler) ListTransfers(c *gin.Context) {
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	page, limit := parsePagination(c, 1, 20)
	var agentID, ticketID *primitive.ObjectID
	if rawAgent := strings.TrimSpace(c.Query("agent_id")); rawAgent != "" {
		id, err := primitive.ObjectIDFromHex(rawAgent)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "agent_id inválido"})
			return
		}
		agentID = &id
	}
	if rawTicket := strings.TrimSpace(c.Query("ticket_id")); rawTicket != "" {
		id, err := primitive.ObjectIDFromHex(rawTicket)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ticket_id inválido"})
			return
		}
		ticketID = &id
	}

	res, err := h.ownerService.ListTransfers(page, limit, from, to, agentID, ticketID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo historial de transferencias"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) GetTransferStats(c *gin.Context) {
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	res, err := h.ownerService.GetTransferStats(from, to)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo estadísticas de transferencias"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) ListAgents(c *gin.Context) {
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var institutionID *primitive.ObjectID
	if rawInst := strings.TrimSpace(c.Query("institution")); rawInst != "" {
		oid, err := primitive.ObjectIDFromHex(rawInst)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ID de establecimiento inválido"})
			return
		}
		institutionID = &oid
	}

	res, err := h.ownerService.GetAgentsMonitoring(from, to, institutionID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo monitoreo de agentes"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) GetAgentActivity(c *gin.Context) {
	agentID, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de agente inválido"})
		return
	}
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var institutionID *primitive.ObjectID
	if rawInst := strings.TrimSpace(c.Query("institution")); rawInst != "" {
		oid, err := primitive.ObjectIDFromHex(rawInst)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ID de establecimiento inválido"})
			return
		}
		institutionID = &oid
	}

	res, err := h.ownerService.GetAgentActivity(agentID, from, to, institutionID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Agente no encontrado"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) GetAgentRanking(c *gin.Context) {
	_, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	res, err := h.ownerService.GetAgentRanking(from, to)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo ranking de agentes"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) ListUsers(c *gin.Context) {
	page, limit := parsePagination(c, 1, 20)
	res, err := h.ownerService.ListUsers(page, limit, c.Query("role"), c.Query("search"))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo usuarios"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) CreateUser(c *gin.Context) {
	actorID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}
	var req models.CreateOwnerUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos de usuario inválidos: " + err.Error()})
		return
	}

	created, err := h.ownerService.CreateUser(actorID, req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, created)
}

func (h *OwnerHandler) UpdateUser(c *gin.Context) {
	actorID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}
	targetID, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de usuario inválido"})
		return
	}
	var req models.UpdateOwnerUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	updated, err := h.ownerService.UpdateUser(actorID, targetID, req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, updated)
}

func (h *OwnerHandler) UpdateUserRole(c *gin.Context) {
	actorID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}
	targetID, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de usuario inválido"})
		return
	}
	var req models.UpdateOwnerUserRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Rol obligatorio"})
		return
	}

	updated, err := h.ownerService.UpdateUserRole(actorID, targetID, req.Role)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, updated)
}

func (h *OwnerHandler) DeleteUser(c *gin.Context) {
	actorID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}
	targetID, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de usuario inválido"})
		return
	}

	if err := h.ownerService.DeleteUser(actorID, targetID); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "deleted"})
}

func (h *OwnerHandler) GetTicketsFaqStats(c *gin.Context) {
	period, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	_, limit := parsePagination(c, 1, 20)

	res, err := h.ownerService.GetTicketsFaqStats(period, from, to, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo estadísticas de preguntas en tickets"})
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h *OwnerHandler) GetChatbotFaqStats(c *gin.Context) {
	period, from, to, err := parsePeriodRange(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	_, limit := parsePagination(c, 1, 20)

	res, err := h.ownerService.GetChatbotFaqStats(period, from, to, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo estadísticas del chatbot estático"})
		return
	}
	c.JSON(http.StatusOK, res)
}

// --- Helpers de query params ---

func parsePagination(c *gin.Context, defaultPage, defaultLimit int) (int, int) {
	page := defaultPage
	limit := defaultLimit
	if p, err := strconv.Atoi(c.Query("page")); err == nil && p > 0 {
		page = p
	}
	if l, err := strconv.Atoi(c.Query("limit")); err == nil && l > 0 && l <= 100 {
		limit = l
	}
	return page, limit
}

func parsePeriodRange(c *gin.Context) (string, *time.Time, *time.Time, error) {
	period := strings.ToLower(strings.TrimSpace(c.Query("period")))
	rawFrom := strings.TrimSpace(c.Query("from"))
	rawTo := strings.TrimSpace(c.Query("to"))

	now := time.Now().UTC()
	var from, to *time.Time

	if rawFrom != "" {
		parsed, err := parseFlexibleDate(rawFrom, false)
		if err != nil {
			return "", nil, nil, err
		}
		from = &parsed
	}
	if rawTo != "" {
		parsed, err := parseFlexibleDate(rawTo, true)
		if err != nil {
			return "", nil, nil, err
		}
		to = &parsed
	}

	if from != nil || to != nil {
		if period == "" {
			period = "custom"
		}
		return period, from, to, nil
	}

	switch period {
	case "day", "today":
		start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
		end := now
		return "day", &start, &end, nil
	case "week", "7d":
		start := now.AddDate(0, 0, -7)
		end := now
		return "week", &start, &end, nil
	case "month", "30d":
		start := now.AddDate(0, 0, -30)
		end := now
		return "month", &start, &end, nil
	default:
		return "all", nil, nil, nil
	}
}

func parseFlexibleDate(raw string, endOfDay bool) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t.UTC(), nil
	}
	t, err := time.Parse("2006-01-02", raw)
	if err != nil {
		return time.Time{}, err
	}
	if endOfDay {
		return time.Date(t.Year(), t.Month(), t.Day(), 23, 59, 59, int(time.Second-time.Millisecond), time.UTC), nil
	}
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC), nil
}