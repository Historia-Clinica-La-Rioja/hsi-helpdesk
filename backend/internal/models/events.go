package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	EventTicketCreated      = "TICKET_CREATED"
	EventTicketAssigned     = "TICKET_ASSIGNED"
	EventTicketMessageUser  = "TICKET_MESSAGE_USER"
	EventTicketMessageAgent = "TICKET_MESSAGE_AGENT"
	EventTransferCompleted  = "TRANSFER_COMPLETED"
	EventTransferCancelled  = "TRANSFER_CANCELLED"
	EventTransferFailed     = "TRANSFER_FAILED"
	EventCloseRequested     = "CLOSE_REQUESTED"
	EventCloseRejected      = "CLOSE_REJECTED"
	EventTicketResolved     = "TICKET_RESOLVED"
	EventTicketReopened     = "TICKET_REOPENED"
	EventPriorityChanged    = "PRIORITY_CHANGED"
	EventTicketUpdated      = "TICKET_UPDATED"
)

const (
	ChatbotSourceFreeText      = "free_text"
	ChatbotSourceFaqOption     = "faq_option"
	ChatbotSourceEscalationCTA = "escalation_cta"
)

// guarda cada movimiento histórico en la colección TicketEvents sin sobrescribir nada.
type TicketEvent struct {
	ID                primitive.ObjectID     `bson:"_id,omitempty" json:"id"`
	TicketID          primitive.ObjectID     `bson:"ticket_id" json:"ticket_id"`
	EventType         string                 `bson:"event_type" json:"event_type"`
	ActorID           primitive.ObjectID     `bson:"actor_id" json:"actor_id"`
	ActorRole         string                 `bson:"actor_role" json:"actor_role"`
	FromAgentID       *primitive.ObjectID    `bson:"from_agent_id,omitempty" json:"from_agent_id,omitempty"`
	ToAgentID         *primitive.ObjectID    `bson:"to_agent_id,omitempty" json:"to_agent_id,omitempty"`
	ResolvedByID      *primitive.ObjectID    `bson:"resolved_by_id,omitempty" json:"resolved_by_id,omitempty"`
	FromState         string                 `bson:"from_state,omitempty" json:"from_state,omitempty"`
	ToState           string                 `bson:"to_state,omitempty" json:"to_state,omitempty"`
	Reason            string                 `bson:"reason,omitempty" json:"reason,omitempty"`
	ResolutionSeconds *int64                 `bson:"resolution_seconds,omitempty" json:"resolution_seconds,omitempty"`
	Metadata          map[string]interface{} `bson:"metadata,omitempty" json:"metadata,omitempty"`
	CreatedAt         time.Time              `bson:"created_at" json:"created_at"`
}

// registra cada consulta al chatbot estático.
type ChatbotInteraction struct {
	ID                 primitive.ObjectID  `bson:"_id,omitempty" json:"id"`
	UserID             *primitive.ObjectID `bson:"user_id,omitempty" json:"user_id,omitempty"`
	Source             string              `bson:"source" json:"source"`
	RawQuestion        string              `bson:"raw_question" json:"raw_question"`
	NormalizedQuestion string              `bson:"normalized_question" json:"normalized_question"`
	MatchedFaqID       *primitive.ObjectID `bson:"matched_faq_id,omitempty" json:"matched_faq_id,omitempty"`
	MatchedFaqQuestion string              `bson:"matched_faq_question,omitempty" json:"matched_faq_question,omitempty"`
	MatchedLabel       string              `bson:"matched_label,omitempty" json:"matched_label,omitempty"`
	Resolved           bool                `bson:"resolved" json:"resolved"`
	EscalatedToTicket  bool                `bson:"escalated_to_ticket" json:"escalated_to_ticket"`
	ClientEventID      string              `bson:"client_event_id,omitempty" json:"client_event_id,omitempty"`
	CreatedAt          time.Time           `bson:"created_at" json:"created_at"`
}