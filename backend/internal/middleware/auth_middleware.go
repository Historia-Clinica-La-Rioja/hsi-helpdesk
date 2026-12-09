package middleware

import (
	"net/http"
	"strings"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/pkg/jwt"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	maxTokenLength = 2048
	ctxUserIDKey   = "user_id"
	ctxUserRoleKey = "user_role"
)

var validRoles = map[string]struct{}{
	"user":  {},
	"agent": {},
	"owner": {},
	"admin": {},
}

func AuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		tokenString, ok := extractBearerToken(c.GetHeader("Authorization"))
		if !ok {
			abortUnauthorized(c, "Token de autorización faltante o con formato inválido")
			return
		}

		claims, err := jwt.ValidateToken(tokenString)
		if err != nil || claims == nil {
			abortUnauthorized(c, "Token inválido o expirado")
			return
		}

		userID, ok := claims["user_id"].(string)
		if !ok || userID == "" {
			abortUnauthorized(c, "Token inválido")
			return
		}
		if _, err := primitive.ObjectIDFromHex(userID); err != nil {
			abortUnauthorized(c, "Token inválido")
			return
		}

		role, ok := claims["role"].(string)
		role = strings.TrimSpace(role)
		if !ok {
			abortUnauthorized(c, "Token inválido")
			return
		}
		if _, allowed := validRoles[strings.ToLower(role)]; !allowed {
			abortUnauthorized(c, "Permisos inválidos en el token")
			return
		}

		c.Header("Cache-Control", "no-store")
		c.Header("Pragma", "no-cache")

		c.Set(ctxUserIDKey, userID)
		c.Set(ctxUserRoleKey, role)

		c.Next()
	}
}

// RequireRoles restringe rutas a roles específicos (ej: RequireRoles("agent", "owner"))
func RequireRoles(allowedRoles ...string) gin.HandlerFunc {
	allowed := make(map[string]struct{}, len(allowedRoles))
	for _, r := range allowedRoles {
		allowed[strings.ToLower(r)] = struct{}{}
	}

	return func(c *gin.Context) {
		roleVal, exists := c.Get(ctxUserRoleKey)
		roleStr, ok := roleVal.(string)
		if !exists || !ok {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Acceso denegado"})
			return
		}

		if _, permitted := allowed[strings.ToLower(roleStr)]; !permitted {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "No tenés permisos para realizar esta acción"})
			return
		}

		c.Next()
	}
}

// --- Helpers internos ---

func extractBearerToken(authHeader string) (string, bool) {
	parts := strings.Fields(authHeader)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return "", false
	}

	token := parts[1]
	if token == "" || len(token) > maxTokenLength {
		return "", false
	}

	return token, true
}

func abortUnauthorized(c *gin.Context, message string) {
	c.Header("WWW-Authenticate", `Bearer realm="hsi-helpdesk"`)
	c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": message})
}