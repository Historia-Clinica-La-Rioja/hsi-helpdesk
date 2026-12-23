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

type EmailVerificationRepository interface {
	EnsureIndexes(ctx context.Context)
	FindByUserID(userID primitive.ObjectID) (*models.EmailVerification, error)
	Upsert(v *models.EmailVerification) error
	IncrementAttempts(userID primitive.ObjectID) error
	DeleteByUserID(userID primitive.ObjectID) error
}

type emailVerificationRepository struct {
	col *mongo.Collection
}

func NewEmailVerificationRepository(db *mongo.Database) EmailVerificationRepository {
	return &emailVerificationRepository{
		col: db.Collection("Email_Verifications"),
	}
}

func (r *emailVerificationRepository) EnsureIndexes(ctx context.Context) {
	idxCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	indexes := []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "user_id", Value: 1}},
			Options: options.Index().SetUnique(true),
		},
		{
			Keys:    bson.D{{Key: "expires_at", Value: 1}},
			Options: options.Index().SetExpireAfterSeconds(0),
		},
	}

	if _, err := r.col.Indexes().CreateMany(idxCtx, indexes); err != nil {
		log.Printf("Error creando índices en Email_Verifications: %v", err)
	}
}

func (r *emailVerificationRepository) FindByUserID(userID primitive.ObjectID) (*models.EmailVerification, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var v models.EmailVerification
	if err := r.col.FindOne(ctx, bson.M{"user_id": userID}).Decode(&v); err != nil {
		return nil, err
	}
	return &v, nil
}

func (r *emailVerificationRepository) Upsert(v *models.EmailVerification) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	opts := options.Update().SetUpsert(true)
	_, err := r.col.UpdateOne(ctx, bson.M{"user_id": v.UserID}, bson.M{
		"$set": bson.M{
			"user_id":      v.UserID,
			"email":        v.Email,
			"code_hash":    v.CodeHash,
			"expires_at":   v.ExpiresAt.UTC(),
			"attempts":     v.Attempts,
			"max_attempts": v.MaxAttempts,
			"last_sent_at": v.LastSentAt.UTC(),
			"resend_count": v.ResendCount,
			"window_start": v.WindowStart.UTC(),
			"created_at":   v.CreatedAt.UTC(),
		},
	}, opts)
	return err
}

func (r *emailVerificationRepository) IncrementAttempts(userID primitive.ObjectID) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, err := r.col.UpdateOne(ctx, bson.M{"user_id": userID}, bson.M{
		"$inc": bson.M{"attempts": 1},
	})
	return err
}

func (r *emailVerificationRepository) DeleteByUserID(userID primitive.ObjectID) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, err := r.col.DeleteOne(ctx, bson.M{"user_id": userID})
	return err
}