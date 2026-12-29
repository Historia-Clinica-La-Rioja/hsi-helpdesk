package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	EmailEventNewTicketAgent    = "new_ticket_agent"
	EmailEventTicketAssigned    = "ticket_assigned"
	EmailEventTicketTransferred = "ticket_transferred"
	EmailEventTicketResolved    = "ticket_resolved"
	EmailEventAgentPendingReply = "agent_pending_reply"
	EmailEventTicketReopened    = "ticket_reopened"

	EmailStatusPending   = "pending"
	EmailStatusSent      = "sent"
	EmailStatusFailed    = "failed"
	EmailStatusCancelled = "cancelled"

	EmailRecipientRoleUser  = "user"
	EmailRecipientRoleAgent = "agent"
)

type EmailNotification struct {
	ID             primitive.ObjectID  `bson:"_id,omitempty" json:"id"`
	IdempotencyKey string              `bson:"idempotency_key" json:"idempotency_key"`
	TicketID       primitive.ObjectID  `bson:"ticket_id" json:"ticket_id"`
	MessageID      *primitive.ObjectID `bson:"message_id,omitempty" json:"message_id,omitempty"`
	EventType      string              `bson:"event_type" json:"event_type"`
	RecipientRole  string              `bson:"recipient_role,omitempty" json:"recipient_role,omitempty"`
	TargetAgentID  *primitive.ObjectID `bson:"target_agent_id,omitempty" json:"target_agent_id,omitempty"`
	Recipient      string              `bson:"recipient" json:"recipient"`
	Subject        string              `bson:"subject" json:"subject"`
	HTMLBody       string              `bson:"html_body" json:"-"`
	TextBody       string              `bson:"text_body" json:"-"`
	Status         string              `bson:"status" json:"status"`
	Attempts       int                 `bson:"attempts" json:"attempts"`
	MaxAttempts    int                 `bson:"max_attempts" json:"max_attempts"`
	NextRetryAt    time.Time           `bson:"next_retry_at" json:"next_retry_at"`
	LastError      string              `bson:"last_error,omitempty" json:"last_error,omitempty"`
	CreatedAt      time.Time           `bson:"created_at" json:"created_at"`
	SentAt         *time.Time          `bson:"sent_at,omitempty" json:"sent_at,omitempty"`
}

type EmailVerification struct {
	ID          primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	UserID      primitive.ObjectID `bson:"user_id" json:"user_id"`
	Email       string             `bson:"email" json:"email"`
	CodeHash    string             `bson:"code_hash" json:"-"`
	ExpiresAt   time.Time          `bson:"expires_at" json:"expires_at"`
	Attempts    int                `bson:"attempts" json:"attempts"`
	MaxAttempts int                `bson:"max_attempts" json:"max_attempts"`
	LastSentAt  time.Time          `bson:"last_sent_at" json:"last_sent_at"`
	ResendCount int                `bson:"resend_count" json:"resend_count"`
	WindowStart time.Time          `bson:"window_start" json:"window_start"`
	CreatedAt   time.Time          `bson:"created_at" json:"created_at"`
}