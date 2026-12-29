package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type fakeShiftRepo struct {
	shifts   []models.DBShift
	agents   []models.User
	tags     []models.DBTag
	activity *repositories.ShiftActivityData
}

func (f *fakeShiftRepo) EnsureIndexes(ctx context.Context) {}

func (f *fakeShiftRepo) FindShifts(filter models.ShiftFilter) ([]models.DBShift, error) {
	var out []models.DBShift
	for _, sh := range f.shifts {
		if filter.StartDate != "" && sh.Date < filter.StartDate {
			continue
		}
		if filter.EndDate != "" && sh.Date > filter.EndDate {
			continue
		}
		if len(filter.AgentIDs) > 0 {
			matched := false
			for _, id := range filter.AgentIDs {
				if sh.AgentID == id {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
		}
		if filter.Specialty != "" && filter.Specialty != "Todos" && sh.Specialty != filter.Specialty {
			continue
		}
		out = append(out, sh)
	}
	return out, nil
}

func (f *fakeShiftRepo) FindShiftByID(id primitive.ObjectID) (*models.DBShift, error) {
	for i := range f.shifts {
		if f.shifts[i].ID == id {
			cp := f.shifts[i]
			return &cp, nil
		}
	}
	return nil, mongo.ErrNoDocuments
}

func (f *fakeShiftRepo) FindShiftsByRecurrenceGroup(groupID string, fromDate string) ([]models.DBShift, error) {
	var out []models.DBShift
	for _, sh := range f.shifts {
		if sh.RecurrenceGroupID != groupID {
			continue
		}
		if fromDate != "" && sh.Date < fromDate {
			continue
		}
		out = append(out, sh)
	}
	return out, nil
}

func (f *fakeShiftRepo) FindOverlappingShift(agentID primitive.ObjectID, date, startTime, endTime string, excludeID *primitive.ObjectID) (*models.DBShift, error) {
	for i := range f.shifts {
		sh := f.shifts[i]
		if excludeID != nil && sh.ID == *excludeID {
			continue
		}
		if sh.AgentID == agentID && sh.Date == date && sh.StartTime < endTime && sh.EndTime > startTime {
			cp := sh
			return &cp, nil
		}
	}
	return nil, nil
}

func (f *fakeShiftRepo) FindOverlappingShiftsForDates(agentID primitive.ObjectID, dates []string, startTime, endTime string, excludeIDs []primitive.ObjectID) ([]models.DBShift, error) {
	dateSet := make(map[string]struct{}, len(dates))
	for _, d := range dates {
		dateSet[d] = struct{}{}
	}
	exclSet := make(map[primitive.ObjectID]struct{}, len(excludeIDs))
	for _, id := range excludeIDs {
		exclSet[id] = struct{}{}
	}
	var out []models.DBShift
	for _, sh := range f.shifts {
		if _, excluded := exclSet[sh.ID]; excluded {
			continue
		}
		if _, inDates := dateSet[sh.Date]; !inDates {
			continue
		}
		if sh.AgentID == agentID && sh.StartTime < endTime && sh.EndTime > startTime {
			out = append(out, sh)
		}
	}
	return out, nil
}

func (f *fakeShiftRepo) CreateShift(shift *models.DBShift) (*models.DBShift, error) {
	if shift.ID.IsZero() {
		shift.ID = primitive.NewObjectID()
	}
	f.shifts = append(f.shifts, *shift)
	return shift, nil
}

func (f *fakeShiftRepo) CreateShifts(shifts []models.DBShift) ([]models.DBShift, error) {
	created := make([]models.DBShift, len(shifts))
	for i := range shifts {
		sh := shifts[i]
		if sh.ID.IsZero() {
			sh.ID = primitive.NewObjectID()
		}
		f.shifts = append(f.shifts, sh)
		created[i] = sh
	}
	return created, nil
}

func (f *fakeShiftRepo) applySetFields(target *models.DBShift, setFields bson.M) {
	if v, ok := setFields["agent_id"].(primitive.ObjectID); ok {
		target.AgentID = v
	}
	if v, ok := setFields["date"].(string); ok {
		target.Date = v
	}
	if v, ok := setFields["start_time"].(string); ok {
		target.StartTime = v
	}
	if v, ok := setFields["end_time"].(string); ok {
		target.EndTime = v
	}
	if v, ok := setFields["duration_hours"].(float64); ok {
		target.DurationHours = v
	}
	if v, ok := setFields["specialty"].(string); ok {
		target.Specialty = v
	}
	if v, ok := setFields["is_recurring"].(bool); ok {
		target.IsRecurring = v
	}
	if v, ok := setFields["recurrence_group_id"].(string); ok {
		target.RecurrenceGroupID = v
	}
	if v, exists := setFields["recurrence_rule"]; exists {
		if rule, ok := v.(*models.ShiftRecurrenceRule); ok {
			target.RecurrenceRule = rule
		} else if v == nil {
			target.RecurrenceRule = nil
		}
	}
	if v, ok := setFields["internal_notes"].(string); ok {
		target.InternalNotes = v
	}
}

func (f *fakeShiftRepo) UpdateShift(id primitive.ObjectID, setFields bson.M) (*models.DBShift, error) {
	for i := range f.shifts {
		if f.shifts[i].ID == id {
			f.applySetFields(&f.shifts[i], setFields)
			cp := f.shifts[i]
			return &cp, nil
		}
	}
	return nil, mongo.ErrNoDocuments
}

func (f *fakeShiftRepo) UpdateShiftsByIDs(ids []primitive.ObjectID, setFields bson.M) (int64, error) {
	idSet := make(map[primitive.ObjectID]struct{}, len(ids))
	for _, id := range ids {
		idSet[id] = struct{}{}
	}
	var count int64
	for i := range f.shifts {
		if _, ok := idSet[f.shifts[i].ID]; ok {
			f.applySetFields(&f.shifts[i], setFields)
			count++
		}
	}
	return count, nil
}

func (f *fakeShiftRepo) DeleteShift(id primitive.ObjectID) error {
	for i := range f.shifts {
		if f.shifts[i].ID == id {
			f.shifts = append(f.shifts[:i], f.shifts[i+1:]...)
			return nil
		}
	}
	return mongo.ErrNoDocuments
}

func (f *fakeShiftRepo) DeleteShiftsByIDs(ids []primitive.ObjectID) (int64, error) {
	idSet := make(map[primitive.ObjectID]struct{}, len(ids))
	for _, id := range ids {
		idSet[id] = struct{}{}
	}
	var remaining []models.DBShift
	var deleted int64
	for _, sh := range f.shifts {
		if _, ok := idSet[sh.ID]; ok {
			deleted++
			continue
		}
		remaining = append(remaining, sh)
	}
	f.shifts = remaining
	return deleted, nil
}

func (f *fakeShiftRepo) GetActiveAgents() ([]models.User, error) {
	return f.agents, nil
}

func (f *fakeShiftRepo) FindAgentByID(id primitive.ObjectID) (*models.User, error) {
	for i := range f.agents {
		if f.agents[i].ID == id {
			cp := f.agents[i]
			return &cp, nil
		}
	}
	return nil, mongo.ErrNoDocuments
}

func (f *fakeShiftRepo) GetTags() ([]models.DBTag, error) {
	return f.tags, nil
}

func (f *fakeShiftRepo) FetchActivityInWindow(agentIDs []primitive.ObjectID, fromUTC, toUTC time.Time) (*repositories.ShiftActivityData, error) {
	return f.activity, nil
}

func TestShiftOverlapValidationAndConsecutiveAllowed(t *testing.T) {
	agentID := primitive.NewObjectID()
	ownerID := primitive.NewObjectID()
	now := time.Now().UTC()

	repo := &fakeShiftRepo{
		agents: []models.User{
			{
				ID:             agentID,
				Username:       "carlos.perez",
				FirstName:      "Carlos",
				LastName:       "Pérez",
				Role:           models.RoleAgent,
				IsActive:       true,
				Specialization: "Sistemas",
				LastSeenAt:     &now,
			},
		},
	}

	svc := NewShiftService(repo, ShiftServiceConfig{
		HighLoadThreshold: 15,
		LowResolutionPct:  40,
		Timezone:          "America/Argentina/Buenos_Aires",
	})

	created, err := svc.CreateShift(ownerID, models.CreateShiftRequest{
		AgentID:   agentID.Hex(),
		Date:      "2026-12-18",
		StartTime: "08:00",
		EndTime:   "14:00",
		Specialty: "Sistemas",
	})
	if err != nil {
		t.Fatalf("expected shift creation to succeed, got %v", err)
	}
	if created.DurationHours != 6 {
		t.Fatalf("expected duration 6, got %v", created.DurationHours)
	}
	if created.CreatedCount != 1 {
		t.Fatalf("expected createdCount 1, got %d", created.CreatedCount)
	}

	// Overlapping shift must fail with ErrShiftOverlap
	_, err = svc.CreateShift(ownerID, models.CreateShiftRequest{
		AgentID:   agentID.Hex(),
		Date:      "2026-12-18",
		StartTime: "12:00",
		EndTime:   "18:00",
		Specialty: "Sistemas",
	})
	if !errors.Is(err, ErrShiftOverlap) {
		t.Fatalf("expected ErrShiftOverlap, got %v", err)
	}

	// Consecutive shift starting at exact endTime must succeed
	consecutive, err := svc.CreateShift(ownerID, models.CreateShiftRequest{
		AgentID:   agentID.Hex(),
		Date:      "2026-12-18",
		StartTime: "14:00",
		EndTime:   "20:00",
		Specialty: "Odontología",
	})
	if err != nil {
		t.Fatalf("expected consecutive shift to succeed, got %v", err)
	}
	if consecutive.DurationHours != 6 {
		t.Fatalf("expected duration 6, got %v", consecutive.DurationHours)
	}
}

func TestShiftMetricsAndAlertsVisibilityByRole(t *testing.T) {
	agentAID := primitive.NewObjectID()
	agentBID := primitive.NewObjectID()
	ownerID := primitive.NewObjectID()
	loc := time.FixedZone("ART", -3*3600)
	now := time.Now().UTC()

	// Shift 08:00 - 16:00 ART => 11:00 - 19:00 UTC
	shiftAID := primitive.NewObjectID()
	shiftBID := primitive.NewObjectID()
	shiftTime := time.Date(2026, 12, 18, 10, 0, 0, 0, loc).UTC()
	resSec := int64(600) // 10 min

	events := make([]models.TicketEvent, 0, 60)
	// Agent A: 16 taken, 5 resolved (31.25% < 40%) => HIGH_LOAD + LOW_RESOLUTION (2 alerts)
	for i := 0; i < 16; i++ {
		tid := primitive.NewObjectID()
		events = append(events, models.TicketEvent{
			TicketID:  tid,
			EventType: models.EventTicketAssigned,
			ActorID:   agentAID,
			CreatedAt: shiftTime.Add(time.Duration(i) * time.Minute),
		})
		if i < 5 {
			aid := agentAID
			events = append(events, models.TicketEvent{
				TicketID:          tid,
				EventType:         models.EventTicketResolved,
				ActorID:           agentAID,
				ResolvedByID:      &aid,
				ResolutionSeconds: &resSec,
				CreatedAt:         shiftTime.Add(time.Duration(i+20) * time.Minute),
			})
		}
		if i < 2 {
			aid := agentAID
			events = append(events, models.TicketEvent{
				TicketID:    tid,
				EventType:   models.EventTransferCompleted,
				ActorID:     agentAID,
				FromAgentID: &aid,
				CreatedAt:   shiftTime.Add(time.Duration(i+40) * time.Minute),
			})
		}
	}

	// Agent B: 10 taken, 2 resolved (20% < 40%) => LOW_RESOLUTION (1 alert)
	for i := 0; i < 10; i++ {
		tid := primitive.NewObjectID()
		events = append(events, models.TicketEvent{
			TicketID:  tid,
			EventType: models.EventTicketAssigned,
			ActorID:   agentBID,
			CreatedAt: shiftTime.Add(time.Duration(i) * time.Minute),
		})
		if i < 2 {
			bid := agentBID
			events = append(events, models.TicketEvent{
				TicketID:          tid,
				EventType:         models.EventTicketResolved,
				ActorID:           agentBID,
				ResolvedByID:      &bid,
				ResolutionSeconds: &resSec,
				CreatedAt:         shiftTime.Add(time.Duration(i+20) * time.Minute),
			})
		}
	}

	repo := &fakeShiftRepo{
		agents: []models.User{
			{
				ID:         agentAID,
				Username:   "claudia.ruiz",
				FirstName:  "Claudia",
				LastName:   "Ruiz",
				Role:       models.RoleAgent,
				IsActive:   true,
				LastSeenAt: &now,
			},
			{
				ID:         agentBID,
				Username:   "mario.gomez",
				FirstName:  "Mario",
				LastName:   "Gómez",
				Role:       models.RoleAgent,
				IsActive:   true,
				LastSeenAt: &now,
			},
		},
		shifts: []models.DBShift{
			{
				ID:            shiftAID,
				AgentID:       agentAID,
				Date:          "2026-12-18",
				StartTime:     "08:00",
				EndTime:       "16:00",
				DurationHours: 8,
				Specialty:     "Odontología",
			},
			{
				ID:            shiftBID,
				AgentID:       agentBID,
				Date:          "2026-12-18",
				StartTime:     "08:00",
				EndTime:       "16:00",
				DurationHours: 8,
				Specialty:     "Sistemas",
			},
		},
		activity: &repositories.ShiftActivityData{
			Events: events,
		},
	}

	svc := NewShiftService(repo, ShiftServiceConfig{
		HighLoadThreshold: 15,
		LowResolutionPct:  40,
		Timezone:          "America/Argentina/Buenos_Aires",
	})

	filter := models.ShiftFilter{
		StartDate: "2026-12-14",
		EndDate:   "2026-12-20",
	}

	// 1. Owner ve todas las alertas de todos los agentes
	ownerViewer := models.ShiftViewer{UserID: ownerID, Role: models.RoleOwner}
	ownerRes, err := svc.ListShifts(filter, ownerViewer)
	if err != nil {
		t.Fatalf("unexpected error for owner: %v", err)
	}
	if len(ownerRes.Shifts) != 2 {
		t.Fatalf("expected 2 shifts, got %d", len(ownerRes.Shifts))
	}
	if ownerRes.Shifts[0].Metrics.Taken != 16 || ownerRes.Shifts[0].Metrics.Resolved != 5 || ownerRes.Shifts[0].Metrics.Transferred != 2 || ownerRes.Shifts[0].Metrics.AvgResolutionMinutes != 10 {
		t.Fatalf("unexpected metrics for agent A: %+v", ownerRes.Shifts[0].Metrics)
	}
	if len(ownerRes.Shifts[0].Alerts) != 2 {
		t.Fatalf("expected owner to see 2 alerts for agent A, got %v", ownerRes.Shifts[0].Alerts)
	}
	if len(ownerRes.Shifts[1].Alerts) != 1 {
		t.Fatalf("expected owner to see 1 alert for agent B, got %v", ownerRes.Shifts[1].Alerts)
	}
	if ownerRes.KPIs.ActiveAlerts != 3 {
		t.Fatalf("expected owner ActiveAlerts=3, got %d", ownerRes.KPIs.ActiveAlerts)
	}

	// 2. Agent A solo ve sus propias alertas y NO las de Agent B
	agentAViewer := models.ShiftViewer{UserID: agentAID, Role: models.RoleAgent}
	agentARes, err := svc.ListShifts(filter, agentAViewer)
	if err != nil {
		t.Fatalf("unexpected error for agent A: %v", err)
	}
	if len(agentARes.Shifts[0].Alerts) != 2 {
		t.Fatalf("expected agent A to see own 2 alerts, got %v", agentARes.Shifts[0].Alerts)
	}
	if len(agentARes.Shifts[1].Alerts) != 0 {
		t.Fatalf("expected agent A NOT to see agent B alerts, got %v", agentARes.Shifts[1].Alerts)
	}
	if agentARes.KPIs.ActiveAlerts != 2 {
		t.Fatalf("expected agent A ActiveAlerts=2, got %d", agentARes.KPIs.ActiveAlerts)
	}

	// 3. GetShiftByID también oculta alertas ajenas a otro agente
	detailOther, err := svc.GetShiftByID(shiftBID, agentAViewer)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(detailOther.Alerts) != 0 {
		t.Fatalf("expected agent A GetShiftByID on agent B shift to hide alerts, got %v", detailOther.Alerts)
	}
	detailOwn, err := svc.GetShiftByID(shiftAID, agentAViewer)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(detailOwn.Alerts) != 2 {
		t.Fatalf("expected agent A GetShiftByID on own shift to return 2 alerts, got %v", detailOwn.Alerts)
	}
}

func TestRecurringShiftsGoogleCalendarBehavior(t *testing.T) {
	agentID := primitive.NewObjectID()
	ownerID := primitive.NewObjectID()
	now := time.Now().UTC()

	repo := &fakeShiftRepo{
		agents: []models.User{
			{
				ID:         agentID,
				Username:   "ana.silva",
				FirstName:  "Ana",
				LastName:   "Silva",
				Role:       models.RoleAgent,
				IsActive:   true,
				LastSeenAt: &now,
			},
		},
	}

	svc := NewShiftService(repo, ShiftServiceConfig{
		HighLoadThreshold: 15,
		LowResolutionPct:  40,
		Timezone:          "America/Argentina/Buenos_Aires",
	})

	// 1. Días hábiles (lun-vie) empezando viernes 2026-12-18 por 5 turnos
	// Esperado: vie 18, lun 21, mar 22, mié 23, jue 24
	created, err := svc.CreateShift(ownerID, models.CreateShiftRequest{
		AgentID:     agentID.Hex(),
		Date:        "2026-12-18",
		StartTime:   "08:00",
		EndTime:     "14:00",
		Specialty:   "Sistemas",
		IsRecurring: true,
		Recurrence: &models.ShiftRecurrenceRule{
			Frequency: models.RecurrenceFreqWeekdays,
			Interval:  1,
			EndType:   models.RecurrenceEndCount,
			Count:     5,
		},
	})
	if err != nil {
		t.Fatalf("expected weekdays recurrence to succeed, got %v", err)
	}
	if created.CreatedCount != 5 || !created.IsRecurring || created.RecurrenceGroupID == "" {
		t.Fatalf("unexpected recurring create result: count=%d isRecurring=%v group=%s", created.CreatedCount, created.IsRecurring, created.RecurrenceGroupID)
	}

	expectedWeekdayDates := []string{"2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"}
	if len(repo.shifts) != len(expectedWeekdayDates) {
		t.Fatalf("expected %d shifts stored, got %d", len(expectedWeekdayDates), len(repo.shifts))
	}
	for i, exp := range expectedWeekdayDates {
		if repo.shifts[i].Date != exp {
			t.Fatalf("shift[%d] date = %s, want %s", i, repo.shifts[i].Date, exp)
		}
	}

	// 2. Solapamiento atómico: intentar crear diaria 2026-12-19..2026-12-21 choca en 2026-12-21 y NO debe insertar ningún turno
	countBefore := len(repo.shifts)
	_, err = svc.CreateShift(ownerID, models.CreateShiftRequest{
		AgentID:     agentID.Hex(),
		Date:        "2026-12-19",
		StartTime:   "10:00",
		EndTime:     "15:00",
		Specialty:   "Sistemas",
		IsRecurring: true,
		Recurrence: &models.ShiftRecurrenceRule{
			Frequency: models.RecurrenceFreqDaily,
			Interval:  1,
			EndType:   models.RecurrenceEndUntil,
			UntilDate: "2026-12-21",
		},
	})
	if !errors.Is(err, ErrShiftOverlap) {
		t.Fatalf("expected ErrShiftOverlap on conflicting series, got %v", err)
	}
	if len(repo.shifts) != countBefore {
		t.Fatalf("expected atomic rejection with %d shifts unchanged, got %d", countBefore, len(repo.shifts))
	}

	// 3. Editar con scope "following" desde el 3er turno (2026-12-22) cambia 22, 23, 24 pero deja 18 y 21 intactos
	thirdID := repo.shifts[2].ID
	updated, err := svc.UpdateShift(thirdID, models.UpdateShiftRequest{
		StartTime: "09:00",
		EndTime:   "15:00",
		Specialty: "Odontología",
		Scope:     models.RecurrenceScopeFollowing,
	})
	if err != nil {
		t.Fatalf("expected following update to succeed, got %v", err)
	}
	if updated.UpdatedCount != 3 {
		t.Fatalf("expected updatedCount=3, got %d", updated.UpdatedCount)
	}
	if repo.shifts[1].StartTime != "08:00" || repo.shifts[2].StartTime != "09:00" || repo.shifts[4].Specialty != "Odontología" {
		t.Fatalf("following update did not target expected occurrences: %+v", repo.shifts)
	}

	// 4. Eliminar con scope "following" desde el 4to turno (2026-12-23) elimina 23 y 24 (2 turnos)
	fourthID := repo.shifts[3].ID
	deletedCount, err := svc.DeleteShift(fourthID, models.RecurrenceScopeFollowing)
	if err != nil {
		t.Fatalf("expected following delete to succeed, got %v", err)
	}
	if deletedCount != 2 || len(repo.shifts) != 3 {
		t.Fatalf("expected 2 deleted and 3 remaining, got deleted=%d remaining=%d", deletedCount, len(repo.shifts))
	}

	// 5. Eliminar con scope "all" elimina los 3 restantes de la serie
	deletedAll, err := svc.DeleteShift(repo.shifts[0].ID, models.RecurrenceScopeAll)
	if err != nil {
		t.Fatalf("expected all delete to succeed, got %v", err)
	}
	if deletedAll != 3 || len(repo.shifts) != 0 {
		t.Fatalf("expected 3 deleted and 0 remaining, got deleted=%d remaining=%d", deletedAll, len(repo.shifts))
	}

	// 6. Recurrencia semanal personalizada (cada 2 semanas, lun/mié/vie) y mensual (fin de mes 31 -> 28 -> 31)
	weeklyDates, _, err := normalizeAndGenerateRecurrence("2026-12-30", &models.ShiftRecurrenceRule{
		Frequency:  models.RecurrenceFreqWeekly,
		Interval:   2,
		DaysOfWeek: []int{1, 3, 5}, // Lun, Mié, Vie
		EndType:    models.RecurrenceEndCount,
		Count:      5,
	})
	if err != nil {
		t.Fatalf("unexpected weekly custom error: %v", err)
	}
	wantWeekly := []string{"2026-12-30", "2027-01-01", "2027-01-11", "2027-01-13", "2027-01-15"}
	for i, w := range wantWeekly {
		if weeklyDates[i] != w {
			t.Fatalf("weeklyDates[%d]=%s, want %s (all=%v)", i, weeklyDates[i], w, weeklyDates)
		}
	}

	monthlyDates, _, err := normalizeAndGenerateRecurrence("2026-01-31", &models.ShiftRecurrenceRule{
		Frequency: models.RecurrenceFreqMonthly,
		Interval:  1,
		EndType:   models.RecurrenceEndCount,
		Count:     3,
	})
	if err != nil {
		t.Fatalf("unexpected monthly error: %v", err)
	}
	wantMonthly := []string{"2026-01-31", "2026-02-28", "2026-03-31"}
	for i, m := range wantMonthly {
		if monthlyDates[i] != m {
			t.Fatalf("monthlyDates[%d]=%s, want %s", i, monthlyDates[i], m)
		}
	}
}
