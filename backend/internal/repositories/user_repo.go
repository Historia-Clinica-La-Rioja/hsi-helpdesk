package repositories

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

var ErrDuplicateEmail = errors.New("este correo electrónico ya está asociado a otra cuenta")

type UserRepository interface {
	EnsureIndexes(ctx context.Context)
	FindByID(id primitive.ObjectID) (*models.User, error)
	FindByUsernameAndDNI(username, dni string) (*models.User, error)
	FindByUsername(username string) (*models.User, error)
	FindByHSIID(id int) (*models.User, error)
	FindByEmailExcludingUser(email string, excludeUserID primitive.ObjectID) (*models.User, error)
	UpdatePassword(id primitive.ObjectID, newHash string) error
	SetVerifiedEmail(userID primitive.ObjectID, email string, verifiedAt time.Time) (*models.User, error)
	DismissEmailPrompt(userID primitive.ObjectID) error
	GetAgents() ([]models.User, error)
	Create(user *models.User) (*models.User, error)
}

type userRepository struct {
	collection *mongo.Collection
}

func NewUserRepository(db *mongo.Database) UserRepository {
	return &userRepository{
		collection: db.Collection("UsersHSI"),
	}
}

func (r *userRepository) EnsureIndexes(ctx context.Context) {
	idxCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	indexModel := mongo.IndexModel{
		Keys: bson.D{{Key: "email", Value: 1}},
		Options: options.Index().
			SetName("uniq_users_email_non_empty").
			SetUnique(true).
			SetPartialFilterExpression(bson.M{
				"email": bson.M{"$gt": ""},
			}),
	}

	if _, err := r.collection.Indexes().CreateOne(idxCtx, indexModel); err != nil {
		log.Printf("Error creando índice único parcial de email en UsersHSI: %v", err)
	}
}

func (r *userRepository) FindByID(id primitive.ObjectID) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var user models.User
	if err := r.collection.FindOne(ctx, bson.M{"_id": id}).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByUsernameAndDNI(username, dni string) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var user models.User
	filter := bson.M{"username": username, "identification_number": dni}
	if err := r.collection.FindOne(ctx, filter).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByUsername(username string) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var user models.User
	filter := bson.M{"username": username}
	if err := r.collection.FindOne(ctx, filter).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByHSIID(id int) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var user models.User
	filter := bson.M{
		"$or": []bson.M{
			{"id": id},
			{"id": int32(id)},
			{"id": int64(id)},
			{"id": float64(id)},
			{"id": fmt.Sprintf("%d", id)},
		},
	}

	if err := r.collection.FindOne(ctx, filter).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByEmailExcludingUser(email string, excludeUserID primitive.ObjectID) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	normalized := strings.ToLower(strings.TrimSpace(email))
	filter := bson.M{
		"email":   normalized,
		"_id":     bson.M{"$ne": excludeUserID},
		"deleted": bson.M{"$ne": true},
	}

	var user models.User
	if err := r.collection.FindOne(ctx, filter).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) UpdatePassword(id primitive.ObjectID, newHash string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	filter := bson.M{"_id": id}
	update := bson.M{
		"$set":   bson.M{"password": newHash},
		"$unset": bson.M{"Password": ""},
	}

	_, err := r.collection.UpdateOne(ctx, filter, update)
	return err
}

func (r *userRepository) SetVerifiedEmail(userID primitive.ObjectID, email string, verifiedAt time.Time) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	normalized := strings.ToLower(strings.TrimSpace(email))
	ts := verifiedAt.UTC()

	opts := options.FindOneAndUpdate().SetReturnDocument(options.After)
	var updated models.User
	err := r.collection.FindOneAndUpdate(ctx, bson.M{"_id": userID}, bson.M{
		"$set": bson.M{
			"email":                  normalized,
			"email_verified":         true,
			"email_verified_at":      ts,
			"email_updated_at":       ts,
			"email_prompt_dismissed": true,
		},
	}, opts).Decode(&updated)
	if err != nil {
		if mongo.IsDuplicateKeyError(err) {
			return nil, ErrDuplicateEmail
		}
		return nil, err
	}
	return &updated, nil
}

func (r *userRepository) DismissEmailPrompt(userID primitive.ObjectID) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	_, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, bson.M{
		"$set": bson.M{
			"email_prompt_dismissed": true,
		},
	})
	return err
}

func (r *userRepository) GetAgents() ([]models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	filter := bson.M{"role": bson.M{"$in": []string{"agent", "Agent", "AGENT", "owner", "Owner", "OWNER"}}}
	cursor, err := r.collection.Find(ctx, filter)
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)

	var agents []models.User
	if err := cursor.All(ctx, &agents); err != nil {
		return nil, err
	}
	return agents, nil
}

func (r *userRepository) Create(user *models.User) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if user.ID.IsZero() {
		user.ID = primitive.NewObjectID()
	}

	_, err := r.collection.InsertOne(ctx, user)
	if err != nil {
		return nil, err
	}
	return user, nil
}