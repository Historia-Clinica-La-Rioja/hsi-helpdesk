package config

import (
	"os"
	"strconv"

	"github.com/joho/godotenv"
)

type Config struct {
	MongoURI               string
	MongoDB                string
	ServerPort             string
	HsiApiUrl              string
	ShiftHighLoadThreshold int
	ShiftLowResolutionPct  float64
	ShiftTimezone          string
}

func LoadConfig() *Config {

	_ = godotenv.Load()

	cfg := &Config{
		MongoURI:               getEnv("MONGO_URI", "mongodb://localhost:27017"),
		MongoDB:                getEnv("MONGO_DB", "hsi_tickets"),
		ServerPort:             getEnv("SERVER_PORT", "8080"),
		HsiApiUrl:              getEnv("HSI_API_URL", "http://host.docker.internal:8080/api/account/info"),
		ShiftHighLoadThreshold: getEnvInt("SHIFT_HIGH_LOAD_THRESHOLD", 15),
		ShiftLowResolutionPct:  getEnvFloat("SHIFT_LOW_RESOLUTION_PCT", 40),
		ShiftTimezone:          getEnv("SHIFT_TIMEZONE", "America/Argentina/Buenos_Aires"),
	}

	return cfg
}

func getEnv(key, defaultValue string) string {
	if value, exists := os.LookupEnv(key); exists {
		return value
	}
	return defaultValue
}

func getEnvInt(key string, defaultValue int) int {
	if value, exists := os.LookupEnv(key); exists {
		if parsed, err := strconv.Atoi(value); err == nil && parsed > 0 {
			return parsed
		}
	}
	return defaultValue
}

func getEnvFloat(key string, defaultValue float64) float64 {
	if value, exists := os.LookupEnv(key); exists {
		if parsed, err := strconv.ParseFloat(value, 64); err == nil && parsed > 0 {
			return parsed
		}
	}
	return defaultValue
}