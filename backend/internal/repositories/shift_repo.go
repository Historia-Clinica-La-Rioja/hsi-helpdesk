package repositories

import (
	"context"
	"log"
	"sort"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type ShiftActivityData struct {
	Tickets  []models.DBTicket
	Events   []models.TicketEvent
	Messages []models.DBMessage
}

type ShiftRepository interface {
	EnsureIndexes(ctx context.Context)
	FindShifts(filter models.ShiftFilter) ([]models.DBShift, error)
	FindShiftByID(id primitive.ObjectID) (*models.DBShift, error)
	FindShiftsByRecurrenceGroup(groupID string, fromDate string) ([]models.DBShift, error)
	FindOverlappingShift(agentID primitive.ObjectID, date, startTime, endTime string, excludeID *primitive.ObjectID) (*models.DBShift, error)
	FindOverlappingShiftsForDates(agentID primitive.ObjectID, dates []string, startTime, endTime string, excludeIDs []primitive.ObjectID) ([]models.DBShift, error)
	CreateShift(shift *models.DBShift) (*models.DBShift, error)
	CreateShifts(shifts []models.DBShift) ([]models.DBShift, error)
	UpdateShift(id primitive.ObjectID, setFields bson.M) (*models.DBShift, error)
	UpdateShiftsByIDs(ids []primitive.ObjectID, setFields bson.M) (int64, error)
	DeleteShift(id primitive.ObjectID) error
	DeleteShiftsByIDs(ids []primitive.ObjectID) (int64, error)
	GetActiveAgents() ([]models.User, error)
	FindAgentByID(id primitive.ObjectID) (*models.User, error)
	GetTags() ([]models.DBTag, error)
	FetchActivityInWindow(agentIDs []primitive.ObjectID, fromUTC, toUTC time.Time) (*ShiftActivityData, error)
}

type shiftRepository struct {
	shiftsCol   *mongo.Collection
	usersCol    *mongo.Collection
	ticketsCol  *mongo.Collection
	eventsCol   *mongo.Collection
	messagesCol *mongo.Collection
	tagsCol     *mongo.Collection
}

func NewShiftRepository(db *mongo.Database) ShiftRepository {
	return &shiftRepository{
		shiftsCol:   db.Collection("Shifts"),
		usersCol:    db.Collection("UsersHSI"),
		ticketsCol:  db.Collection("Tickets"),
		eventsCol:   db.Collection("TicketEvents"),
		messagesCol: db.Collection("Messages"),
		tagsCol:     db.Collection("Tags"),
	}
}

func (r *shiftRepository) EnsureIndexes(ctx context.Context) {
	idxCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	indexes := []mongo.IndexModel{
		{Keys: bson.D{{Key: "date", Value: 1}, {Key: "start_time", Value: 1}}},
		{Keys: bson.D{{Key: "agent_id", Value: 1}, {Key: "date", Value: 1}, {Key: "start_time", Value: 1}}},
		{Keys: bson.D{{Key: "specialty", Value: 1}, {Key: "date", Value: 1}}},
		{Keys: bson.D{{Key: "recurrence_group_id", Value: 1}, {Key: "date", Value: 1}}},
	}
	if _, err := r.shiftsCol.Indexes().CreateMany(idxCtx, indexes); err != nil {
		log.Printf("Error creando índices en Shifts: %v", err)
	}
}

func (r *shiftRepository) FindShifts(filter models.ShiftFilter) ([]models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	query := bson.M{}
	if filter.StartDate != "" || filter.EndDate != "" {
		dateCond := bson.M{}
		if filter.StartDate != "" {
			dateCond["$gte"] = filter.StartDate
		}
		if filter.EndDate != "" {
			dateCond["$lte"] = filter.EndDate
		}
		query["date"] = dateCond
	}
	if len(filter.AgentIDs) > 0 {
		query["agent_id"] = bson.M{"$in": filter.AgentIDs}
	}
	if spec := strings.TrimSpace(filter.Specialty); spec != "" && !strings.EqualFold(spec, "todos") {
		query["specialty"] = bson.M{"$regex": "^" + escapeRegexLiteral(spec) + "$", "$options": "i"}
	}

	opts := options.Find().SetSort(bson.D{
		{Key: "date", Value: 1},
		{Key: "start_time", Value: 1},
	})

	cur, err := r.shiftsCol.Find(ctx, query, opts)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var shifts []models.DBShift
	if err := cur.All(ctx, &shifts); err != nil {
		return nil, err
	}
	return shifts, nil
}

func (r *shiftRepository) FindShiftByID(id primitive.ObjectID) (*models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	var shift models.DBShift
	if err := r.shiftsCol.FindOne(ctx, bson.M{"_id": id}).Decode(&shift); err != nil {
		return nil, err
	}
	return &shift, nil
}

func (r *shiftRepository) FindShiftsByRecurrenceGroup(groupID string, fromDate string) ([]models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if strings.TrimSpace(groupID) == "" {
		return []models.DBShift{}, nil
	}

	query := bson.M{"recurrence_group_id": groupID}
	if strings.TrimSpace(fromDate) != "" {
		query["date"] = bson.M{"$gte": fromDate}
	}

	opts := options.Find().SetSort(bson.D{
		{Key: "date", Value: 1},
		{Key: "start_time", Value: 1},
	})
	cur, err := r.shiftsCol.Find(ctx, query, opts)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var shifts []models.DBShift
	if err := cur.All(ctx, &shifts); err != nil {
		return nil, err
	}
	return shifts, nil
}

func (r *shiftRepository) FindOverlappingShift(agentID primitive.ObjectID, date, startTime, endTime string, excludeID *primitive.ObjectID) (*models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	// Dos rangos [startA, endA) y [startB, endB) se solapan si startA < endB && endA > startB
	query := bson.M{
		"agent_id":   agentID,
		"date":       date,
		"start_time": bson.M{"$lt": endTime},
		"end_time":   bson.M{"$gt": startTime},
	}
	if excludeID != nil && !excludeID.IsZero() {
		query["_id"] = bson.M{"$ne": *excludeID}
	}

	var existing models.DBShift
	err := r.shiftsCol.FindOne(ctx, query).Decode(&existing)
	if err == mongo.ErrNoDocuments {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &existing, nil
}

func (r *shiftRepository) FindOverlappingShiftsForDates(agentID primitive.ObjectID, dates []string, startTime, endTime string, excludeIDs []primitive.ObjectID) ([]models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if len(dates) == 0 {
		return []models.DBShift{}, nil
	}

	query := bson.M{
		"agent_id":   agentID,
		"date":       bson.M{"$in": dates},
		"start_time": bson.M{"$lt": endTime},
		"end_time":   bson.M{"$gt": startTime},
	}
	if len(excludeIDs) > 0 {
		query["_id"] = bson.M{"$nin": excludeIDs}
	}

	opts := options.Find().SetSort(bson.D{
		{Key: "date", Value: 1},
		{Key: "start_time", Value: 1},
	})
	cur, err := r.shiftsCol.Find(ctx, query, opts)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var conflicts []models.DBShift
	if err := cur.All(ctx, &conflicts); err != nil {
		return nil, err
	}
	return conflicts, nil
}

func (r *shiftRepository) CreateShift(shift *models.DBShift) (*models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	now := time.Now().UTC()
	if shift.ID.IsZero() {
		shift.ID = primitive.NewObjectID()
	}
	shift.CreatedAt = now
	shift.UpdatedAt = now

	if _, err := r.shiftsCol.InsertOne(ctx, shift); err != nil {
		return nil, err
	}
	return shift, nil
}

func (r *shiftRepository) CreateShifts(shifts []models.DBShift) ([]models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if len(shifts) == 0 {
		return []models.DBShift{}, nil
	}

	now := time.Now().UTC()
	docs := make([]interface{}, 0, len(shifts))
	created := make([]models.DBShift, len(shifts))
	for i := range shifts {
		sh := shifts[i]
		if sh.ID.IsZero() {
			sh.ID = primitive.NewObjectID()
		}
		sh.CreatedAt = now
		sh.UpdatedAt = now
		created[i] = sh
		docs = append(docs, sh)
	}

	if _, err := r.shiftsCol.InsertMany(ctx, docs); err != nil {
		return nil, err
	}
	return created, nil
}

func (r *shiftRepository) UpdateShift(id primitive.ObjectID, setFields bson.M) (*models.DBShift, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	setFields["updated_at"] = time.Now().UTC()
	opts := options.FindOneAndUpdate().SetReturnDocument(options.After)
	var updated models.DBShift
	err := r.shiftsCol.FindOneAndUpdate(ctx, bson.M{"_id": id}, bson.M{"$set": setFields}, opts).Decode(&updated)
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func (r *shiftRepository) UpdateShiftsByIDs(ids []primitive.ObjectID, setFields bson.M) (int64, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if len(ids) == 0 {
		return 0, nil
	}
	setFields["updated_at"] = time.Now().UTC()
	res, err := r.shiftsCol.UpdateMany(ctx, bson.M{"_id": bson.M{"$in": ids}}, bson.M{"$set": setFields})
	if err != nil {
		return 0, err
	}
	return res.ModifiedCount, nil
}

func (r *shiftRepository) DeleteShift(id primitive.ObjectID) error {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	res, err := r.shiftsCol.DeleteOne(ctx, bson.M{"_id": id})
	if err != nil {
		return err
	}
	if res.DeletedCount == 0 {
		return mongo.ErrNoDocuments
	}
	return nil
}

func (r *shiftRepository) DeleteShiftsByIDs(ids []primitive.ObjectID) (int64, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if len(ids) == 0 {
		return 0, nil
	}
	res, err := r.shiftsCol.DeleteMany(ctx, bson.M{"_id": bson.M{"$in": ids}})
	if err != nil {
		return 0, err
	}
	return res.DeletedCount, nil
}

func (r *shiftRepository) GetActiveAgents() ([]models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	filter := bson.M{
		"$and": []bson.M{
			activeUserFilter(),
			{"role": agentRoleMatch()},
		},
	}
	cur, err := r.usersCol.Find(ctx, filter)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var agents []models.User
	if err := cur.All(ctx, &agents); err != nil {
		return nil, err
	}

	sort.Slice(agents, func(i, j int) bool {
		return agents[i].ID.Hex() < agents[j].ID.Hex()
	})
	return agents, nil
}

func (r *shiftRepository) FindAgentByID(id primitive.ObjectID) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	filter := bson.M{
		"$and": []bson.M{
			{"_id": id},
			activeUserFilter(),
			{"role": agentRoleMatch()},
		},
	}
	var user models.User
	if err := r.usersCol.FindOne(ctx, filter).Decode(&user); err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *shiftRepository) GetTags() ([]models.DBTag, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	cur, err := r.tagsCol.Find(ctx, bson.M{})
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var tags []models.DBTag
	if err := cur.All(ctx, &tags); err != nil {
		return nil, err
	}
	return tags, nil
}

// FetchActivityInWindow consulta en lote Tickets, TicketEvents y Messages existentes
// para evitar consultas N+1 al calcular métricas en vivo de cada turno.
func (r *shiftRepository) FetchActivityInWindow(agentIDs []primitive.ObjectID, fromUTC, toUTC time.Time) (*ShiftActivityData, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	data := &ShiftActivityData{
		Tickets:  []models.DBTicket{},
		Events:   []models.TicketEvent{},
		Messages: []models.DBMessage{},
	}
	if len(agentIDs) == 0 || !toUTC.After(fromUTC) {
		return data, nil
	}

	agentHexIDs := make([]string, 0, len(agentIDs))
	for _, id := range agentIDs {
		agentHexIDs = append(agentHexIDs, id.Hex())
	}

	timeRange := bson.M{"$gte": fromUTC, "$lte": toUTC}

	// 1. Tickets asignados o resueltos por los agentes dentro del rango
	ticketFilter := bson.M{
		"$or": []bson.M{
			{"assigned_to": bson.M{"$in": agentIDs}, "created_at": timeRange},
			{"assigned_to": bson.M{"$in": agentIDs}, "updated_at": timeRange},
			{"resolved_by": bson.M{"$in": agentIDs}, "resolved_at": timeRange},
		},
	}
	if tCur, err := r.ticketsCol.Find(ctx, ticketFilter); err == nil {
		_ = tCur.All(ctx, &data.Tickets)
		tCur.Close(ctx)
	}

	// 2. Eventos históricos en TicketEvents dentro del rango
	evFilter := bson.M{
		"created_at": timeRange,
		"$or": []bson.M{
			{"actor_id": bson.M{"$in": agentIDs}},
			{"from_agent_id": bson.M{"$in": agentIDs}},
			{"to_agent_id": bson.M{"$in": agentIDs}},
			{"resolved_by_id": bson.M{"$in": agentIDs}},
		},
	}
	if eCur, err := r.eventsCol.Find(ctx, evFilter); err == nil {
		_ = eCur.All(ctx, &data.Events)
		eCur.Close(ctx)
	}

	// 3. Mensajes reales enviados por los agentes en Messages dentro del rango
	msgFilter := bson.M{
		"sender_id":         bson.M{"$in": agentHexIDs},
		"sent_at":           timeRange,
		"role":              bson.M{"$regex": "^(agent|admin|owner)$", "$options": "i"},
		"is_auto_generated": bson.M{"$ne": true},
	}
	if mCur, err := r.messagesCol.Find(ctx, msgFilter); err == nil {
		_ = mCur.All(ctx, &data.Messages)
		mCur.Close(ctx)
	}

	return data, nil
}

func IsUserOnline(u *models.User, now time.Time) bool {
	return isUserOnline(u, now)
}

func FormatAgentFullName(u *models.User, fallback string) string {
	return formatOwnerUserName(u, fallback)
}

func IsResolvedTicketState(stateID primitive.ObjectID) bool {
	return stateID == ownerStateResolvedID || stateID == ownerStateClosedID
}

func escapeRegexLiteral(s string) string {
	specials := `\.+*?()|[]{}^$`
	var b strings.Builder
	b.Grow(len(s) * 2)
	for _, r := range s {
		if strings.ContainsRune(specials, r) {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}
