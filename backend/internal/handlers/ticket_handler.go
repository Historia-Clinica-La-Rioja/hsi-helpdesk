package handlers

import (
	"net/http"
	"strings"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type TicketHandler struct {
	ticketService services.TicketService
}

func NewTicketHandler(ticketService services.TicketService) *TicketHandler {
	return &TicketHandler{
		ticketService: ticketService,
	}
}

type CreateTicketRequest struct {
	Title       string   `json:"title" binding:"required"`
	Description string   `json:"description" binding:"required"`
	Institution string   `json:"institution" binding:"required"`
	Priority    string   `json:"priority"`
	Tags        []string `json:"tags"`
	Attachments []string `json:"attachments"`
	Email       string   `json:"email"`
}

type UpdateTicketRequest struct {
	Description string `json:"description" binding:"required"`
	Priority    string `json:"priority" binding:"required"`
}

type AddMessageRequest struct {
	Content     string   `json:"content"`
	Attachments []string `json:"attachments"`
}

type UpdateTicketStatusRequest struct {
	Status string `json:"status" binding:"required"`
}

type AssignTicketRequest struct {
	AssignedTo string `json:"assigned_to" binding:"required"`
	Reason     string `json:"reason"`
}

type ChangeTicketPriorityRequest struct {
	Priority string `json:"priority" binding:"required"`
}

type TransferAttemptRequest struct {
	Status     string `json:"status" binding:"required"` // "cancelled" | "failed"
	Reason     string `json:"reason"`
	AssignedTo string `json:"assigned_to"`
}

// POST /api/tickets
func (h *TicketHandler) CreateTicket(c *gin.Context) {
	userObjID, _, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req CreateTicketRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	priority := req.Priority
	if priority == "" {
		priority = "Media"
	}

	apiTicket := &models.APITicket{
		Title:       req.Title,
		Description: req.Description,
		Institution: req.Institution,
		Priority:    priority,
		Tags:        req.Tags,
		Attachments: req.Attachments,
	}

	created, err := h.ticketService.CreateTicket(userObjID, apiTicket)
	if err != nil {
		errMsg := err.Error()
		lower := strings.ToLower(errMsg)
		if strings.Contains(lower, "correo") || strings.Contains(lower, "etiquetas") {
			c.JSON(http.StatusBadRequest, gin.H{"error": errMsg})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al crear ticket: " + errMsg})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Ticket creado correctamente",
		"ticket":  created,
	})
}

// GET /api/tickets
func (h *TicketHandler) GetTickets(c *gin.Context) {
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	tickets, err := h.ticketService.GetTickets(userObjID, role)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al obtener tickets: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, tickets)
}

// GET /api/tickets/:id
func (h *TicketHandler) GetTicket(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}

	ticket, err := h.ticketService.GetTicket(ticketObjID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Ticket no encontrado: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, ticket)
}

// PUT /api/tickets/:id
func (h *TicketHandler) UpdateTicket(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req UpdateTicketRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	updated, err := h.ticketService.UpdateTicket(userObjID, role, ticketObjID, &models.APITicket{
		Description: req.Description,
		Priority:    req.Priority,
	})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// POST /api/tickets/:id/messages
func (h *TicketHandler) AddMessage(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req AddMessageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	if strings.TrimSpace(req.Content) == "" && len(req.Attachments) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Debés enviar un mensaje o al menos un archivo adjunto"})
		return
	}

	apiMsg, err := h.ticketService.AddMessage(userObjID, role, ticketObjID, req.Content, req.Attachments...)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al guardar el comentario: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, apiMsg)
}

// PUT /api/tickets/:id/status
func (h *TicketHandler) UpdateTicketStatus(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req UpdateTicketStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	updated, err := h.ticketService.UpdateTicketStatus(userObjID, role, ticketObjID, req.Status)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// PUT /api/tickets/:id/assign
func (h *TicketHandler) AssignTicket(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req AssignTicketRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	agentObjID, err := primitive.ObjectIDFromHex(req.AssignedTo)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de agente inválido"})
		return
	}

	updated, err := h.ticketService.AssignTicket(userObjID, role, ticketObjID, agentObjID, req.Reason)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// POST /api/tickets/:id/transfer-attempt
func (h *TicketHandler) RecordTransferAttempt(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req TransferAttemptRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	var targetID *primitive.ObjectID
	if req.AssignedTo != "" {
		parsed, err := primitive.ObjectIDFromHex(req.AssignedTo)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ID de agente destino inválido"})
			return
		}
		targetID = &parsed
	}

	if err := h.ticketService.RecordTransferAttempt(userObjID, role, ticketObjID, req.Status, req.Reason, targetID); err != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"status": "recorded"})
}

// GET /api/agents
func (h *TicketHandler) GetAgents(c *gin.Context) {
	agents, err := h.ticketService.GetAgents()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al obtener agentes: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, agents)
}

// GET /api/tags
func (h *TicketHandler) GetTags(c *gin.Context) {
	tags, err := h.ticketService.GetTags()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al obtener etiquetas: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, tags)
}

// POST /api/tickets/:id/close/confirm
func (h *TicketHandler) ConfirmClose(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	updated, err := h.ticketService.ConfirmClose(userObjID, role, ticketObjID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// POST /api/tickets/:id/close/reject
func (h *TicketHandler) RejectClose(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	updated, err := h.ticketService.RejectClose(userObjID, role, ticketObjID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// PUT /api/tickets/:id/priority
func (h *TicketHandler) ChangeTicketPriority(c *gin.Context) {
	ticketObjID, ok := parseObjectIDParam(c, "id", "ID de ticket inválido")
	if !ok {
		return
	}
	userObjID, role, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req ChangeTicketPriorityRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	updated, err := h.ticketService.ChangeTicketPriority(userObjID, role, ticketObjID, req.Priority)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// --- Helpers internos ---

func extractAuthUser(c *gin.Context) (primitive.ObjectID, string, bool) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Usuario no autenticado"})
		return primitive.NilObjectID, "", false
	}

	userIDStr, ok := userIDVal.(string)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Token corrupto"})
		return primitive.NilObjectID, "", false
	}

	userObjID, err := primitive.ObjectIDFromHex(userIDStr)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "ID de usuario inválido"})
		return primitive.NilObjectID, "", false
	}

	role := "user"
	if roleVal, roleExists := c.Get("user_role"); roleExists {
		if r, ok := roleVal.(string); ok {
			role = r
		}
	}

	return userObjID, role, true
}

func parseObjectIDParam(c *gin.Context, paramName, errMsg string) (primitive.ObjectID, bool) {
	objID, err := primitive.ObjectIDFromHex(c.Param(paramName))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": errMsg})
		return primitive.NilObjectID, false
	}
	return objID, true
}