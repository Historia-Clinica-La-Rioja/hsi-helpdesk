package repositories

import (
	"context"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

const userQueryTimeout = 10 * time.Second

var supportRoles = []string{"agent", "Agent", "AGENT", "owner", "Owner", "OWNER"}

type UserRepository interface {
	FindByUsernameAndDNI(username, dni string) (*models.User, error)
	FindByUsername(username string) (*models.User, error)
	FindByHSIID(id int) (*models.User, error)
	UpdatePassword(id primitive.ObjectID, newHash string) error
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

func activeNotDeletedFilter() bson.M {
	return bson.M{
		"$or": []bson.M{
			{"deleted_at": bson.M{"$exists": false}},
			{"deleted_at": nil},
		},
	}
}

func (r *userRepository) FindByUsernameAndDNI(username, dni string) (*models.User, error) {
	cleanUser := strings.TrimSpace(username)
	cleanDNI := strings.TrimSpace(dni)
	return r.findOne(bson.M{
		"$and": []bson.M{
			activeNotDeletedFilter(),
			{"username": bson.M{"$regex": "^" + regexp.QuoteMeta(cleanUser) + "$", "$options": "i"}},
			{"identification_number": cleanDNI},
		},
	})
}

func (r *userRepository) FindByUsername(username string) (*models.User, error) {
	cleanUser := strings.TrimSpace(username)
	return r.findOne(bson.M{
		"$and": []bson.M{
			activeNotDeletedFilter(),
			{"username": bson.M{"$regex": "^" + regexp.QuoteMeta(cleanUser) + "$", "$options": "i"}},
		},
	})
}

func (r *userRepository) FindByHSIID(id int) (*models.User, error) {
	return r.findOne(bson.M{
		"id": bson.M{"$in": []any{id, strconv.Itoa(id)}},
	})
}

func (r *userRepository) UpdatePassword(id primitive.ObjectID, newHash string) error {
	ctx, cancel := context.WithTimeout(context.Background(), userQueryTimeout)
	defer cancel()

	filter := bson.M{"_id": id}
	update := bson.M{
		"$set":   bson.M{"password": newHash},
		"$unset": bson.M{"Password": ""},
	}

	_, err := r.collection.UpdateOne(ctx, filter, update)
	return err
}

func (r *userRepository) GetAgents() ([]models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), userQueryTimeout)
	defer cancel()

	filter := bson.M{"role": bson.M{"$in": supportRoles}}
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
	ctx, cancel := context.WithTimeout(context.Background(), userQueryTimeout)
	defer cancel()

	if user.ID.IsZero() {
		user.ID = primitive.NewObjectID()
	}
	hsiID := int32(user.HSIID)
	if hsiID <= 0 {
		hsiID = nextUsersHSIID(ctx, r.collection)
		user.HSIID = int(hsiID)
	}
	now := time.Now().UTC()
	user.CreatedOn = &now
	user.UpdatedOn = &now
	user.CreatedAt = &now
	user.UpdatedAt = &now
	user.Deleted = false

	doc := buildUsersHSIInsertDoc(user, hsiID, now)
	if _, err := r.collection.InsertOne(ctx, doc); err != nil {
		return nil, err
	}
	return user, nil
}

func (r *userRepository) findOne(filter bson.M) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), userQueryTimeout)
	defer cancel()

	var user models.User
	if err := r.collection.FindOne(ctx, filter).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}