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

type EmailRepository interface {
	EnsureIndexes(ctx context.Context)
	Enqueue(n *models.EmailNotification) (bool, error)
	FindPendingDue(limit int64) ([]models.EmailNotification, error)
	MarkSent(id primitive.ObjectID, sentAt time.Time) error
	MarkAttemptFailed(id primitive.ObjectID, attempts, maxAttempts int, nextRetryAt time.Time, errMsg string) error
	CancelPendingByTicketAndEvents(ticketID primitive.ObjectID, eventTypes []string) error
}

type emailRepository struct {
	col *mongo.Collection
}

func NewEmailRepository(db *mongo.Database) EmailRepository {
	return &emailRepository{
		col: db.Collection("Email_Notifications"),
	}
}

func (r *emailRepository) EnsureIndexes(ctx context.Context) {
	idxCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	indexes := []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "idempotency_key", Value: 1}},
			Options: options.Index().SetUnique(true),
		},
		{
			Keys: bson.D{{Key: "status", Value: 1}, {Key: "next_retry_at", Value: 1}},
		},
		{
			Keys: bson.D{{Key: "ticket_id", Value: 1}, {Key: "event_type", Value: 1}, {Key: "status", Value: 1}},
		},
		{
			Keys: bson.D{{Key: "ticket_id", Value: 1}, {Key: "created_at", Value: -1}},
		},
	}

	if _, err := r.col.Indexes().CreateMany(idxCtx, indexes); err != nil {
		log.Printf("Error creando índices en Email_Notifications: %v", err)
	}
}

func (r *emailRepository) Enqueue(n *models.EmailNotification) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if n.ID.IsZero() {
		n.ID = primitive.NewObjectID()
	}
	if n.CreatedAt.IsZero() {
		n.CreatedAt = time.Now().UTC()
	}
	if n.Status == "" {
		n.Status = models.EmailStatusPending
	}
	if n.MaxAttempts <= 0 {
		n.MaxAttempts = 5
	}
	if n.NextRetryAt.IsZero() {
		n.NextRetryAt = n.CreatedAt
	}

	_, err := r.col.InsertOne(ctx, n)
	if err != nil {
		if mongo.IsDuplicateKeyError(err) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

func (r *emailRepository) FindPendingDue(limit int64) ([]models.EmailNotification, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	filter := bson.M{
		"status":        models.EmailStatusPending,
		"next_retry_at": bson.M{"$lte": time.Now().UTC()},
	}
	opts := options.Find().
		SetSort(bson.D{{Key: "next_retry_at", Value: 1}}).
		SetLimit(limit)

	cur, err := r.col.Find(ctx, filter, opts)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var list []models.EmailNotification
	if err := cur.All(ctx, &list); err != nil {
		return nil, err
	}
	return list, nil
}

func (r *emailRepository) MarkSent(id primitive.ObjectID, sentAt time.Time) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, err := r.col.UpdateOne(ctx, bson.M{"_id": id}, bson.M{
		"$set": bson.M{
			"status":     models.EmailStatusSent,
			"sent_at":    sentAt.UTC(),
			"last_error": "",
		},
		"$inc": bson.M{"attempts": 1},
	})
	return err
}

func (r *emailRepository) MarkAttemptFailed(id primitive.ObjectID, attempts, maxAttempts int, nextRetryAt time.Time, errMsg string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	nextStatus := models.EmailStatusPending
	if attempts >= maxAttempts {
		nextStatus = models.EmailStatusFailed
	}

	_, err := r.col.UpdateOne(ctx, bson.M{
		"_id":    id,
		"status": models.EmailStatusPending,
	}, bson.M{
		"$set": bson.M{
			"status":        nextStatus,
			"attempts":      attempts,
			"next_retry_at": nextRetryAt.UTC(),
			"last_error":    errMsg,
		},
	})
	return err
}

func (r *emailRepository) CancelPendingByTicketAndEvents(ticketID primitive.ObjectID, eventTypes []string) error {
	if len(eventTypes) == 0 {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, err := r.col.UpdateMany(ctx, bson.M{
		"ticket_id":  ticketID,
		"event_type": bson.M{"$in": eventTypes},
		"status":     models.EmailStatusPending,
	}, bson.M{
		"$set": bson.M{
			"status":     models.EmailStatusCancelled,
			"last_error": "Cancelado automáticamente por cambio de estado o responsable",
		},
	})
	return err
}