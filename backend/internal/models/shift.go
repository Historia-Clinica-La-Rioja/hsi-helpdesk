package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	ShiftAlertHighLoad      = "HIGH_LOAD"
	ShiftAlertLowResolution = "LOW_RESOLUTION"
)

type DBShift struct {
	ID            primitive.ObjectID `bson:"_id,omitempty"`
	AgentID       primitive.ObjectID `bson:"agent_id"`
	Date          string             `bson:"date"`           // YYYY-MM-DD
	StartTime     string             `bson:"start_time"`     // HH:mm
	EndTime       string             `bson:"end_time"`       // HH:mm
	DurationHours float64            `bson:"duration_hours"` // Ej: 6, 8, 6.5
	Specialty     string             `bson:"specialty"`
	IsRecurring   bool               `bson:"is_recurring"`
	InternalNotes string             `bson:"internal_notes,omitempty"`
	NotifyOnStart bool               `bson:"notify_on_start"`
	CreatedBy     primitive.ObjectID `bson:"created_by,omitempty"`
	CreatedAt     time.Time          `bson:"created_at"`
	UpdatedAt     time.Time          `bson:"updated_at"`
}

type ShiftMetrics struct {
	Taken                int        `json:"taken"`
	Resolved             int        `json:"resolved"`
	Transferred          int        `json:"transferred"`
	AvgResolutionMinutes int        `json:"avgResolutionMinutes"`
	LastActionAt         *time.Time `json:"lastActionAt"`
}

type ShiftResponse struct {
	ID             string       `json:"id"`
	AgentID        string       `json:"agentId"`
	AgentName      string       `json:"agentName"`
	AgentShortName string       `json:"agentShortName"`
	AgentColor     string       `json:"agentColor"`
	Date           string       `json:"date"`
	StartTime      string       `json:"startTime"`
	EndTime        string       `json:"endTime"`
	DurationHours  float64      `json:"durationHours"`
	Specialty      string       `json:"specialty"`
	IsRecurring    bool         `json:"isRecurring"`
	InternalNotes  string       `json:"internalNotes"`
	NotifyOnStart  bool         `json:"notifyOnStart"`
	Metrics        ShiftMetrics `json:"metrics"`
	Alerts         []string     `json:"alerts"`
}

type ShiftKPIs struct {
	ScheduledShifts int `json:"scheduledShifts"`
	ActiveAgentsNow int `json:"activeAgentsNow"`
	ResolvedTickets int `json:"resolvedTickets"`
	ActiveAlerts    int `json:"activeAlerts"`
}

type ShiftAgentOption struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	ShortName      string `json:"shortName"`
	Username       string `json:"username"`
	Color          string `json:"color"`
	Specialization string `json:"specialization"`
	IsOnline       bool   `json:"isOnline"`
	IsActive       bool   `json:"isActive"`
}

type ShiftListResponse struct {
	Shifts      []ShiftResponse    `json:"shifts"`
	KPIs        ShiftKPIs          `json:"kpis"`
	Agents      []ShiftAgentOption `json:"agents"`
	Specialties []string           `json:"specialties"`
}

type ShiftFilter struct {
	StartDate        string
	EndDate          string
	AgentIDs         []primitive.ObjectID
	NoAgentsSelected bool
	Specialty        string
}

type CreateShiftRequest struct {
	AgentID       string `json:"agentId" binding:"required"`
	Date          string `json:"date" binding:"required"`
	StartTime     string `json:"startTime" binding:"required"`
	EndTime       string `json:"endTime" binding:"required"`
	Specialty     string `json:"specialty" binding:"required"`
	IsRecurring   bool   `json:"isRecurring"`
	InternalNotes string `json:"internalNotes"`
	NotifyOnStart *bool  `json:"notifyOnStart"`
}

type UpdateShiftRequest struct {
	AgentID       string `json:"agentId"`
	Date          string `json:"date"`
	StartTime     string `json:"startTime"`
	EndTime       string `json:"endTime"`
	Specialty     string `json:"specialty"`
	IsRecurring   *bool  `json:"isRecurring"`
	InternalNotes *string `json:"internalNotes"`
	NotifyOnStart *bool  `json:"notifyOnStart"`
}
