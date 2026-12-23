package config

import (
	"os"
	"strconv"
	"strings"

	"github.com/joho/godotenv"
)

type Config struct {
	MongoURI               string
	MongoDB                string
	ServerPort             string
	HsiApiUrl              string
	EmailEnabled           bool
	SMTPHost               string
	SMTPPort               int
	SMTPUser               string
	SMTPPass               string
	SMTPFromName           string
	SMTPFromEmail          string
	SMTPCheckMX            bool
	AppPublicURL           string
	ShiftHighLoadThreshold int
	ShiftLowResolutionPct  float64
	ShiftTimezone          string
}

func LoadConfig() *Config {
	_ = godotenv.Load()

	smtpPort := getEnvInt("SMTP_PORT", 587)

	cfg := &Config{
		MongoURI:               getEnv("MONGO_URI", "mongodb://localhost:27017"),
		MongoDB:                getEnv("MONGO_DB", "hsi_tickets"),
		ServerPort:             getEnv("SERVER_PORT", "8080"),
		HsiApiUrl:              getEnv("HSI_API_URL", "http://host.docker.internal:8080/api/account/info"),
		EmailEnabled:           strings.EqualFold(getEnv("EMAIL_ENABLED", "false"), "true"),
		SMTPHost:               getEnv("SMTP_HOST", ""),
		SMTPPort:               smtpPort,
		SMTPUser:               getEnv("SMTP_USER", ""),
		SMTPPass:               getEnv("SMTP_PASS", ""),
		SMTPFromName:           getEnv("SMTP_FROM_NAME", "Soporte HSI La Rioja"),
		SMTPFromEmail:          getEnv("SMTP_FROM_EMAIL", ""),
		SMTPCheckMX:            strings.EqualFold(getEnv("SMTP_CHECK_MX", "false"), "true"),
		AppPublicURL:           strings.TrimRight(getEnv("APP_PUBLIC_URL", "http://localhost:4200"), "/"),
		ShiftHighLoadThreshold: getEnvInt("SHIFT_HIGH_LOAD_THRESHOLD", 15),
		ShiftLowResolutionPct:  getEnvFloat("SHIFT_LOW_RESOLUTION_PCT", 40),
		ShiftTimezone:          getEnv("SHIFT_TIMEZONE", "America/Argentina/Buenos_Aires"),
	}

	return cfg
}

func getEnv(key, defaultValue string) string {
	if value, exists := os.LookupEnv(key); exists {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return defaultValue
}

func getEnvInt(key string, defaultValue int) int {
	if value, exists := os.LookupEnv(key); exists {
		if parsed, err := strconv.Atoi(strings.TrimSpace(value)); err == nil && parsed > 0 {
			return parsed
		}
	}
	return defaultValue
}

func getEnvFloat(key string, defaultValue float64) float64 {
	if value, exists := os.LookupEnv(key); exists {
		if parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64); err == nil && parsed > 0 {
			return parsed
		}
	}
	return defaultValue
}