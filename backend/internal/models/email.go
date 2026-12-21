package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	EmailEventTicketCreated  = "ticket_created"
	EmailEventAgentReply     = "agent_reply"
	EmailEventTicketResolved = "ticket_resolved"

	EmailStatusPending = "pending"
	EmailStatusSent    = "sent"
	EmailStatusFailed  = "failed"
)

type EmailNotification struct {
	ID             primitive.ObjectID  `bson:"_id,omitempty" json:"id"`
	IdempotencyKey string              `bson:"idempotency_key" json:"idempotency_key"`
	TicketID       primitive.ObjectID  `bson:"ticket_id" json:"ticket_id"`
	MessageID      *primitive.ObjectID `bson:"message_id,omitempty" json:"message_id,omitempty"`
	EventType      string              `bson:"event_type" json:"event_type"`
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