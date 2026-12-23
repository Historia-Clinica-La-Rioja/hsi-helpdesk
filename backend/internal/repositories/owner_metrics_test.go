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

func TestCapDailyStatusCounts_Max30Days(t *testing.T) {
	items := make([]models.DailyStatusCount, 45)
	for i := 0; i < 45; i++ {
		items[i] = models.DailyStatusCount{
			Date: time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, i).Format("2006-01-02"),
		}
	}

	capped := capDailyStatusCounts(items, maxChartDays)
	if len(capped) != 30 {
		t.Fatalf("expected 30 items, got %d", len(capped))
	}
	if capped[0].Date != items[15].Date || capped[29].Date != items[44].Date {
		t.Fatalf("expected last 30 days (%s..%s), got (%s..%s)", items[15].Date, items[44].Date, capped[0].Date, capped[29].Date)
	}
}

func TestBuildDailyMovementCounts_TracksEachActionOnItsOwnDay(t *testing.T) {
	loc := time.FixedZone("ART", -3*3600)
	day1 := time.Date(2026, 12, 21, 10, 0, 0, 0, loc).UTC()
	day2 := time.Date(2026, 12, 22, 14, 0, 0, 0, loc).UTC()
	day3 := time.Date(2026, 12, 23, 11, 0, 0, 0, loc).UTC()

	multiDayTicket := primitive.NewObjectID()
	sameDayTicket := primitive.NewObjectID()
	legacyTicket := primitive.NewObjectID()

	tickets := []models.DBTicket{
		{
			ID:         multiDayTicket,
			StateID:    ownerStateResolvedID,
			CreatedAt:  day1,
			UpdatedAt:  day3,
			ResolvedAt: &day3,
		},
		{
			ID:         sameDayTicket,
			StateID:    ownerStateResolvedID,
			CreatedAt:  day3,
			UpdatedAt:  day3.Add(30 * time.Minute),
			ResolvedAt: func() *time.Time { v := day3.Add(30 * time.Minute); return &v }(),
		},
		{
			ID:         legacyTicket,
			StateID:    ownerStateResolvedID,
			CreatedAt:  day1,
			UpdatedAt:  day3,
			ResolvedAt: &day3,
		},
	}

	events := []models.TicketEvent{
		// Ticket multi-día: día 1 creado y tomado -> último estado día 1 = en_progreso; día 2 transferido; día 3 resuelto
		{TicketID: multiDayTicket, EventType: models.EventTicketCreated, ToState: "abierto", CreatedAt: day1},
		{TicketID: multiDayTicket, EventType: models.EventTicketAssigned, FromState: "abierto", ToState: "en_progreso", CreatedAt: day1.Add(15 * time.Minute)},
		{TicketID: multiDayTicket, EventType: models.EventTransferCompleted, FromState: "en_progreso", ToState: "transferido", CreatedAt: day2},
		{TicketID: multiDayTicket, EventType: models.EventTicketResolved, FromState: "transferido", ToState: "resuelto", CreatedAt: day3},
		// Ticket mismo día: creado, tomado y resuelto el día 3 -> cuenta solo 1 vez el día 3 como resuelto
		{TicketID: sameDayTicket, EventType: models.EventTicketCreated, ToState: "abierto", CreatedAt: day3},
		{TicketID: sameDayTicket, EventType: models.EventTicketAssigned, FromState: "abierto", ToState: "en_progreso", CreatedAt: day3.Add(10 * time.Minute)},
		{TicketID: sameDayTicket, EventType: models.EventTicketResolved, FromState: "en_progreso", ToState: "resuelto", CreatedAt: day3.Add(30 * time.Minute)},
	}

	got := buildDailyMovementCounts(tickets, events, nil, nil, "", loc)
	if len(got) != 3 {
		t.Fatalf("expected 3 days of movements, got %d (%+v)", len(got), got)
	}

	// Día 1: multiDayTicket terminó en_progreso (1) + legacyTicket abierto (1)
	if got[0].Date != "2026-12-21" || got[0].EnProgreso != 1 || got[0].Abierto != 1 || got[0].Resuelto != 0 {
		t.Fatalf("unexpected day 1 counts: %+v", got[0])
	}
	// Día 2: multiDayTicket transferido (1)
	if got[1].Date != "2026-12-22" || got[1].Transferido != 1 || got[1].Abierto != 0 || got[1].Resuelto != 0 {
		t.Fatalf("unexpected day 2 counts: %+v", got[1])
	}
	// Día 3: los 3 tickets resueltos (multiDay + sameDay + legacy), sin duplicar abierto ni en_progreso del sameDayTicket
	if got[2].Date != "2026-12-23" || got[2].Resuelto != 3 || got[2].Abierto != 0 || got[2].EnProgreso != 0 {
		t.Fatalf("unexpected day 3 counts: %+v", got[2])
	}
}

func TestClassifyInstitutionType(t *testing.T) {
	cases := map[string]string{
		"Hospital Vera Barros":        "Hospital",
		"H. Vera Barros":              "Hospital",
		"CAPS Centro":                 "CAPS",
		"Centro de Atención Primaria": "CAPS",
		"Dirección Atención Primaria": "Otro",
		"":                            "Otro",
	}
	for name, want := range cases {
		if got := classifyInstitutionType(name); got != want {
			t.Fatalf("classifyInstitutionType(%q) = %q, want %q", name, got, want)
		}
	}
}

func TestCalculateUserResolutionPerspective(t *testing.T) {
	now := time.Now().UTC()
	t1 := primitive.NewObjectID() // resuelto en primera respuesta, sin respuesta de usuario (1 msg agente)
	t2 := primitive.NewObjectID() // resuelto tras 2 msgs agente + 1 msg usuario (3 msgs total)
	t3 := primitive.NewObjectID() // reabierto y resuelto después (2 msgs agente + 1 msg usuario)
	t4 := primitive.NewObjectID() // abierto

	tickets := []models.DBTicket{
		{ID: t1, StateID: ownerStateResolvedID},
		{ID: t2, StateID: ownerStateResolvedID},
		{ID: t3, StateID: ownerStateResolvedID, ReopenedAt: &now},
		{ID: t4, StateID: ownerStateOpenID},
	}

	msgs := []models.DBMessage{
		{TicketID: t1, Role: "agent"},
		{TicketID: t2, Role: "agent"},
		{TicketID: t2, Role: "user"},
		{TicketID: t2, Role: "agent"},
		{TicketID: t3, Role: "agent"},
		{TicketID: t3, Role: "user"},
		{TicketID: t3, Role: "agent"},
		{TicketID: t1, Role: "system"}, // debe ignorarse
	}

	res := calculateUserResolutionPerspective(tickets, msgs, map[primitive.ObjectID]struct{}{})
	if res.FirstResponseResolved != 1 || res.FirstResponseResolvedPct != 33 {
		t.Fatalf("unexpected first response stats: %+v", res)
	}
	if res.RequiredReopen != 1 || res.RequiredReopenPct != 25 {
		t.Fatalf("unexpected reopen stats: %+v", res)
	}
	if res.ClosedWithoutUserReply != 1 || res.ClosedWithoutUserReplyPct != 33 {
		t.Fatalf("unexpected closed without user reply stats: %+v", res)
	}
	// Total msgs en 3 tickets resueltos: 1 + 3 + 3 = 7 => 7/3 = 2.3
	if res.AvgMessagesToResolution != 2.3 {
		t.Fatalf("expected avg 2.3 messages, got %v", res.AvgMessagesToResolution)
	}
}
