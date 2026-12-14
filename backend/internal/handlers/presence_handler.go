package handlers

import (
	"net/http"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type PresenceHandler struct {
	eventRepo repositories.EventRepository
}

func NewPresenceHandler(eventRepo repositories.EventRepository) *PresenceHandler {
	return &PresenceHandler{eventRepo: eventRepo}
}

// POST /api/presence/heartbeat
func (h *PresenceHandler) Heartbeat(c *gin.Context) {
	userObjID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}

	if err := h.eventRepo.UpdateUserPresence(userObjID, true); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error actualizando presencia"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"status": "online"})
}

// POST /api/presence/offline
func (h *PresenceHandler) Offline(c *gin.Context) {
	userObjID, ok := extractAuthUserObjectID(c)
	if !ok {
		return
	}

	if err := h.eventRepo.UpdateUserPresence(userObjID, false); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error marcando desconexión"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"status": "offline"})
}

func extractAuthUserObjectID(c *gin.Context) (primitive.ObjectID, bool) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Usuario no autenticado"})
		return primitive.NilObjectID, false
	}
	userIDStr, ok := userIDVal.(string)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Token inválido"})
		return primitive.NilObjectID, false
	}
	objID, err := primitive.ObjectIDFromHex(userIDStr)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "ID de usuario inválido"})
		return primitive.NilObjectID, false
	}
	return objID, true
}