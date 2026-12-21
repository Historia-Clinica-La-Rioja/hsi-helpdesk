package services

import (
	"strings"
	"testing"
	"time"
)

func TestValidateEmailFormat(t *testing.T) {
	valid := []string{
		"usuario@salud.larioja.gob.ar",
		"Nombre.Apellido+hsi@gmail.com",
		"  test@outlook.com  ",
	}
	for _, raw := range valid {
		got, err := ValidateEmailFormat(raw)
		if err != nil {
			t.Errorf("expected %q to be valid, got error: %v", raw, err)
		}
		if got != strings.ToLower(strings.TrimSpace(raw)) {
			t.Errorf("expected normalized email, got %q", got)
		}
	}

	invalid := []string{
		"",
		"sin-arroba.com",
		"usuario@dominio",
		"usuario@dominio.a",
		"usuario..doble@gmail.com",
		"con espacio@gmail.com",
		"Juan <juan@gmail.com>",
		"usuario@-invalido.com",
	}
	for _, raw := range invalid {
		if _, err := ValidateEmailFormat(raw); err == nil {
			t.Errorf("expected %q to be rejected", raw)
		}
	}
}

func TestFormatResolutionDuration(t *testing.T) {
	cases := []struct {
		dur  time.Duration
		want string
	}{
		{30 * time.Second, "Menos de 1 minuto"},
		{1 * time.Minute, "1 minuto"},
		{45 * time.Minute, "45 minutos"},
		{2*time.Hour + 15*time.Minute, "2 horas y 15 minutos"},
		{26*time.Hour + 5*time.Minute, "1 día, 2 horas y 5 minutos"},
	}

	for _, tc := range cases {
		if got := FormatResolutionDuration(tc.dur); got != tc.want {
			t.Errorf("FormatResolutionDuration(%v) = %q; want %q", tc.dur, got, tc.want)
		}
	}
}