package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

type DBTicket struct {
	ID                    primitive.ObjectID   `bson:"_id,omitempty" json:"id"`
	Title                 string               `bson:"title" json:"title"`
	Body                  string               `bson:"body" json:"body"`
	CreatedBy             primitive.ObjectID   `bson:"created_by" json:"created_by"`
	AssignedTo            *primitive.ObjectID  `bson:"assigned_to" json:"assigned_to,omitempty"`
	Institution           primitive.ObjectID   `bson:"institution" json:"institution"`
	Attachments           []string             `bson:"attachments" json:"attachments"`
	Tags                  []primitive.ObjectID `bson:"tags" json:"tags"`
	CreatedAt             time.Time            `bson:"created_at" json:"created_at"`
	UpdatedAt             time.Time            `bson:"updated_at" json:"updated_at"`
	PriorityID            primitive.ObjectID   `bson:"priority_id" json:"priority_id"`
	StateID               primitive.ObjectID   `bson:"state_id" json:"state_id"`
	EditCount             int                  `bson:"edit_count" json:"edit_count"`
	ClosedAt              *time.Time           `bson:"closed_at,omitempty" json:"closed_at,omitempty"`
	ResolvedAt            *time.Time           `bson:"resolved_at,omitempty" json:"resolved_at,omitempty"`
	ReopenedAt            *time.Time           `bson:"reopened_at,omitempty" json:"reopened_at,omitempty"`
	TransferReason        string               `bson:"transfer_reason,omitempty" json:"transfer_reason,omitempty"`
	CloseRequested        bool                 `bson:"close_requested" json:"close_requested"`
	CloseRequestedBy      *primitive.ObjectID  `bson:"close_requested_by,omitempty" json:"close_requested_by,omitempty"`
	CloseRejectedAt       *time.Time           `bson:"close_rejected_at,omitempty" json:"close_rejected_at,omitempty"`
	ResolvedBy            *primitive.ObjectID  `bson:"resolved_by,omitempty" json:"resolved_by,omitempty"`
	ContactEmail          string               `bson:"contact_email,omitempty" json:"contact_email,omitempty"`
	FirstAssignedAt       *time.Time           `bson:"first_assigned_at,omitempty" json:"first_assigned_at,omitempty"`
	PendingAgentReply     bool                 `bson:"pending_agent_reply,omitempty" json:"pending_agent_reply,omitempty"`
	LastUserMessageID     *primitive.ObjectID  `bson:"last_user_message_id,omitempty" json:"last_user_message_id,omitempty"`
	LastNotifiedMessageID *primitive.ObjectID  `bson:"last_notified_message_id,omitempty" json:"last_notified_message_id,omitempty"`
}

type DBMessage struct {
	ID          primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	TicketID    primitive.ObjectID `bson:"ticket_id" json:"ticket_id"`
	SenderID    string             `bson:"sender_id" json:"sender_id"`
	Role        string             `bson:"role" json:"role"`
	Text        string             `bson:"text" json:"text"`
	Attachments []string           `bson:"attachments" json:"attachments"`
	SentAt      time.Time          `bson:"sent_at" json:"sent_at"`
	IsInternal  bool               `bson:"is_internal,omitempty" json:"is_internal,omitempty"`
}

type AuditLog struct {
	ID          primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	TicketID    primitive.ObjectID `bson:"ticket_id" json:"ticket_id"`
	UserID      primitive.ObjectID `bson:"user_id" json:"user_id"`
	Type        string             `bson:"type" json:"type"`
	Description string             `bson:"description" json:"description"`
	InsertedAt  time.Time          `bson:"inserted_at" json:"inserted_at"`
}

type DBTag struct {
	ID   primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	Name string             `bson:"name" json:"name"`
}

type DBInstitution struct {
	ID    primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	IntID int                `bson:"id" json:"hsi_id,omitempty"`
	Name  string             `bson:"name" json:"name"`
	Email string             `bson:"email" json:"email"`
}

type APITicket struct {
	ID               string       `json:"id"`
	Title            string       `json:"title"`
	Description      string       `json:"description"`
	UserID           string       `json:"user_id"`
	Institution      string       `json:"institution"`
	Priority         string       `json:"priority"`
	Status           string       `json:"status"`
	Tags             []string     `json:"tags"`
	Attachments      []string     `json:"attachments"`
	CreatedAt        time.Time    `json:"created_at"`
	UpdatedAt        time.Time    `json:"updated_at"`
	Messages         []APIMessage `json:"messages,omitempty"`
	EditCount        int          `json:"editCount"`
	AssignedTo       string       `json:"assigned_to,omitempty"`
	AgentName        string       `json:"agent_name,omitempty"`
	ClosedAt         *time.Time   `json:"closed_at,omitempty"`
	ResolvedAt       *time.Time   `json:"resolved_at,omitempty"`
	ReopenedAt       *time.Time   `json:"reopened_at,omitempty"`
	TransferReason   string       `json:"transfer_reason,omitempty"`
	CloseRequested   bool         `json:"close_requested"`
	CloseRequestedBy string       `json:"close_requested_by,omitempty"`
	CloseRejectedAt  *time.Time   `json:"close_rejected_at,omitempty"`
	ResolvedBy       string       `json:"resolved_by,omitempty"`
	CreatorName      string       `json:"creator_name,omitempty"`
	CreatorEmail     string       `json:"creator_email,omitempty"`
	ContactEmail     string       `json:"contact_email,omitempty"`
}

type APIMessage struct {
	ID          string    `json:"id"`
	SenderID    string    `json:"sender_id"`
	Role        string    `json:"role"`
	Content     string    `json:"content"`
	Attachments []string  `json:"attachments,omitempty"`
	CreatedAt   time.Time `json:"created_at"`
}

type APIAgent struct {
	ID             string `json:"id"`
	Username       string `json:"username"`
	Role           string `json:"role"`
	IsActive       bool   `json:"is_active"`
	FirstName      string `json:"first_name"`
	LastName       string `json:"last_name"`
	Specialization string `json:"specialization"`
	ActiveChats    int    `json:"active_chats"`
}