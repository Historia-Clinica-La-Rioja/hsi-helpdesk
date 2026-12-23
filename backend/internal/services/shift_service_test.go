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

func (f *fakeShiftRepo) CreateShift(shift *models.DBShift) (*models.DBShift, error) {
	if shift.ID.IsZero() {
		shift.ID = primitive.NewObjectID()
	}
	f.shifts = append(f.shifts, *shift)
	return shift, nil
}

func (f *fakeShiftRepo) UpdateShift(id primitive.ObjectID, setFields bson.M) (*models.DBShift, error) {
	for i := range f.shifts {
		if f.shifts[i].ID == id {
			if v, ok := setFields["start_time"].(string); ok {
				f.shifts[i].StartTime = v
			}
			if v, ok := setFields["end_time"].(string); ok {
				f.shifts[i].EndTime = v
			}
			if v, ok := setFields["duration_hours"].(float64); ok {
				f.shifts[i].DurationHours = v
			}
			if v, ok := setFields["specialty"].(string); ok {
				f.shifts[i].Specialty = v
			}
			cp := f.shifts[i]
			return &cp, nil
		}
	}
	return nil, mongo.ErrNoDocuments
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
	if !created.NotifyOnStart {
		t.Fatalf("expected notifyOnStart default to true")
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

func TestShiftMetricsAndAlertsCalculation(t *testing.T) {
	agentID := primitive.NewObjectID()
	loc := time.FixedZone("ART", -3*3600)
	now := time.Now().UTC()

	// Shift 08:00 - 16:00 ART => 11:00 - 19:00 UTC
	shiftID := primitive.NewObjectID()
	shiftTime := time.Date(2026, 12, 18, 10, 0, 0, 0, loc).UTC()
	resSec := int64(600) // 10 min

	// 16 tickets taken, 5 resolved (31.25% < 40% => both HIGH_LOAD and LOW_RESOLUTION)
	events := make([]models.TicketEvent, 0, 25)
	for i := 0; i < 16; i++ {
		tid := primitive.NewObjectID()
		events = append(events, models.TicketEvent{
			TicketID:  tid,
			EventType: models.EventTicketAssigned,
			ActorID:   agentID,
			CreatedAt: shiftTime.Add(time.Duration(i) * time.Minute),
		})
		if i < 5 {
			aid := agentID
			events = append(events, models.TicketEvent{
				TicketID:          tid,
				EventType:         models.EventTicketResolved,
				ActorID:           agentID,
				ResolvedByID:      &aid,
				ResolutionSeconds: &resSec,
				CreatedAt:         shiftTime.Add(time.Duration(i+20) * time.Minute),
			})
		}
		if i < 2 {
			aid := agentID
			events = append(events, models.TicketEvent{
				TicketID:    tid,
				EventType:   models.EventTransferCompleted,
				ActorID:     agentID,
				FromAgentID: &aid,
				CreatedAt:   shiftTime.Add(time.Duration(i+40) * time.Minute),
			})
		}
	}

	repo := &fakeShiftRepo{
		agents: []models.User{
			{
				ID:         agentID,
				Username:   "claudia.ruiz",
				FirstName:  "Claudia",
				LastName:   "Ruiz",
				Role:       models.RoleAgent,
				IsActive:   true,
				LastSeenAt: &now,
			},
		},
		shifts: []models.DBShift{
			{
				ID:            shiftID,
				AgentID:       agentID,
				Date:          "2026-12-18",
				StartTime:     "08:00",
				EndTime:       "16:00",
				DurationHours: 8,
				Specialty:     "Odontología",
				NotifyOnStart: true,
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

	res, err := svc.ListShifts(models.ShiftFilter{
		StartDate: "2026-12-14",
		EndDate:   "2026-12-20",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(res.Shifts) != 1 {
		t.Fatalf("expected 1 shift, got %d", len(res.Shifts))
	}

	sh := res.Shifts[0]
	if sh.Metrics.Taken != 16 || sh.Metrics.Resolved != 5 || sh.Metrics.Transferred != 2 || sh.Metrics.AvgResolutionMinutes != 10 {
		t.Fatalf("unexpected metrics: %+v", sh.Metrics)
	}
	if len(sh.Alerts) != 2 {
		t.Fatalf("expected 2 alerts (HIGH_LOAD & LOW_RESOLUTION), got %v", sh.Alerts)
	}
	if res.KPIs.ScheduledShifts != 1 || res.KPIs.ActiveAgentsNow != 1 || res.KPIs.ResolvedTickets != 5 || res.KPIs.ActiveAlerts != 2 {
		t.Fatalf("unexpected KPIs: %+v", res.KPIs)
	}
}
