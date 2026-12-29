package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	RoleUser  = "user"
	RoleAgent = "AGENT"
	RoleOwner = "OWNER"
)

type User struct {
	ID                   primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	Username             string             `bson:"username" json:"username"`
	Email                string             `bson:"email,omitempty" json:"email,omitempty"`
	EmailVerified        bool               `bson:"email_verified,omitempty" json:"email_verified"`
	EmailVerifiedAt      *time.Time         `bson:"email_verified_at,omitempty" json:"email_verified_at,omitempty"`
	EmailUpdatedAt       *time.Time         `bson:"email_updated_at,omitempty" json:"email_updated_at,omitempty"`
	EmailPromptDismissed bool               `bson:"email_prompt_dismissed,omitempty" json:"email_prompt_dismissed"`
	Password             *string            `bson:"password,omitempty" json:"-"`
	Role                 string             `bson:"role" json:"role"`
	IsActive             bool               `bson:"enable" json:"is_active"`
	DNI                  string             `bson:"identification_number,omitempty" json:"dni,omitempty"`
	FirstName            string             `bson:"first_name,omitempty" json:"first_name,omitempty"`
	MiddleNames          string             `bson:"middle_names,omitempty" json:"middle_names,omitempty"`
	LastName             string             `bson:"last_name,omitempty" json:"last_name,omitempty"`
	Specialization       string             `bson:"specialization,omitempty" json:"specialization,omitempty"`
	ActiveChats          int                `bson:"-" json:"active_chats"`
	HSIID                int                `bson:"id,omitempty" json:"hsi_id,omitempty"`
	Deleted              bool               `bson:"deleted,omitempty" json:"-"`
	CreatedOn            *time.Time         `bson:"created_on,omitempty" json:"-"`
	UpdatedOn            *time.Time         `bson:"updated_on,omitempty" json:"-"`
	CreatedAt            *time.Time         `bson:"created_at,omitempty" json:"created_at,omitempty"`
	UpdatedAt            *time.Time         `bson:"updated_at,omitempty" json:"updated_at,omitempty"`
	LastSeenAt           *time.Time         `bson:"last_seen_at,omitempty" json:"last_seen_at,omitempty"`
	IsOnlineForcedOff    bool               `bson:"is_online_forced_off,omitempty" json:"-"`
	DeletedAt            *time.Time         `bson:"deleted_at,omitempty" json:"deleted_at,omitempty"`
}

// ShouldPromptEmail indica si corresponde mostrar el pop-up de registro de correo en el ingreso actual.
func (u *User) ShouldPromptEmail() bool {
	if u == nil {
		return false
	}
	return !u.EmailVerified && !u.EmailPromptDismissed
}