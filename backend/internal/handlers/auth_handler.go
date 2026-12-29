package handlers

import (
	"errors"
	"net/http"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/services"
	"github.com/gin-gonic/gin"
)

type LoginHSIRequest struct {
	Username string `json:"username" binding:"required"`
	DNI      string `json:"dni" binding:"required"`
}

type LoginAgentRequest struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

type LoginSSORequest struct {
	Token string `json:"token" binding:"required"`
}

type CompleteSSORequest struct {
	Username string `json:"username" binding:"required"`
	DNI      string `json:"dni" binding:"required"`
	Token    string `json:"token" binding:"required"`
}

type AuthHandler struct {
	authService services.AuthService
}

func NewAuthHandler(authService services.AuthService) *AuthHandler {
	return &AuthHandler{authService: authService}
}

func (h *AuthHandler) LoginHSI(c *gin.Context) {
	var req LoginHSIRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		respondAuthError(c, http.StatusBadRequest, "Usuario y DNI son obligatorios")
		return
	}

	user, token, err := h.authService.AuthenticateUser(req.Username, "user", req.DNI, "")
	if err != nil {
		respondAuthError(c, http.StatusUnauthorized, err.Error())
		return
	}

	respondAuthSuccess(c, user, token)
}

func (h *AuthHandler) LoginAgent(c *gin.Context) {
	var req LoginAgentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		respondAuthError(c, http.StatusBadRequest, "Usuario y Contraseña son obligatorios")
		return
	}

	user, token, err := h.authService.AuthenticateUser(req.Username, "agent", "", req.Password)
	if err != nil {
		respondAuthError(c, http.StatusUnauthorized, err.Error())
		return
	}

	respondAuthSuccess(c, user, token)
}

func (h *AuthHandler) LoginSSO(c *gin.Context) {
	var req LoginSSORequest
	if err := c.ShouldBindJSON(&req); err != nil {
		respondAuthError(c, http.StatusBadRequest, "El token de HSI es obligatorio")
		return
	}

	user, token, err := h.authService.AuthenticateSSO(req.Token, "user")
	if err != nil {
		if errors.Is(err, services.ErrUserNotRegistered) && user != nil {
			c.JSON(http.StatusAccepted, gin.H{
				"status": "requires_registration",
				"data": gin.H{
					"username":   user.Username,
					"first_name": user.FirstName,
					"last_name":  user.LastName,
				},
				"message": "Requiere completar datos (DNI) para ingresar.",
			})
			return
		}
		respondAuthError(c, http.StatusUnauthorized, err.Error())
		return
	}

	respondAuthSuccess(c, user, token)
}

func (h *AuthHandler) CompleteSSORegistration(c *gin.Context) {
	var req CompleteSSORequest
	if err := c.ShouldBindJSON(&req); err != nil {
		respondAuthError(c, http.StatusBadRequest, "DNI, Usuario y Token son obligatorios")
		return
	}

	user, token, err := h.authService.RegisterAndLoginSSO(req.Username, req.DNI, req.Token)
	if err != nil {
		respondAuthError(c, http.StatusInternalServerError, "No se pudo crear el usuario")
		return
	}

	respondAuthSuccess(c, user, token)
}

func (h *AuthHandler) Logout(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":  "success",
		"message": "Sesión cerrada correctamente",
	})
}

// --- Helpers internos ---

func respondAuthSuccess(c *gin.Context, user *models.User, token string) {
	c.JSON(http.StatusOK, gin.H{
		"status": "success",
		"data": gin.H{
			"token":               token,
			"first_name":          user.FirstName,
			"last_name":           user.LastName,
			"username":            user.Username,
			"email":               user.Email,
			"email_verified":      user.EmailVerified,
			"should_prompt_email": user.ShouldPromptEmail(),
		},
	})
}

func respondAuthError(c *gin.Context, statusCode int, message string) {
	c.JSON(statusCode, gin.H{
		"status":  "error",
		"message": message,
	})
}