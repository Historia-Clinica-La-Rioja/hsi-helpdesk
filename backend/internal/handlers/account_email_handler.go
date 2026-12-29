package handlers

import (
	"net/http"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/services"
	"github.com/gin-gonic/gin"
)

type AccountEmailHandler struct {
	service services.AccountEmailService
}

func NewAccountEmailHandler(service services.AccountEmailService) *AccountEmailHandler {
	return &AccountEmailHandler{service: service}
}

type RequestEmailCodeBody struct {
	Email string `json:"email" binding:"required"`
}

type VerifyEmailCodeBody struct {
	Code string `json:"code" binding:"required"`
}

// GET /api/account/email/status
func (h *AccountEmailHandler) GetStatus(c *gin.Context) {
	userID, _, ok := extractAuthUser(c)
	if !ok {
		return
	}

	user, err := h.service.GetEmailStatus(userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"status": "error", "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status": "success",
		"data": gin.H{
			"email":                  user.Email,
			"email_verified":         user.EmailVerified,
			"email_prompt_dismissed": user.EmailPromptDismissed,
			"should_prompt_email":    user.ShouldPromptEmail(),
		},
	})
}

// POST /api/account/email/request-code
func (h *AccountEmailHandler) RequestCode(c *gin.Context) {
	userID, _, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req RequestEmailCodeBody
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"status": "error", "error": "El correo electrónico es obligatorio"})
		return
	}

	normalized, cooldown, err := h.service.RequestVerificationCode(userID, req.Email)
	if err != nil {
		resp := gin.H{"status": "error", "error": err.Error()}
		if cooldown > 0 {
			resp["cooldown_seconds"] = cooldown
		}
		c.JSON(http.StatusBadRequest, resp)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status":           "success",
		"message":          "Enviamos un código de 6 dígitos a tu correo electrónico",
		"email":            normalized,
		"cooldown_seconds": cooldown,
	})
}

// POST /api/account/email/verify
func (h *AccountEmailHandler) VerifyCode(c *gin.Context) {
	userID, _, ok := extractAuthUser(c)
	if !ok {
		return
	}

	var req VerifyEmailCodeBody
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"status": "error", "error": "El código de verificación es obligatorio"})
		return
	}

	user, err := h.service.VerifyCode(userID, req.Code)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"status": "error", "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status":  "success",
		"message": "Correo electrónico verificado correctamente",
		"data": gin.H{
			"email":                  user.Email,
			"email_verified":         user.EmailVerified,
			"email_prompt_dismissed": user.EmailPromptDismissed,
			"should_prompt_email":    user.ShouldPromptEmail(),
		},
	})
}

// POST /api/account/email/dismiss
func (h *AccountEmailHandler) DismissPrompt(c *gin.Context) {
	userID, _, ok := extractAuthUser(c)
	if !ok {
		return
	}

	if err := h.service.DismissPrompt(userID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"status": "error", "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status":  "success",
		"message": "Preferencia registrada. No volveremos a mostrar este aviso al iniciar sesión.",
	})
}