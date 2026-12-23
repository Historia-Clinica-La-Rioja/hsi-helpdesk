package repositories

import (
	"context"
	"log"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type EventRepository interface {
	EnsureIndexes(ctx context.Context)
	InsertTicketEvent(event *models.TicketEvent) error
	InsertChatbotInteraction(interaction *models.ChatbotInteraction) error
	UpdateUserPresence(userID primitive.ObjectID, online bool) error
}

type eventRepository struct {
	eventsCol   *mongo.Collection
	chatbotCol  *mongo.Collection
	usersCol    *mongo.Collection
	ticketsCol  *mongo.Collection
	messagesCol *mongo.Collection
}

func NewEventRepository(db *mongo.Database) EventRepository {
	return &eventRepository{
		eventsCol:   db.Collection("TicketEvents"),
		chatbotCol:  db.Collection("ChatbotInteractions"),
		usersCol:    db.Collection("UsersHSI"),
		ticketsCol:  db.Collection("Tickets"),
		messagesCol: db.Collection("Messages"),
	}
}

func (r *eventRepository) EnsureIndexes(ctx context.Context) {
	idxCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	eventIndexes := []mongo.IndexModel{
		{Keys: bson.D{{Key: "ticket_id", Value: 1}, {Key: "created_at", Value: 1}}},
		{Keys: bson.D{{Key: "event_type", Value: 1}, {Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "from_agent_id", Value: 1}, {Key: "event_type", Value: 1}, {Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "to_agent_id", Value: 1}, {Key: "event_type", Value: 1}, {Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "resolved_by_id", Value: 1}, {Key: "event_type", Value: 1}, {Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "actor_id", Value: 1}, {Key: "created_at", Value: -1}}},
	}
	if _, err := r.eventsCol.Indexes().CreateMany(idxCtx, eventIndexes); err != nil {
		log.Printf("Error creando índices en TicketEvents: %v", err)
	}

	chatbotIndexes := []mongo.IndexModel{
		{Keys: bson.D{{Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "matched_faq_id", Value: 1}, {Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "normalized_question", Value: 1}, {Key: "created_at", Value: -1}}},
		{
			Keys:    bson.D{{Key: "client_event_id", Value: 1}},
			Options: options.Index().SetUnique(true).SetSparse(true),
		},
	}
	if _, err := r.chatbotCol.Indexes().CreateMany(idxCtx, chatbotIndexes); err != nil {
		log.Printf("Error creando índices en ChatbotInteractions: %v", err)
	}

	ticketIndexes := []mongo.IndexModel{
		{Keys: bson.D{{Key: "state_id", Value: 1}, {Key: "created_at", Value: -1}}},
		{Keys: bson.D{{Key: "assigned_to", Value: 1}, {Key: "state_id", Value: 1}}},
		{Keys: bson.D{{Key: "resolved_by", Value: 1}, {Key: "resolved_at", Value: -1}}},
		{Keys: bson.D{{Key: "created_at", Value: -1}}},
	}
	if _, err := r.ticketsCol.Indexes().CreateMany(idxCtx, ticketIndexes); err != nil {
		log.Printf("Error creando índices en Tickets: %v", err)
	}

	msgIndexes := []mongo.IndexModel{
		{Keys: bson.D{{Key: "ticket_id", Value: 1}, {Key: "sent_at", Value: 1}}},
		{Keys: bson.D{{Key: "role", Value: 1}, {Key: "sent_at", Value: -1}}},
	}
	if _, err := r.messagesCol.Indexes().CreateMany(idxCtx, msgIndexes); err != nil {
		log.Printf("Error creando índices en Messages: %v", err)
	}

	userIndexes := []mongo.IndexModel{
		{Keys: bson.D{{Key: "role", Value: 1}, {Key: "deleted_at", Value: 1}}},
		{Keys: bson.D{{Key: "last_seen_at", Value: -1}}},
	}
	if _, err := r.usersCol.Indexes().CreateMany(idxCtx, userIndexes); err != nil {
		log.Printf("Error creando índices en UsersHSI: %v", err)
	}
}

func (r *eventRepository) InsertTicketEvent(event *models.TicketEvent) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if event.ID.IsZero() {
		event.ID = primitive.NewObjectID()
	}
	if event.CreatedAt.IsZero() {
		event.CreatedAt = time.Now().UTC()
	}
	_, err := r.eventsCol.InsertOne(ctx, event)
	return err
}

func (r *eventRepository) InsertChatbotInteraction(interaction *models.ChatbotInteraction) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if interaction.ID.IsZero() {
		interaction.ID = primitive.NewObjectID()
	}
	if interaction.CreatedAt.IsZero() {
		interaction.CreatedAt = time.Now().UTC()
	}

	_, err := r.chatbotCol.InsertOne(ctx, interaction)
	if mongo.IsDuplicateKeyError(err) {
		return nil
	}
	return err
}

func (r *eventRepository) UpdateUserPresence(userID primitive.ObjectID, online bool) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	now := time.Now().UTC()
	update := bson.M{
		"$set": bson.M{
			"last_seen_at":         now,
			"is_online_forced_off": !online,
		},
	}
	_, err := r.usersCol.UpdateOne(ctx, bson.M{"_id": userID}, update)
	return err
}