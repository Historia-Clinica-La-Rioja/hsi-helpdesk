package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

type DBAttachment struct {
	ID          primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	FileName    string             `bson:"file_name" json:"file_name"`
	StoredName  string             `bson:"stored_name" json:"-"`
	ContentType string             `bson:"content_type" json:"content_type"`
	Size        int64              `bson:"size" json:"size"`
	UploadedBy  primitive.ObjectID `bson:"uploaded_by" json:"uploaded_by"`
	CreatedAt   time.Time          `bson:"created_at" json:"created_at"`
	PurgedAt    *time.Time         `bson:"purged_at,omitempty" json:"purged_at,omitempty"`
}

type APIAttachment struct {
	ID          string `json:"id"`
	URL         string `json:"url"`
	FileName    string `json:"file_name"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
}