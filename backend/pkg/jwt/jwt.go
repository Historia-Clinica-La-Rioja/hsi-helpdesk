package jwt

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	tokenIssuer            = "hsi-helpdesk"
	defaultExpirationHours = 24
	minSecretLength        = 32
	devFallbackSecret      = "secreto_de_desarrollo_por_defecto_cambiar_en_prod"
)

func GenerateToken(userID string, role string) (string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(role) == "" {
		return "", errors.New("user_id y role son obligatorios para generar el token")
	}

	secretKey, err := resolveSecretKey()
	if err != nil {
		return "", err
	}

	now := time.Now()
	claims := jwt.MapClaims{
		"user_id": userID,
		"role":    role,
		"iss":     tokenIssuer,
		"iat":     now.Unix(),
		"nbf":     now.Unix(),
		"exp":     now.Add(resolveTokenTTL()).Unix(),
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(secretKey)
}

func ValidateToken(tokenString string) (jwt.MapClaims, error) {
	secretKey, err := resolveSecretKey()
	if err != nil {
		return nil, err
	}

	token, err := jwt.Parse(
		tokenString,
		func(token *jwt.Token) (any, error) {
			if token.Method != jwt.SigningMethodHS256 {
				return nil, fmt.Errorf("método de firma inesperado: %v", token.Header["alg"])
			}
			return secretKey, nil
		},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(tokenIssuer),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(30*time.Second),
	)
	if err != nil {
		return nil, err
	}

	claims, ok := token.Claims.(jwt.MapClaims)
	if !ok || !token.Valid {
		return nil, errors.New("token inválido")
	}

	return claims, nil
}

// --- Helpers internos ---

func resolveSecretKey() ([]byte, error) {
	secret := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	isProd := strings.EqualFold(strings.TrimSpace(os.Getenv("APP_ENV")), "production")

	if secret == "" {
		if isProd {
			return nil, errors.New("JWT_SECRET no configurado en producción")
		}
		return []byte(devFallbackSecret), nil
	}

	if isProd && len(secret) < minSecretLength {
		return nil, fmt.Errorf("JWT_SECRET debe tener al menos %d caracteres", minSecretLength)
	}

	return []byte(secret), nil
}

func resolveTokenTTL() time.Duration {
	raw := strings.TrimSpace(os.Getenv("JWT_EXPIRATION_HOURS"))
	if raw == "" {
		return defaultExpirationHours * time.Hour
	}

	hours, err := strconv.Atoi(raw)
	if err != nil || hours <= 0 || hours > 168 {
		return defaultExpirationHours * time.Hour
	}

	return time.Duration(hours) * time.Hour
}