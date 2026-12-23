package repositories

import (
	"testing"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestCalculateAvgTicketsPerDay(t *testing.T) {
	now := time.Date(2026, 12, 21, 15, 0, 0, 0, time.UTC)

	if got := calculateAvgTicketsPerDay(0, nil, nil, nil, now); got != 0 {
		t.Fatalf("expected 0 for zero tickets, got %v", got)
	}

	// 7 días: 35 tickets => 5.0 / día
	weekStart := now.AddDate(0, 0, -7)
	if got := calculateAvgTicketsPerDay(35, &weekStart, &now, nil, now); got != 5.0 {
		t.Fatalf("expected 5.0 for 35 tickets over 7 days, got %v", got)
	}

	// Hoy (15 horas transcurridas => 1 día): 12 tickets => 12.0 / día
	dayStart := time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)
	if got := calculateAvgTicketsPerDay(12, &dayStart, &now, nil, now); got != 12.0 {
		t.Fatalf("expected 12.0 for 12 tickets today, got %v", got)
	}

	// Histórico desde 2026-12-12 hasta 2026-12-21 (10 días inclusivos): 25 tickets => 2.5 / día
	daily := []models.DailyCount{
		{Date: "2026-12-12", Count: 5},
		{Date: "2026-12-21", Count: 20},
	}
	if got := calculateAvgTicketsPerDay(25, nil, nil, daily, now); got != 2.5 {
		t.Fatalf("expected 2.5 for 25 tickets over 10 historical days, got %v", got)
	}
}

func TestResolveChainedAndMixedTicketTags(t *testing.T) {
	directID := mustOwnerObjID("6a4bb000a9ad10c7c59df8a6") // Odontología
	chainedID := mustOwnerObjID("6a4bb000a9ad10c7c59df8ff")

	catalog := resolveChainedTagMap(map[primitive.ObjectID]string{
		directID:  "Odontología",
		chainedID: directID.Hex(),
	})

	if catalog[chainedID] != "Odontología" {
		t.Fatalf("expected chainedID to resolve to Odontología, got %q", catalog[chainedID])
	}

	resolved := resolveTicketTagNames(
		[]primitive.ObjectID{chainedID},
		[]interface{}{chainedID, "Snomed CT", directID.Hex()},
		catalog,
	)
	if len(resolved) != 2 || resolved[0] != "Odontología" || resolved[1] != "Snomed CT" {
		t.Fatalf("unexpected resolved tags: %v", resolved)
	}
}
