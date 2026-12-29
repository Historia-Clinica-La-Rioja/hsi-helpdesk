package handlers

import (
	"errors"
	"net/http"
	"strings"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type ShiftHandler struct {
	shiftService services.ShiftService
}

func NewShiftHandler(shiftService services.ShiftService) *ShiftHandler {
	return &ShiftHandler{shiftService: shiftService}
}

// GET /api/shifts?start=...&end=...&agentIds=...&specialty=...
func (h *ShiftHandler) ListShifts(c *gin.Context) {
	viewer, ok := extractShiftViewer(c)
	if !ok {
		return
	}

	filter := models.ShiftFilter{
		StartDate: strings.TrimSpace(c.Query("start")),
		EndDate:   strings.TrimSpace(c.Query("end")),
		Specialty: strings.TrimSpace(c.Query("specialty")),
	}

	rawAgentIDs := strings.TrimSpace(c.Query("agentIds"))
	if strings.EqualFold(rawAgentIDs, "none") {
		filter.NoAgentsSelected = true
	} else if rawAgentIDs != "" {
		parts := strings.Split(rawAgentIDs, ",")
		ids := make([]primitive.ObjectID, 0, len(parts))
		for _, p := range parts {
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			oid, err := primitive.ObjectIDFromHex(p)
			if err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": "agentIds contiene un ID inválido"})
				return
			}
			ids = append(ids, oid)
		}
		filter.AgentIDs = ids
	}

	res, err := h.shiftService.ListShifts(filter, viewer)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo turnos de agentes"})
		return
	}
	c.JSON(http.StatusOK, res)
}

// GET /api/shifts/:id
func (h *ShiftHandler) GetShift(c *gin.Context) {
	viewer, ok := extractShiftViewer(c)
	if !ok {
		return
	}

	id, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de turno inválido"})
		return
	}

	res, err := h.shiftService.GetShiftByID(id, viewer)
	if err != nil {
		writeShiftError(c, err)
		return
	}
	c.JSON(http.StatusOK, res)
}

// POST /api/shifts
func (h *ShiftHandler) CreateShift(c *gin.Context) {
	actorID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}

	var req models.CreateShiftRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos del turno inválidos: " + err.Error()})
		return
	}

	created, err := h.shiftService.CreateShift(actorID, req)
	if err != nil {
		writeShiftError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// PUT /api/shifts/:id
func (h *ShiftHandler) UpdateShift(c *gin.Context) {
	id, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de turno inválido"})
		return
	}

	var req models.UpdateShiftRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos inválidos: " + err.Error()})
		return
	}

	updated, err := h.shiftService.UpdateShift(id, req)
	if err != nil {
		writeShiftError(c, err)
		return
	}
	c.JSON(http.StatusOK, updated)
}

// DELETE /api/shifts/:id?scope=single|following|all
func (h *ShiftHandler) DeleteShift(c *gin.Context) {
	id, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de turno inválido"})
		return
	}

	scope := strings.TrimSpace(c.Query("scope"))
	deletedCount, err := h.shiftService.DeleteShift(id, scope)
	if err != nil {
		writeShiftError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"status":       "deleted",
		"deletedCount": deletedCount,
	})
}

func extractShiftViewer(c *gin.Context) (models.ShiftViewer, bool) {
	userID, ok := extractAuthUserObjectID(c)
	if !ok {
		return models.ShiftViewer{}, false
	}
	roleStr := ""
	if roleVal, exists := c.Get("user_role"); exists {
		if parsed, okRole := roleVal.(string); okRole {
			roleStr = strings.TrimSpace(parsed)
		}
	}
	return models.ShiftViewer{
		UserID: userID,
		Role:   roleStr,
	}, true
}

func writeShiftError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, services.ErrShiftOverlap):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	case errors.Is(err, services.ErrShiftNotFound), errors.Is(err, services.ErrAgentNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
	case errors.Is(err, services.ErrShiftInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error procesando operación de turno"})
	}
}
