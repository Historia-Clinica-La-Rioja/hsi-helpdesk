package repositories

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"golang.org/x/text/unicode/norm"
)

const (
	ownerQueryTimeout  = 15 * time.Second
	agentOnlineWindow  = 65 * time.Second
)

var (
	ownerStateOpenID        = mustOwnerObjID("6a20234c2660243a1e9df8a3")
	ownerStateInProgressID  = mustOwnerObjID("6a20234c2660243a1e9df8a4")
	ownerStateTransferredID = mustOwnerObjID("6a20234c2660243a1e9df8a5")
	ownerStateResolvedID    = mustOwnerObjID("6a20234c2660243a1e9df8a6")
	ownerStateClosedID      = mustOwnerObjID("6a20234c2660243a1e9df8a7")
	ownerStateReopenedID    = mustOwnerObjID("6a216e36c50ba547a89df8a3")

	ownerStateIDToName = map[primitive.ObjectID]string{
		ownerStateOpenID:        "abierto",
		ownerStateInProgressID:  "en_progreso",
		ownerStateTransferredID: "transferido",
		ownerStateResolvedID:    "resuelto",
		ownerStateClosedID:      "resuelto",
		ownerStateReopenedID:    "reabierto",
	}

	ownerPriorityIDToName = map[primitive.ObjectID]string{
		mustOwnerObjID("6a2023742660243a1e9df8a8"): "Baja",
		mustOwnerObjID("6a2023742660243a1e9df8a9"): "Media",
		mustOwnerObjID("6a2023742660243a1e9df8aa"): "Alta",
		mustOwnerObjID("6a2023742660243a1e9df8ab"): "Crítica",
	}

	ownerDefaultTagIDToName = map[primitive.ObjectID]string{
		mustOwnerObjID("6a4bb000a9ad10c7c59df8a3"): "Acceso",
		mustOwnerObjID("6a4bb000a9ad10c7c59df8a4"): "Autenticación",
		mustOwnerObjID("6a4bb000a9ad10c7c59df8a5"): "Historia clínica",
		mustOwnerObjID("6a4bb000a9ad10c7c59df8a6"): "Odontología",
		mustOwnerObjID("6a4bb000a9ad10c7c59df8a7"): "Snomed CT",
		mustOwnerObjID("6a4bb000a9ad10c7c59df8a8"): "Administración",
		mustOwnerObjID("6a4cfe0a923044c942ffc27b"): "Facturación",
		mustOwnerObjID("6a4bb000a9ad10c7c59df8aa"): "Turnos",
	}
)

func mustOwnerObjID(hex string) primitive.ObjectID {
	id, err := primitive.ObjectIDFromHex(hex)
	if err != nil {
		panic(err)
	}
	return id
}

type OwnerRepository interface {
	IsActiveOwner(userID primitive.ObjectID) (bool, error)
	GetDashboard(from, to *time.Time) (*models.OwnerDashboardResponse, error)
	ListTickets(filter models.OwnerTicketFilter) (*models.OwnerTicketListResponse, error)
	GetTicketDetail(ticketID primitive.ObjectID) (*models.OwnerTicketDetail, error)
	ListTransfers(page, limit int, from, to *time.Time, agentID, ticketID *primitive.ObjectID) (*models.OwnerTransferListResponse, error)
	GetTransferStats(from, to *time.Time) (*models.OwnerTransferStatsResponse, error)
	GetAgentsMonitoring(from, to *time.Time, institutionID *primitive.ObjectID) ([]models.OwnerAgentMonitor, error)
	GetAgentActivity(agentID primitive.ObjectID, from, to *time.Time, institutionID *primitive.ObjectID) (*models.OwnerAgentActivityResponse, error)
	ListUsers(page, limit int, role, search string) (*models.OwnerUserListResponse, error)
	FindUserByID(id primitive.ObjectID) (*models.User, error)
	FindActiveUserByUsername(username string) (*models.User, error)
	CountActiveOwners() (int64, error)
	CreateUser(user *models.User) (*models.User, error)
	UpdateUser(id primitive.ObjectID, setFields bson.M) (*models.User, error)
	SoftDeleteUser(id primitive.ObjectID) error
	GetTicketsFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error)
	GetChatbotFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error)
}

type ownerRepository struct {
	ticketsCol      *mongo.Collection
	messagesCol     *mongo.Collection
	eventsCol       *mongo.Collection
	chatbotCol      *mongo.Collection
	usersCol        *mongo.Collection
	institutionsCol *mongo.Collection
	tagsCol         *mongo.Collection
}

func NewOwnerRepository(db *mongo.Database) OwnerRepository {
	return &ownerRepository{
		ticketsCol:      db.Collection("Tickets"),
		messagesCol:     db.Collection("Messages"),
		eventsCol:       db.Collection("TicketEvents"),
		chatbotCol:      db.Collection("ChatbotInteractions"),
		usersCol:        db.Collection("UsersHSI"),
		institutionsCol: db.Collection("InstitutionHSI"),
		tagsCol:         db.Collection("Tags"),
	}
}

func activeUserFilter() bson.M {
	return bson.M{
		"$or": []bson.M{
			{"deleted_at": bson.M{"$exists": false}},
			{"deleted_at": nil},
		},
	}
}

func agentRoleMatch() bson.M {
	return bson.M{"$regex": "^(agent|admin)$", "$options": "i"}
}

func ownerRoleMatch() bson.M {
	return bson.M{"$regex": "^owner$", "$options": "i"}
}

func userRoleMatch() bson.M {
	return bson.M{"$regex": "^user$", "$options": "i"}
}

func isUserOnline(u *models.User, now time.Time) bool {
	if u == nil || u.IsOnlineForcedOff || u.LastSeenAt == nil || u.DeletedAt != nil || !u.IsActive {
		return false
	}
	return now.Sub(*u.LastSeenAt) <= agentOnlineWindow
}

func formatOwnerUserName(u *models.User, fallback string) string {
	if u == nil {
		return fallback
	}
	full := strings.TrimSpace(fmt.Sprintf("%s %s", u.FirstName, u.LastName))
	if full != "" {
		return full
	}
	if u.Username != "" {
		return u.Username
	}
	return fallback
}

func buildDateRangeMatch(field string, from, to *time.Time) bson.M {
	if from == nil && to == nil {
		return nil
	}
	cond := bson.M{}
	if from != nil {
		cond["$gte"] = *from
	}
	if to != nil {
		cond["$lte"] = *to
	}
	return bson.M{field: cond}
}

func mergeDateFilter(base bson.M, field string, from, to *time.Time) bson.M {
	if from == nil && to == nil {
		return base
	}
	cond := bson.M{}
	if from != nil {
		cond["$gte"] = *from
	}
	if to != nil {
		cond["$lte"] = *to
	}
	base[field] = cond
	return base
}

func (r *ownerRepository) IsActiveOwner(userID primitive.ObjectID) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	filter := bson.M{
		"_id":    userID,
		"role":   ownerRoleMatch(),
		"enable": bson.M{"$ne": false},
		"$or": []bson.M{
			{"deleted_at": bson.M{"$exists": false}},
			{"deleted_at": nil},
		},
	}
	count, err := r.usersCol.CountDocuments(ctx, filter)
	return count > 0, err
}

func (r *ownerRepository) getAnsweredTicketIDSet(ctx context.Context) (map[primitive.ObjectID]struct{}, error) {
	filter := bson.M{
		"role":              bson.M{"$regex": "^(agent|admin|owner)$", "$options": "i"},
		"is_auto_generated": bson.M{"$ne": true},
	}
	rawIDs, err := r.messagesCol.Distinct(ctx, "ticket_id", filter)
	if err != nil {
		return nil, err
	}
	set := make(map[primitive.ObjectID]struct{}, len(rawIDs))
	for _, v := range rawIDs {
		if id, ok := v.(primitive.ObjectID); ok {
			set[id] = struct{}{}
		}
	}
	return set, nil
}

func (r *ownerRepository) GetDashboard(from, to *time.Time) (*models.OwnerDashboardResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	ticketMatch := mergeDateFilter(bson.M{}, "created_at", from, to)

	totalTickets, err := r.ticketsCol.CountDocuments(ctx, ticketMatch)
	if err != nil {
		return nil, err
	}

	// Agrupación de tickets por estado
	statusPipe := mongo.Pipeline{
		{{Key: "$match", Value: ticketMatch}},
		{{Key: "$group", Value: bson.M{"_id": "$state_id", "count": bson.M{"$sum": 1}}}},
	}
	statusCur, err := r.ticketsCol.Aggregate(ctx, statusPipe)
	if err != nil {
		return nil, err
	}
	defer statusCur.Close(ctx)

	var statusRows []struct {
		StateID primitive.ObjectID `bson:"_id"`
		Count   int64              `bson:"count"`
	}
	if err := statusCur.All(ctx, &statusRows); err != nil {
		return nil, err
	}

	statusMap := map[string]int64{
		"abierto":     0,
		"en_progreso": 0,
		"transferido": 0,
		"reabierto":   0,
		"resuelto":    0,
	}
	for _, row := range statusRows {
		name := ownerStateIDToName[row.StateID]
		if name == "" {
			name = "abierto"
		}
		statusMap[name] += row.Count
	}

	// Pendientes de respuesta real de un agente (excluyendo resueltos/cerrados)
	answeredSet, err := r.getAnsweredTicketIDSet(ctx)
	if err != nil {
		return nil, err
	}
	answeredSlice := make([]primitive.ObjectID, 0, len(answeredSet))
	for id := range answeredSet {
		answeredSlice = append(answeredSlice, id)
	}
	pendingFilter := mergeDateFilter(bson.M{
		"state_id": bson.M{"$nin": []primitive.ObjectID{ownerStateResolvedID, ownerStateClosedID}},
		"_id":      bson.M{"$nin": answeredSlice},
	}, "created_at", from, to)
	pendingReplyTickets, _ := r.ticketsCol.CountDocuments(ctx, pendingFilter)

	unassignedFilter := mergeDateFilter(bson.M{
		"state_id": bson.M{"$nin": []primitive.ObjectID{ownerStateResolvedID, ownerStateClosedID}},
		"$or": []bson.M{
			{"assigned_to": bson.M{"$exists": false}},
			{"assigned_to": nil},
		},
	}, "created_at", from, to)
	unassignedTickets, _ := r.ticketsCol.CountDocuments(ctx, unassignedFilter)

	// Total de transferencias efectivas desde TicketEvents
	transferMatch := mergeDateFilter(bson.M{"event_type": models.EventTransferCompleted}, "created_at", from, to)
	totalTransfers, _ := r.eventsCol.CountDocuments(ctx, transferMatch)

	// Agentes y usuarios registrados
	agentsFilter := bson.M{
		"role": agentRoleMatch(),
		"$or": []bson.M{
			{"deleted_at": bson.M{"$exists": false}},
			{"deleted_at": nil},
		},
	}
	agentCur, err := r.usersCol.Find(ctx, agentsFilter)
	if err != nil {
		return nil, err
	}
	defer agentCur.Close(ctx)

	var agents []models.User
	if err := agentCur.All(ctx, &agents); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	var onlineAgents int64
	for i := range agents {
		if isUserOnline(&agents[i], now) {
			onlineAgents++
		}
	}

	usersFilter := bson.M{
		"role": userRoleMatch(),
		"$or": []bson.M{
			{"deleted_at": bson.M{"$exists": false}},
			{"deleted_at": nil},
		},
	}
	totalUsers, _ := r.usersCol.CountDocuments(ctx, usersFilter)

	ticketsByDay, _ := r.aggregateDailyCounts(ctx, r.ticketsCol, ticketMatch, "created_at")
	transfersByDay, _ := r.aggregateDailyCounts(ctx, r.eventsCol, transferMatch, "created_at")
	topInstitutions, institutionTypes, _ := r.aggregateInstitutionStats(ctx, ticketMatch, 10)
	topUsers, _ := r.aggregateTopUsers(ctx, ticketMatch, 10)
	userResolution, _ := r.computeUserResolutionPerspective(ctx, ticketMatch)

	ticketsByStatus := []models.NamedCount{
		{Name: "abierto", Count: statusMap["abierto"]},
		{Name: "en_progreso", Count: statusMap["en_progreso"]},
		{Name: "transferido", Count: statusMap["transferido"]},
		{Name: "reabierto", Count: statusMap["reabierto"]},
		{Name: "resuelto", Count: statusMap["resuelto"]},
	}

	var globalResolutionRate float64
	if totalTickets > 0 {
		globalResolutionRate = math.Round((float64(statusMap["resuelto"])/float64(totalTickets))*1000) / 10
	}

	avgTicketsPerDay := calculateAvgTicketsPerDay(totalTickets, from, to, ticketsByDay, now)

	return &models.OwnerDashboardResponse{
		TotalTickets:         totalTickets,
		ResolvedTickets:      statusMap["resuelto"],
		PendingReplyTickets:  pendingReplyTickets,
		InProgressTickets:    statusMap["en_progreso"],
		TransferredTickets:   statusMap["transferido"],
		ReopenedTickets:      statusMap["reabierto"],
		GlobalResolutionRate: globalResolutionRate,
		AvgTicketsPerDay:     avgTicketsPerDay,
		TotalTransfers:       totalTransfers,
		TotalAgents:          int64(len(agents)),
		OnlineAgents:         onlineAgents,
		TotalUsers:           totalUsers,
		UnassignedTickets:    unassignedTickets,
		TicketsByStatus:      ticketsByStatus,
		TicketsByDay:         ticketsByDay,
		TransfersByDay:       transfersByDay,
		TopInstitutions:      topInstitutions,
		InstitutionTypes:     institutionTypes,
		TopUsers:             topUsers,
		UserResolution:       userResolution,
	}, nil
}

func calculateAvgTicketsPerDay(totalTickets int64, from, to *time.Time, ticketsByDay []models.DailyCount, now time.Time) float64 {
	if totalTickets <= 0 {
		return 0
	}

	days := 1.0
	if from != nil && to != nil {
		hours := to.Sub(*from).Hours()
		if hours > 0 {
			days = math.Max(1, math.Ceil(hours/24.0))
		}
	} else if from != nil {
		hours := now.Sub(*from).Hours()
		if hours > 0 {
			days = math.Max(1, math.Ceil(hours/24.0))
		}
	} else if len(ticketsByDay) > 0 {
		if firstDay, err := time.Parse("2006-01-02", ticketsByDay[0].Date); err == nil {
			todayUTC := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
			diffDays := int(todayUTC.Sub(firstDay).Hours()/24) + 1
			if diffDays > 0 {
				days = float64(diffDays)
			} else {
				days = float64(len(ticketsByDay))
			}
		} else {
			days = float64(len(ticketsByDay))
		}
	}

	return math.Round((float64(totalTickets)/days)*10) / 10
}

func (r *ownerRepository) aggregateDailyCounts(ctx context.Context, col *mongo.Collection, match bson.M, dateField string) ([]models.DailyCount, error) {
	pipe := mongo.Pipeline{
		{{Key: "$match", Value: match}},
		{{Key: "$group", Value: bson.M{
			"_id":   bson.M{"$dateToString": bson.M{"format": "%Y-%m-%d", "date": "$" + dateField}},
			"count": bson.M{"$sum": 1},
		}}},
		{{Key: "$sort", Value: bson.M{"_id": 1}}},
	}
	cur, err := col.Aggregate(ctx, pipe)
	if err != nil {
		return []models.DailyCount{}, err
	}
	defer cur.Close(ctx)

	var rows []struct {
		Date  string `bson:"_id"`
		Count int64  `bson:"count"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return []models.DailyCount{}, err
	}
	out := make([]models.DailyCount, 0, len(rows))
	for _, row := range rows {
		if row.Date != "" {
			out = append(out, models.DailyCount{Date: row.Date, Count: row.Count})
		}
	}
	return out, nil
}

func classifyInstitutionType(name string) string {
	normName := normalizeStatQuestion(name)
	if normName == "" {
		return "Otro"
	}
	words := strings.Fields(normName)
	for _, w := range words {
		if w == "caps" || w == "cap" {
			return "CAPS"
		}
	}
	if strings.Contains(normName, "centro de atencion primaria") || strings.Contains(normName, "centro de salud") {
		return "CAPS"
	}
	if strings.Contains(normName, "hospital") || strings.HasPrefix(normName, "hosp ") || strings.HasPrefix(normName, "h ") {
		return "Hospital"
	}
	return "Otro"
}

func (r *ownerRepository) aggregateInstitutionStats(ctx context.Context, match bson.M, limit int) ([]models.NamedCount, []models.NamedCount, error) {
	pipe := mongo.Pipeline{
		{{Key: "$match", Value: match}},
		{{Key: "$group", Value: bson.M{"_id": "$institution", "count": bson.M{"$sum": 1}}}},
		{{Key: "$sort", Value: bson.M{"count": -1}}},
	}
	cur, err := r.ticketsCol.Aggregate(ctx, pipe)
	if err != nil {
		return []models.NamedCount{}, []models.NamedCount{}, err
	}
	defer cur.Close(ctx)

	var rows []struct {
		InstID primitive.ObjectID `bson:"_id"`
		Count  int64              `bson:"count"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return []models.NamedCount{}, []models.NamedCount{}, err
	}
	instIDs := make([]primitive.ObjectID, 0, len(rows))
	for _, row := range rows {
		if !row.InstID.IsZero() {
			instIDs = append(instIDs, row.InstID)
		}
	}
	instMap := r.fetchInstitutionMap(ctx, instIDs)

	typeCounts := map[string]int64{
		"CAPS":     0,
		"Hospital": 0,
		"Otro":     0,
	}

	topOut := make([]models.NamedCount, 0, limit)
	for _, row := range rows {
		name := instMap[row.InstID]
		if name == "" {
			name = "Sin institución"
		}
		instType := classifyInstitutionType(name)
		typeCounts[instType] += row.Count

		if len(topOut) < limit {
			topOut = append(topOut, models.NamedCount{
				Name:  name,
				Count: row.Count,
				Type:  instType,
			})
		}
	}

	typesOut := []models.NamedCount{
		{Name: "CAPS", Count: typeCounts["CAPS"], Type: "CAPS"},
		{Name: "Hospital", Count: typeCounts["Hospital"], Type: "Hospital"},
		{Name: "Otro", Count: typeCounts["Otro"], Type: "Otro"},
	}
	return topOut, typesOut, nil
}

func (r *ownerRepository) aggregateTopUsers(ctx context.Context, match bson.M, limit int) ([]models.OwnerTopUserStat, error) {
	pipe := mongo.Pipeline{
		{{Key: "$match", Value: match}},
		{{Key: "$group", Value: bson.M{
			"_id":          "$created_by",
			"count":        bson.M{"$sum": 1},
			"institutions": bson.M{"$push": "$institution"},
		}}},
		{{Key: "$sort", Value: bson.M{"count": -1}}},
		{{Key: "$limit", Value: limit}},
	}
	cur, err := r.ticketsCol.Aggregate(ctx, pipe)
	if err != nil {
		return []models.OwnerTopUserStat{}, err
	}
	defer cur.Close(ctx)

	var rows []struct {
		UserID       primitive.ObjectID   `bson:"_id"`
		Count        int64                `bson:"count"`
		Institutions []primitive.ObjectID `bson:"institutions"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return []models.OwnerTopUserStat{}, err
	}

	userIDs := make([]primitive.ObjectID, 0, len(rows))
	instIDSet := make(map[primitive.ObjectID]struct{})
	primaryInstByUser := make(map[primitive.ObjectID]primitive.ObjectID, len(rows))

	for _, row := range rows {
		if !row.UserID.IsZero() {
			userIDs = append(userIDs, row.UserID)
		}
		// Elegir el establecimiento más frecuente de los tickets de este usuario
		freq := make(map[primitive.ObjectID]int)
		var bestID primitive.ObjectID
		bestCnt := 0
		for _, iid := range row.Institutions {
			if iid.IsZero() {
				continue
			}
			freq[iid]++
			if freq[iid] > bestCnt {
				bestCnt = freq[iid]
				bestID = iid
			}
		}
		if !bestID.IsZero() {
			primaryInstByUser[row.UserID] = bestID
			instIDSet[bestID] = struct{}{}
		}
	}

	userMap := r.fetchUserMap(ctx, userIDs)
	instMap := r.fetchInstitutionMap(ctx, setToSlice(instIDSet))

	out := make([]models.OwnerTopUserStat, 0, len(rows))
	for _, row := range rows {
		u := userMap[row.UserID]
		fallback := "Usuario desconocido"
		if !row.UserID.IsZero() {
			fallback = row.UserID.Hex()
		}
		instName := "Sin establecimiento"
		if iid, ok := primaryInstByUser[row.UserID]; ok {
			if resolved := instMap[iid]; resolved != "" {
				instName = resolved
			}
		}
		out = append(out, models.OwnerTopUserStat{
			ID:          row.UserID.Hex(),
			Name:        formatOwnerUserName(u, fallback),
			Username:    safeUsername(u),
			Institution: instName,
			Count:       row.Count,
		})
	}
	return out, nil
}

func (r *ownerRepository) computeUserResolutionPerspective(ctx context.Context, ticketMatch bson.M) (models.UserResolutionPerspective, error) {
	proj := options.Find().SetProjection(bson.M{
		"_id":         1,
		"state_id":    1,
		"reopened_at": 1,
	})
	cur, err := r.ticketsCol.Find(ctx, ticketMatch, proj)
	if err != nil {
		return models.UserResolutionPerspective{}, err
	}
	defer cur.Close(ctx)

	var tickets []models.DBTicket
	if err := cur.All(ctx, &tickets); err != nil {
		return models.UserResolutionPerspective{}, err
	}
	if len(tickets) == 0 {
		return models.UserResolutionPerspective{}, nil
	}

	allIDs := make([]primitive.ObjectID, 0, len(tickets))
	resolvedIDs := make([]primitive.ObjectID, 0, len(tickets))
	for _, t := range tickets {
		allIDs = append(allIDs, t.ID)
		if t.StateID == ownerStateResolvedID || t.StateID == ownerStateClosedID {
			resolvedIDs = append(resolvedIDs, t.ID)
		}
	}

	// Eventos de reapertura históricos para los tickets del período
	reopenedEventSet := make(map[primitive.ObjectID]struct{})
	if evCur, evErr := r.eventsCol.Find(
		ctx,
		bson.M{
			"ticket_id":  bson.M{"$in": allIDs},
			"event_type": models.EventTicketReopened,
		},
		options.Find().SetProjection(bson.M{"ticket_id": 1}),
	); evErr == nil {
		var evDocs []struct {
			TicketID primitive.ObjectID `bson:"ticket_id"`
		}
		if err := evCur.All(ctx, &evDocs); err == nil {
			for _, d := range evDocs {
				reopenedEventSet[d.TicketID] = struct{}{}
			}
		}
		evCur.Close(ctx)
	}

	// Mensajes reales de los tickets resueltos en el período
	var resolvedMsgs []models.DBMessage
	if len(resolvedIDs) > 0 {
		if mCur, mErr := r.messagesCol.Find(
			ctx,
			bson.M{
				"ticket_id":         bson.M{"$in": resolvedIDs},
				"is_auto_generated": bson.M{"$ne": true},
				"role":              bson.M{"$not": bson.M{"$regex": "^system$", "$options": "i"}},
			},
			options.Find().SetProjection(bson.M{"ticket_id": 1, "role": 1}),
		); mErr == nil {
			_ = mCur.All(ctx, &resolvedMsgs)
			mCur.Close(ctx)
		}
	}

	return calculateUserResolutionPerspective(tickets, resolvedMsgs, reopenedEventSet), nil
}

func calculateUserResolutionPerspective(
	tickets []models.DBTicket,
	resolvedMessages []models.DBMessage,
	reopenedEventSet map[primitive.ObjectID]struct{},
) models.UserResolutionPerspective {
	totalTickets := int64(len(tickets))
	if totalTickets == 0 {
		return models.UserResolutionPerspective{}
	}

	agentMsgCount := make(map[primitive.ObjectID]int)
	userMsgCount := make(map[primitive.ObjectID]int)
	totalMsgCount := make(map[primitive.ObjectID]int)

	for _, m := range resolvedMessages {
		if m.IsAutoGenerated {
			continue
		}
		role := strings.ToLower(strings.TrimSpace(m.Role))
		if role == "system" {
			continue
		}
		totalMsgCount[m.TicketID]++
		if role == "user" {
			userMsgCount[m.TicketID]++
		} else {
			agentMsgCount[m.TicketID]++
		}
	}

	var totalResolved int64
	var firstRespResolved int64
	var requiredReopen int64
	var closedWithoutUserReply int64
	var sumMsgsResolved int64

	for _, t := range tickets {
		_, hadReopenEvent := reopenedEventSet[t.ID]
		wasReopened := t.ReopenedAt != nil || t.StateID == ownerStateReopenedID || hadReopenEvent
		if wasReopened {
			requiredReopen++
		}

		isResolved := t.StateID == ownerStateResolvedID || t.StateID == ownerStateClosedID
		if isResolved {
			totalResolved++
			sumMsgsResolved += int64(totalMsgCount[t.ID])

			if !wasReopened && agentMsgCount[t.ID] == 1 {
				firstRespResolved++
			}
			if userMsgCount[t.ID] == 0 {
				closedWithoutUserReply++
			}
		}
	}

	pct := func(num, den int64) int {
		if den <= 0 {
			return 0
		}
		return int(math.Round((float64(num) / float64(den)) * 100))
	}

	avgMsgs := 0.0
	if totalResolved > 0 {
		avgMsgs = math.Round((float64(sumMsgsResolved)/float64(totalResolved))*10) / 10
	}

	return models.UserResolutionPerspective{
		FirstResponseResolved:     firstRespResolved,
		FirstResponseResolvedPct:  pct(firstRespResolved, totalResolved),
		RequiredReopen:            requiredReopen,
		RequiredReopenPct:         pct(requiredReopen, totalTickets),
		ClosedWithoutUserReply:    closedWithoutUserReply,
		ClosedWithoutUserReplyPct: pct(closedWithoutUserReply, totalResolved),
		AvgMessagesToResolution:   avgMsgs,
	}
}

func (r *ownerRepository) ListTickets(filter models.OwnerTicketFilter) (*models.OwnerTicketListResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if filter.Page < 1 {
		filter.Page = 1
	}
	if filter.Limit < 1 || filter.Limit > 100 {
		filter.Limit = 20
	}

	mongoFilter := bson.M{}
	andClauses := []bson.M{}
	nonDateClauses := []bson.M{}

	if dateFilter := buildDateRangeMatch("created_at", filter.From, filter.To); dateFilter != nil {
		andClauses = append(andClauses, dateFilter)
	}

	switch strings.ToLower(strings.TrimSpace(filter.Status)) {
	case "abierto":
		clause := bson.M{"state_id": ownerStateOpenID}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	case "en_progreso":
		clause := bson.M{"state_id": ownerStateInProgressID}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	case "transferido":
		clause := bson.M{"state_id": ownerStateTransferredID}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	case "reabierto":
		clause := bson.M{"state_id": ownerStateReopenedID}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	case "resuelto":
		clause := bson.M{"state_id": bson.M{"$in": []primitive.ObjectID{ownerStateResolvedID, ownerStateClosedID}}}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	}

	if tagFilter := strings.TrimSpace(filter.Tag); tagFilter != "" {
		if tagFilter == "__none__" || strings.EqualFold(tagFilter, "sin etiqueta") {
			clause := bson.M{
				"$or": []bson.M{
					{"tags": bson.M{"$exists": false}},
					{"tags": nil},
					{"tags": bson.M{"$size": 0}},
				},
			}
			andClauses = append(andClauses, clause)
			nonDateClauses = append(nonDateClauses, clause)
		} else {
			tagCatalog := r.fetchAllResolvedTags(ctx)
			matchedValues := matchTagFilterValues(tagCatalog, tagFilter)
			if len(matchedValues) == 0 {
				return &models.OwnerTicketListResponse{
					Items:         []models.OwnerTicketSummary{},
					Total:         0,
					Page:          filter.Page,
					Limit:         filter.Limit,
					TotalPages:    1,
					DailyByStatus: []models.DailyStatusCount{},
				}, nil
			}
			clause := bson.M{"tags": bson.M{"$in": matchedValues}}
			andClauses = append(andClauses, clause)
			nonDateClauses = append(nonDateClauses, clause)
		}
	}

	if filter.Unassigned {
		clause := bson.M{
			"$or": []bson.M{
				{"assigned_to": bson.M{"$exists": false}},
				{"assigned_to": nil},
			},
		}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	}

	answeredSet, err := r.getAnsweredTicketIDSet(ctx)
	if err != nil {
		return nil, err
	}

	if filter.Unanswered {
		answeredIDs := make([]primitive.ObjectID, 0, len(answeredSet))
		for id := range answeredSet {
			answeredIDs = append(answeredIDs, id)
		}
		clause := bson.M{
			"_id":      bson.M{"$nin": answeredIDs},
			"state_id": bson.M{"$nin": []primitive.ObjectID{ownerStateResolvedID, ownerStateClosedID}},
		}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	}

	if q := strings.TrimSpace(filter.Search); q != "" {
		safeQ := regexp.QuoteMeta(q)
		regex := bson.M{"$regex": safeQ, "$options": "i"}
		orSearch := []bson.M{
			{"title": regex},
			{"body": regex},
		}
		if objID, err := primitive.ObjectIDFromHex(q); err == nil {
			orSearch = append(orSearch, bson.M{"_id": objID})
		}

		// Buscar usuarios o agentes coincidentes
		matchedUserIDs := r.searchUserIDs(ctx, regex)
		if len(matchedUserIDs) > 0 {
			orSearch = append(orSearch,
				bson.M{"created_by": bson.M{"$in": matchedUserIDs}},
				bson.M{"assigned_to": bson.M{"$in": matchedUserIDs}},
				bson.M{"resolved_by": bson.M{"$in": matchedUserIDs}},
			)
		}

		// Buscar instituciones coincidentes
		matchedInstIDs := r.searchInstitutionIDs(ctx, regex)
		if len(matchedInstIDs) > 0 {
			orSearch = append(orSearch, bson.M{"institution": bson.M{"$in": matchedInstIDs}})
		}

		// Buscar etiquetas coincidentes (por nombre resuelto o ID)
		tagCatalog := r.fetchAllResolvedTags(ctx)
		if matchedTagValues := searchTagValuesByQuery(tagCatalog, q); len(matchedTagValues) > 0 {
			orSearch = append(orSearch, bson.M{"tags": bson.M{"$in": matchedTagValues}})
		}

		clause := bson.M{"$or": orSearch}
		andClauses = append(andClauses, clause)
		nonDateClauses = append(nonDateClauses, clause)
	}

	if len(andClauses) > 0 {
		mongoFilter["$and"] = andClauses
	}

	nonDateTicketFilter := bson.M{}
	if len(nonDateClauses) > 0 {
		nonDateTicketFilter["$and"] = nonDateClauses
	}

	total, err := r.ticketsCol.CountDocuments(ctx, mongoFilter)
	if err != nil {
		return nil, err
	}

	skip := int64((filter.Page - 1) * filter.Limit)
	findOpts := options.Find().
		SetSort(bson.D{{Key: "created_at", Value: -1}}).
		SetSkip(skip).
		SetLimit(int64(filter.Limit))

	cur, err := r.ticketsCol.Find(ctx, mongoFilter, findOpts)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var dbTickets []models.DBTicket
	if err := cur.All(ctx, &dbTickets); err != nil {
		return nil, err
	}

	summaries := r.buildTicketSummaries(ctx, dbTickets, answeredSet)
	dailyByStatus, _ := r.aggregateDailyMovementCounts(ctx, nonDateTicketFilter, filter)
	totalPages := int(math.Ceil(float64(total) / float64(filter.Limit)))
	if totalPages == 0 {
		totalPages = 1
	}

	return &models.OwnerTicketListResponse{
		Items:         summaries,
		Total:         total,
		Page:          filter.Page,
		Limit:         filter.Limit,
		TotalPages:    totalPages,
		DailyByStatus: dailyByStatus,
	}, nil
}

const maxChartDays = 30

// aggregateDailyMovementCounts cuenta cada movimiento real de estado en el día exacto en que ocurrió,
// leyendo el historial inmutable de TicketEvents (con respaldo en fechas de Tickets para registros previos a TicketEvents).
func (r *ownerRepository) aggregateDailyMovementCounts(
	ctx context.Context,
	nonDateTicketFilter bson.M,
	filter models.OwnerTicketFilter,
) ([]models.DailyStatusCount, error) {
	artLoc := time.FixedZone("ART", -3*3600)

	var windowFrom, windowTo *time.Time
	if filter.From == nil && filter.To == nil {
		nowART := time.Now().In(artLoc)
		cutoffLocal := time.Date(nowART.Year(), nowART.Month(), nowART.Day(), 0, 0, 0, 0, artLoc).AddDate(0, 0, -(maxChartDays - 1))
		fromUTC := cutoffLocal.UTC()
		windowFrom = &fromUTC
	} else {
		windowFrom = filter.From
		windowTo = filter.To
	}

	// 1. Obtener tickets dentro del alcance de los filtros (no temporales) con fechas mínimas para respaldo histórico
	proj := options.Find().SetProjection(bson.M{
		"_id":                  1,
		"state_id":             1,
		"created_at":           1,
		"updated_at":           1,
		"first_agent_reply_at": 1,
		"reopened_at":          1,
		"resolved_at":          1,
		"closed_at":            1,
	})
	tCur, err := r.ticketsCol.Find(ctx, nonDateTicketFilter, proj)
	if err != nil {
		return []models.DailyStatusCount{}, err
	}
	defer tCur.Close(ctx)

	var scopedTickets []models.DBTicket
	if err := tCur.All(ctx, &scopedTickets); err != nil {
		return []models.DailyStatusCount{}, err
	}
	if len(scopedTickets) == 0 {
		return []models.DailyStatusCount{}, nil
	}

	ticketIDs := make([]primitive.ObjectID, 0, len(scopedTickets))
	for _, t := range scopedTickets {
		ticketIDs = append(ticketIDs, t.ID)
	}

	// 2. Consultar eventos de transición en TicketEvents para esos tickets
	evFilter := bson.M{
		"ticket_id": bson.M{"$in": ticketIDs},
		"event_type": bson.M{"$in": []string{
			models.EventTicketCreated,
			models.EventTicketAssigned,
			models.EventTicketUpdated,
			models.EventTransferCompleted,
			models.EventTicketReopened,
			models.EventTicketResolved,
		}},
	}
	evCur, err := r.eventsCol.Find(ctx, evFilter)
	if err != nil {
		return []models.DailyStatusCount{}, err
	}
	defer evCur.Close(ctx)

	var events []models.TicketEvent
	if err := evCur.All(ctx, &events); err != nil {
		return []models.DailyStatusCount{}, err
	}

	statusFilter := strings.ToLower(strings.TrimSpace(filter.Status))
	out := buildDailyMovementCounts(scopedTickets, events, windowFrom, windowTo, statusFilter, artLoc)
	return capDailyStatusCounts(out, maxChartDays), nil
}

func classifyEventMovement(ev models.TicketEvent) string {
	toState := strings.ToLower(strings.TrimSpace(ev.ToState))
	fromState := strings.ToLower(strings.TrimSpace(ev.FromState))

	switch ev.EventType {
	case models.EventTicketCreated:
		return "abierto"
	case models.EventTransferCompleted:
		return "transferido"
	case models.EventTicketReopened:
		return "reabierto"
	case models.EventTicketResolved:
		return "resuelto"
	case models.EventTicketAssigned:
		if toState == "en_progreso" && fromState != "en_progreso" {
			return "en_progreso"
		}
	case models.EventTicketUpdated:
		if toState != "" && toState != fromState {
			switch toState {
			case "abierto", "en_progreso", "transferido", "reabierto", "resuelto":
				return toState
			case "cerrado":
				if fromState != "resuelto" {
					return "resuelto"
				}
			}
		}
	}
	return ""
}

func statusOrderRank(status string) int {
	switch status {
	case "abierto":
		return 1
	case "en_progreso":
		return 2
	case "transferido":
		return 3
	case "reabierto":
		return 4
	case "resuelto":
		return 5
	default:
		return 0
	}
}

func buildDailyMovementCounts(
	tickets []models.DBTicket,
	events []models.TicketEvent,
	fromUTC, toUTC *time.Time,
	statusFilter string,
	loc *time.Location,
) []models.DailyStatusCount {
	if loc == nil {
		loc = time.FixedZone("ART", -3*3600)
	}

	inWindow := func(ts time.Time) bool {
		if ts.IsZero() {
			return false
		}
		if fromUTC != nil && ts.Before(*fromUTC) {
			return false
		}
		if toUTC != nil && ts.After(*toUTC) {
			return false
		}
		return true
	}

	type dayTicketKey struct {
		date     string
		ticketID primitive.ObjectID
	}
	type dayTicketState struct {
		ts     time.Time
		status string
	}

	// Para cada (día, ticket) conservamos únicamente el último estado alcanzado ese día
	latestPerDayTicket := make(map[dayTicketKey]dayTicketState)

	recordCandidate := func(ticketID primitive.ObjectID, ts time.Time, status string) {
		if status == "" || !inWindow(ts) {
			return
		}
		dateKey := ts.In(loc).Format("2006-01-02")
		key := dayTicketKey{date: dateKey, ticketID: ticketID}
		curr, exists := latestPerDayTicket[key]
		if !exists || ts.After(curr.ts) || (ts.Equal(curr.ts) && statusOrderRank(status) > statusOrderRank(curr.status)) {
			latestPerDayTicket[key] = dayTicketState{ts: ts, status: status}
		}
	}

	// Rastrear qué tipos de movimiento ya están cubiertos por TicketEvents por ticket
	type ticketEventKey struct {
		ticketID primitive.ObjectID
		status   string
	}
	seenTicketStatus := make(map[ticketEventKey]struct{}, len(events))

	for _, ev := range events {
		st := classifyEventMovement(ev)
		if st == "" {
			continue
		}
		seenTicketStatus[ticketEventKey{ticketID: ev.TicketID, status: st}] = struct{}{}
		recordCandidate(ev.TicketID, ev.CreatedAt, st)
	}

	// Respaldo para tickets históricos creados/movidos antes de que existiera TicketEvents
	hasEvent := func(tid primitive.ObjectID, st string) bool {
		_, ok := seenTicketStatus[ticketEventKey{ticketID: tid, status: st}]
		return ok
	}

	for _, t := range tickets {
		if !hasEvent(t.ID, "abierto") {
			recordCandidate(t.ID, t.CreatedAt, "abierto")
		}
		if !hasEvent(t.ID, "en_progreso") {
			if t.FirstAgentReplyAt != nil {
				recordCandidate(t.ID, *t.FirstAgentReplyAt, "en_progreso")
			} else if t.StateID == ownerStateInProgressID {
				recordCandidate(t.ID, t.UpdatedAt, "en_progreso")
			}
		}
		if !hasEvent(t.ID, "transferido") && t.StateID == ownerStateTransferredID {
			recordCandidate(t.ID, t.UpdatedAt, "transferido")
		}
		if !hasEvent(t.ID, "reabierto") && t.ReopenedAt != nil {
			recordCandidate(t.ID, *t.ReopenedAt, "reabierto")
		}
		if !hasEvent(t.ID, "resuelto") {
			if t.ResolvedAt != nil {
				recordCandidate(t.ID, *t.ResolvedAt, "resuelto")
			} else if t.ClosedAt != nil {
				recordCandidate(t.ID, *t.ClosedAt, "resuelto")
			} else if t.StateID == ownerStateResolvedID || t.StateID == ownerStateClosedID {
				recordCandidate(t.ID, t.UpdatedAt, "resuelto")
			}
		}
	}

	byDate := make(map[string]*models.DailyStatusCount)
	dates := make([]string, 0)

	for key, st := range latestPerDayTicket {
		if statusFilter != "" && st.status != statusFilter {
			continue
		}
		entry, exists := byDate[key.date]
		if !exists {
			entry = &models.DailyStatusCount{Date: key.date}
			byDate[key.date] = entry
			dates = append(dates, key.date)
		}
		switch st.status {
		case "resuelto":
			entry.Resuelto++
		case "transferido":
			entry.Transferido++
		case "reabierto":
			entry.Reabierto++
		case "en_progreso":
			entry.EnProgreso++
		case "abierto":
			entry.Abierto++
		}
	}

	sort.Strings(dates)
	out := make([]models.DailyStatusCount, 0, len(dates))
	for _, d := range dates {
		out = append(out, *byDate[d])
	}
	return out
}

func capDailyStatusCounts(items []models.DailyStatusCount, maxDays int) []models.DailyStatusCount {
	if maxDays <= 0 || len(items) <= maxDays {
		return items
	}
	return items[len(items)-maxDays:]
}

func (r *ownerRepository) buildTicketSummaries(
	ctx context.Context,
	dbTickets []models.DBTicket,
	answeredSet map[primitive.ObjectID]struct{},
) []models.OwnerTicketSummary {
	if len(dbTickets) == 0 {
		return []models.OwnerTicketSummary{}
	}

	ticketIDs := make([]primitive.ObjectID, 0, len(dbTickets))
	userIDSet := make(map[primitive.ObjectID]struct{})
	instIDSet := make(map[primitive.ObjectID]struct{})

	for _, t := range dbTickets {
		ticketIDs = append(ticketIDs, t.ID)
		userIDSet[t.CreatedBy] = struct{}{}
		instIDSet[t.Institution] = struct{}{}
		if t.AssignedTo != nil {
			userIDSet[*t.AssignedTo] = struct{}{}
		}
		if t.ResolvedBy != nil {
			userIDSet[*t.ResolvedBy] = struct{}{}
		}
	}

	// Eventos históricos de estos tickets (transferencias + participantes)
	evCur, _ := r.eventsCol.Find(ctx, bson.M{"ticket_id": bson.M{"$in": ticketIDs}})
	var events []models.TicketEvent
	if evCur != nil {
		_ = evCur.All(ctx, &events)
		evCur.Close(ctx)
	}

	transferCounts := make(map[primitive.ObjectID]int, len(ticketIDs))
	participantsByTicket := make(map[primitive.ObjectID]map[primitive.ObjectID]struct{}, len(ticketIDs))
	addParticipant := func(tid, aid primitive.ObjectID) {
		if participantsByTicket[tid] == nil {
			participantsByTicket[tid] = make(map[primitive.ObjectID]struct{})
		}
		participantsByTicket[tid][aid] = struct{}{}
		userIDSet[aid] = struct{}{}
	}

	for _, ev := range events {
		if ev.EventType == models.EventTransferCompleted {
			transferCounts[ev.TicketID]++
		}
		if ev.FromAgentID != nil {
			addParticipant(ev.TicketID, *ev.FromAgentID)
		}
		if ev.ToAgentID != nil {
			addParticipant(ev.TicketID, *ev.ToAgentID)
		}
		if ev.ResolvedByID != nil {
			addParticipant(ev.TicketID, *ev.ResolvedByID)
		}
		if ev.EventType == models.EventTicketMessageAgent || ev.EventType == models.EventTicketAssigned {
			addParticipant(ev.TicketID, ev.ActorID)
		}
	}

	// También sumar agentes que hayan enviado mensajes reales (para tickets previos a TicketEvents)
	msgCur, _ := r.messagesCol.Find(ctx, bson.M{
		"ticket_id":         bson.M{"$in": ticketIDs},
		"role":              bson.M{"$regex": "^(agent|admin|owner)$", "$options": "i"},
		"is_auto_generated": bson.M{"$ne": true},
	})
	if msgCur != nil {
		var agentMsgs []models.DBMessage
		if err := msgCur.All(ctx, &agentMsgs); err == nil {
			for _, m := range agentMsgs {
				if sid, err := primitive.ObjectIDFromHex(m.SenderID); err == nil {
					addParticipant(m.TicketID, sid)
				}
			}
		}
		msgCur.Close(ctx)
	}

	for _, t := range dbTickets {
		if t.AssignedTo != nil {
			addParticipant(t.ID, *t.AssignedTo)
		}
		if t.ResolvedBy != nil {
			addParticipant(t.ID, *t.ResolvedBy)
		}
	}

	userMap := r.fetchUserMap(ctx, setToSlice(userIDSet))
	instMap := r.fetchInstitutionMap(ctx, setToSlice(instIDSet))
	tagCatalog := r.fetchAllResolvedTags(ctx)
	rawTagsByTicket := r.fetchRawTicketTagsMap(ctx, ticketIDs)

	out := make([]models.OwnerTicketSummary, 0, len(dbTickets))
	for _, t := range dbTickets {
		creator := userMap[t.CreatedBy]
		var assignedRef *models.OwnerAgentRef
		if t.AssignedTo != nil {
			assignedRef = makeAgentRef(*t.AssignedTo, userMap[*t.AssignedTo])
		}
		var resolvedRef *models.OwnerAgentRef
		if t.ResolvedBy != nil {
			resolvedRef = makeAgentRef(*t.ResolvedBy, userMap[*t.ResolvedBy])
		}

		var resSeconds *int64
		if t.ResolvedAt != nil {
			sec := int64(t.ResolvedAt.Sub(t.CreatedAt).Seconds())
			if sec < 0 {
				sec = 0
			}
			resSeconds = &sec
		}

		tCount := transferCounts[t.ID]
		if t.TransferCount > tCount {
			tCount = t.TransferCount
		}

		participants := make([]models.OwnerAgentRef, 0, len(participantsByTicket[t.ID]))
		for aid := range participantsByTicket[t.ID] {
			participants = append(participants, *makeAgentRef(aid, userMap[aid]))
		}
		sort.Slice(participants, func(i, j int) bool {
			return participants[i].Name < participants[j].Name
		})

		_, hasResp := answeredSet[t.ID]
		status := ownerStateIDToName[t.StateID]
		if status == "" {
			status = "abierto"
		}
		prio := ownerPriorityIDToName[t.PriorityID]
		if prio == "" {
			prio = "Media"
		}

		tagNames := resolveTicketTagNames(t.Tags, rawTagsByTicket[t.ID], tagCatalog)

		out = append(out, models.OwnerTicketSummary{
			ID:                  t.ID.Hex(),
			Title:               t.Title,
			Institution:         instMap[t.Institution],
			Priority:            prio,
			Status:              status,
			Tags:                tagNames,
			CreatorID:           t.CreatedBy.Hex(),
			CreatorName:         formatOwnerUserName(creator, t.CreatedBy.Hex()),
			CreatorUsername:     safeUsername(creator),
			CreatedAt:           t.CreatedAt,
			UpdatedAt:           t.UpdatedAt,
			AssignedAgent:       assignedRef,
			ResolvedByAgent:     resolvedRef,
			ResolvedAt:          t.ResolvedAt,
			ReopenedAt:          t.ReopenedAt,
			ResolutionSeconds:   resSeconds,
			TransferCount:       tCount,
			HasAgentResponse:    hasResp,
			ParticipatingAgents: participants,
		})
	}
	return out
}

func (r *ownerRepository) GetTicketDetail(ticketID primitive.ObjectID) (*models.OwnerTicketDetail, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	var dbT models.DBTicket
	if err := r.ticketsCol.FindOne(ctx, bson.M{"_id": ticketID}).Decode(&dbT); err != nil {
		return nil, err
	}

	answeredSet, _ := r.getAnsweredTicketIDSet(ctx)
	summaries := r.buildTicketSummaries(ctx, []models.DBTicket{dbT}, answeredSet)
	summary := summaries[0]

	// Mensajes ordenados cronológicamente
	msgCur, err := r.messagesCol.Find(ctx, bson.M{"ticket_id": ticketID}, options.Find().SetSort(bson.D{{Key: "sent_at", Value: 1}}))
	if err != nil {
		return nil, err
	}
	defer msgCur.Close(ctx)

	var dbMsgs []models.DBMessage
	if err := msgCur.All(ctx, &dbMsgs); err != nil {
		return nil, err
	}

	// Eventos históricos ordenados cronológicamente (excluyendo eventos cancelados heredados)
	evCur, err := r.eventsCol.Find(
		ctx,
		bson.M{"ticket_id": ticketID, "event_type": bson.M{"$ne": "TRANSFER_CANCELLED"}},
		options.Find().SetSort(bson.D{{Key: "created_at", Value: 1}}),
	)
	if err != nil {
		return nil, err
	}
	defer evCur.Close(ctx)

	var dbEvents []models.TicketEvent
	if err := evCur.All(ctx, &dbEvents); err != nil {
		return nil, err
	}

	userIDSet := make(map[primitive.ObjectID]struct{})
	for _, m := range dbMsgs {
		if sid, err := primitive.ObjectIDFromHex(m.SenderID); err == nil {
			userIDSet[sid] = struct{}{}
		}
	}
	for _, ev := range dbEvents {
		userIDSet[ev.ActorID] = struct{}{}
		if ev.FromAgentID != nil {
			userIDSet[*ev.FromAgentID] = struct{}{}
		}
		if ev.ToAgentID != nil {
			userIDSet[*ev.ToAgentID] = struct{}{}
		}
		if ev.ResolvedByID != nil {
			userIDSet[*ev.ResolvedByID] = struct{}{}
		}
	}
	userMap := r.fetchUserMap(ctx, setToSlice(userIDSet))

	apiMsgs := make([]models.OwnerTicketMessage, 0, len(dbMsgs))
	for _, m := range dbMsgs {
		senderName := m.SenderID
		if m.Role == "system" {
			senderName = "Sistema"
		} else if sid, err := primitive.ObjectIDFromHex(m.SenderID); err == nil {
			senderName = formatOwnerUserName(userMap[sid], m.SenderID)
		}
		apiMsgs = append(apiMsgs, models.OwnerTicketMessage{
			ID:              m.ID.Hex(),
			SenderID:        m.SenderID,
			SenderName:      senderName,
			Role:            m.Role,
			Content:         m.Text,
			IsAutoGenerated: m.IsAutoGenerated,
			CreatedAt:       m.SentAt,
		})
	}

	apiEvents := make([]models.OwnerTicketEventView, 0, len(dbEvents))
	transfers := make([]models.OwnerTransferRecord, 0)
	for _, ev := range dbEvents {
		var fromRef, toRef, resRef *models.OwnerAgentRef
		if ev.FromAgentID != nil {
			fromRef = makeAgentRef(*ev.FromAgentID, userMap[*ev.FromAgentID])
		}
		if ev.ToAgentID != nil {
			toRef = makeAgentRef(*ev.ToAgentID, userMap[*ev.ToAgentID])
		}
		if ev.ResolvedByID != nil {
			resRef = makeAgentRef(*ev.ResolvedByID, userMap[*ev.ResolvedByID])
		}

		apiEvents = append(apiEvents, models.OwnerTicketEventView{
			ID:                ev.ID.Hex(),
			EventType:         ev.EventType,
			ActorID:           ev.ActorID.Hex(),
			ActorName:         formatOwnerUserName(userMap[ev.ActorID], ev.ActorID.Hex()),
			ActorRole:         ev.ActorRole,
			FromAgent:         fromRef,
			ToAgent:           toRef,
			ResolvedBy:        resRef,
			FromState:         ev.FromState,
			ToState:           ev.ToState,
			Reason:            ev.Reason,
			ResolutionSeconds: ev.ResolutionSeconds,
			CreatedAt:         ev.CreatedAt,
		})

		if ev.EventType == models.EventTransferCompleted {
			transfers = append(transfers, models.OwnerTransferRecord{
				ID:                  ev.ID.Hex(),
				TicketID:            dbT.ID.Hex(),
				TicketTitle:         dbT.Title,
				TicketStatus:        summary.Status,
				TicketTransferTotal: summary.TransferCount,
				FromAgent:           fromRef,
				ToAgent:             toRef,
				CurrentAssigned:     summary.AssignedAgent,
				ResolvedBy:          summary.ResolvedByAgent,
				Reason:              ev.Reason,
				CreatedAt:           ev.CreatedAt,
			})
		}
	}

	attachments := dbT.Attachments
	if attachments == nil {
		attachments = []string{}
	}

	return &models.OwnerTicketDetail{
		OwnerTicketSummary: summary,
		Description:        dbT.Body,
		Attachments:        attachments,
		TransferReason:     dbT.TransferReason,
		Messages:           apiMsgs,
		Events:             apiEvents,
		Transfers:          transfers,
	}, nil
}

func (r *ownerRepository) ListTransfers(page, limit int, from, to *time.Time, agentID, ticketID *primitive.ObjectID) (*models.OwnerTransferListResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 20
	}

	filter := mergeDateFilter(bson.M{"event_type": models.EventTransferCompleted}, "created_at", from, to)
	if ticketID != nil {
		filter["ticket_id"] = *ticketID
	}
	if agentID != nil {
		filter["$or"] = []bson.M{
			{"from_agent_id": *agentID},
			{"to_agent_id": *agentID},
			{"actor_id": *agentID},
		}
	}

	total, err := r.eventsCol.CountDocuments(ctx, filter)
	if err != nil {
		return nil, err
	}

	skip := int64((page - 1) * limit)
	cur, err := r.eventsCol.Find(ctx, filter, options.Find().
		SetSort(bson.D{{Key: "created_at", Value: -1}}).
		SetSkip(skip).
		SetLimit(int64(limit)))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var events []models.TicketEvent
	if err := cur.All(ctx, &events); err != nil {
		return nil, err
	}

	if len(events) == 0 {
		return &models.OwnerTransferListResponse{
			Items:      []models.OwnerTransferRecord{},
			Total:      total,
			Page:       page,
			Limit:      limit,
			TotalPages: 1,
		}, nil
	}

	ticketIDSet := make(map[primitive.ObjectID]struct{})
	userIDSet := make(map[primitive.ObjectID]struct{})
	for _, ev := range events {
		ticketIDSet[ev.TicketID] = struct{}{}
		userIDSet[ev.ActorID] = struct{}{}
		if ev.FromAgentID != nil {
			userIDSet[*ev.FromAgentID] = struct{}{}
		}
		if ev.ToAgentID != nil {
			userIDSet[*ev.ToAgentID] = struct{}{}
		}
	}

	ticketMap := r.fetchTicketMap(ctx, setToSlice(ticketIDSet))
	for _, t := range ticketMap {
		if t.AssignedTo != nil {
			userIDSet[*t.AssignedTo] = struct{}{}
		}
		if t.ResolvedBy != nil {
			userIDSet[*t.ResolvedBy] = struct{}{}
		}
	}
	userMap := r.fetchUserMap(ctx, setToSlice(userIDSet))

	// Total histórico de transferencias y participantes por cada ticket en esta página
	tCountMap := make(map[primitive.ObjectID]int)
	tParticipantsMap := make(map[primitive.ObjectID]map[primitive.ObjectID]struct{})
	if len(ticketIDSet) > 0 {
		if allTrCur, err := r.eventsCol.Find(ctx, bson.M{
			"event_type": models.EventTransferCompleted,
			"ticket_id":  bson.M{"$in": setToSlice(ticketIDSet)},
		}); err == nil {
			var allTrEvents []models.TicketEvent
			if err := allTrCur.All(ctx, &allTrEvents); err == nil {
				for _, trEv := range allTrEvents {
					tCountMap[trEv.TicketID]++
					if tParticipantsMap[trEv.TicketID] == nil {
						tParticipantsMap[trEv.TicketID] = make(map[primitive.ObjectID]struct{})
					}
					fromID := trEv.ActorID
					if trEv.FromAgentID != nil {
						fromID = *trEv.FromAgentID
					}
					tParticipantsMap[trEv.TicketID][fromID] = struct{}{}
					userIDSet[fromID] = struct{}{}
					if trEv.ToAgentID != nil {
						tParticipantsMap[trEv.TicketID][*trEv.ToAgentID] = struct{}{}
						userIDSet[*trEv.ToAgentID] = struct{}{}
					}
				}
			}
			allTrCur.Close(ctx)
		}
	}
	userMap = r.fetchUserMap(ctx, setToSlice(userIDSet))

	items := make([]models.OwnerTransferRecord, 0, len(events))
	for _, ev := range events {
		t := ticketMap[ev.TicketID]
		title := ""
		status := ""
		var currentAssigned, resolvedBy *models.OwnerAgentRef
		if t != nil {
			title = t.Title
			status = ownerStateIDToName[t.StateID]
			if t.AssignedTo != nil {
				currentAssigned = makeAgentRef(*t.AssignedTo, userMap[*t.AssignedTo])
			}
			if t.ResolvedBy != nil {
				resolvedBy = makeAgentRef(*t.ResolvedBy, userMap[*t.ResolvedBy])
			}
		}

		var fromRef, toRef *models.OwnerAgentRef
		if ev.FromAgentID != nil {
			fromRef = makeAgentRef(*ev.FromAgentID, userMap[*ev.FromAgentID])
		} else {
			fromRef = makeAgentRef(ev.ActorID, userMap[ev.ActorID])
		}
		if ev.ToAgentID != nil {
			toRef = makeAgentRef(*ev.ToAgentID, userMap[*ev.ToAgentID])
		}

		parts := make([]models.OwnerAgentRef, 0, len(tParticipantsMap[ev.TicketID]))
		for aid := range tParticipantsMap[ev.TicketID] {
			parts = append(parts, *makeAgentRef(aid, userMap[aid]))
		}
		sort.Slice(parts, func(i, j int) bool {
			return parts[i].Name < parts[j].Name
		})

		items = append(items, models.OwnerTransferRecord{
			ID:                  ev.ID.Hex(),
			TicketID:            ev.TicketID.Hex(),
			TicketTitle:         title,
			TicketStatus:        status,
			TicketTransferTotal: tCountMap[ev.TicketID],
			FromAgent:           fromRef,
			ToAgent:             toRef,
			CurrentAssigned:     currentAssigned,
			ResolvedBy:          resolvedBy,
			ParticipatingAgents: parts,
			Reason:              ev.Reason,
			CreatedAt:           ev.CreatedAt,
		})
	}

	totalPages := int(math.Ceil(float64(total) / float64(limit)))
	if totalPages == 0 {
		totalPages = 1
	}

	return &models.OwnerTransferListResponse{
		Items:      items,
		Total:      total,
		Page:       page,
		Limit:      limit,
		TotalPages: totalPages,
	}, nil
}

func (r *ownerRepository) GetTransferStats(from, to *time.Time) (*models.OwnerTransferStatsResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	// Traer todos los agentes registrados para que los que tienen 0 también aparezcan
	agents := r.fetchAllActiveAgents(ctx)
	agentStatsMap := make(map[primitive.ObjectID]*models.AgentTransferStat, len(agents))
	userIDSet := make(map[primitive.ObjectID]struct{}, len(agents))
	for i := range agents {
		a := agents[i]
		userIDSet[a.ID] = struct{}{}
		agentStatsMap[a.ID] = &models.AgentTransferStat{
			AgentID:   a.ID.Hex(),
			AgentName: formatOwnerUserName(&a, a.Username),
			Username:  a.Username,
		}
	}

	match := mergeDateFilter(bson.M{
		"event_type": bson.M{"$in": []string{
			models.EventTransferCompleted,
			models.EventTransferFailed,
		}},
	}, "created_at", from, to)

	cur, err := r.eventsCol.Find(ctx, match)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var events []models.TicketEvent
	if err := cur.All(ctx, &events); err != nil {
		return nil, err
	}

	type pairKey struct {
		from primitive.ObjectID
		to   primitive.ObjectID
	}
	pairCounts := make(map[pairKey]int64)
	ticketTransferCounts := make(map[primitive.ObjectID]int64)
	ticketParticipants := make(map[primitive.ObjectID]map[primitive.ObjectID]struct{})
	dayCounts := make(map[string]int64)

	var totalEffective, totalFailed int64

	ensureAgentStat := func(id primitive.ObjectID) *models.AgentTransferStat {
		userIDSet[id] = struct{}{}
		if st, ok := agentStatsMap[id]; ok {
			return st
		}
		st := &models.AgentTransferStat{AgentID: id.Hex()}
		agentStatsMap[id] = st
		return st
	}

	for _, ev := range events {
		fromID := ev.ActorID
		if ev.FromAgentID != nil {
			fromID = *ev.FromAgentID
		}

		switch ev.EventType {
		case models.EventTransferCompleted:
			totalEffective++
			senderStat := ensureAgentStat(fromID)
			senderStat.TransfersSent++
			senderStat.ButtonUsesTotal++

			if ev.ToAgentID != nil {
				recvStat := ensureAgentStat(*ev.ToAgentID)
				recvStat.TransfersReceived++
				pairCounts[pairKey{from: fromID, to: *ev.ToAgentID}]++

				if ticketParticipants[ev.TicketID] == nil {
					ticketParticipants[ev.TicketID] = make(map[primitive.ObjectID]struct{})
				}
				ticketParticipants[ev.TicketID][fromID] = struct{}{}
				ticketParticipants[ev.TicketID][*ev.ToAgentID] = struct{}{}
			}
			ticketTransferCounts[ev.TicketID]++
			dayCounts[ev.CreatedAt.UTC().Format("2006-01-02")]++

		case models.EventTransferFailed:
			totalFailed++
			st := ensureAgentStat(fromID)
			st.FailedAttempts++
			st.ButtonUsesTotal++
		}
	}

	// Resolver nombres faltantes de usuarios que no estén en la lista actual de agentes
	ticketIDs := make([]primitive.ObjectID, 0, len(ticketTransferCounts))
	for tid := range ticketTransferCounts {
		ticketIDs = append(ticketIDs, tid)
	}
	ticketMap := r.fetchTicketMap(ctx, ticketIDs)
	for _, t := range ticketMap {
		if t.AssignedTo != nil {
			userIDSet[*t.AssignedTo] = struct{}{}
		}
		if t.ResolvedBy != nil {
			userIDSet[*t.ResolvedBy] = struct{}{}
		}
	}
	userMap := r.fetchUserMap(ctx, setToSlice(userIDSet))

	perAgent := make([]models.AgentTransferStat, 0, len(agentStatsMap))
	for id, st := range agentStatsMap {
		if st.AgentName == "" {
			st.AgentName = formatOwnerUserName(userMap[id], id.Hex())
			st.Username = safeUsername(userMap[id])
		}
		perAgent = append(perAgent, *st)
	}

	mostUsing := append([]models.AgentTransferStat(nil), perAgent...)
	sort.Slice(mostUsing, func(i, j int) bool {
		if mostUsing[i].TransfersSent != mostUsing[j].TransfersSent {
			return mostUsing[i].TransfersSent > mostUsing[j].TransfersSent
		}
		if mostUsing[i].ButtonUsesTotal != mostUsing[j].ButtonUsesTotal {
			return mostUsing[i].ButtonUsesTotal > mostUsing[j].ButtonUsesTotal
		}
		return mostUsing[i].AgentName < mostUsing[j].AgentName
	})

	leastUsing := append([]models.AgentTransferStat(nil), perAgent...)
	sort.Slice(leastUsing, func(i, j int) bool {
		if leastUsing[i].TransfersSent != leastUsing[j].TransfersSent {
			return leastUsing[i].TransfersSent < leastUsing[j].TransfersSent
		}
		if leastUsing[i].ButtonUsesTotal != leastUsing[j].ButtonUsesTotal {
			return leastUsing[i].ButtonUsesTotal < leastUsing[j].ButtonUsesTotal
		}
		return leastUsing[i].AgentName < leastUsing[j].AgentName
	})

	mostTransferred := make([]models.TicketTransferStat, 0, len(ticketTransferCounts))
	for tid, count := range ticketTransferCounts {
		t := ticketMap[tid]
		title := tid.Hex()
		status := ""
		var currentAssigned, resolvedBy *models.OwnerAgentRef
		if t != nil {
			title = t.Title
			status = ownerStateIDToName[t.StateID]
			if t.AssignedTo != nil {
				currentAssigned = makeAgentRef(*t.AssignedTo, userMap[*t.AssignedTo])
			}
			if t.ResolvedBy != nil {
				resolvedBy = makeAgentRef(*t.ResolvedBy, userMap[*t.ResolvedBy])
			}
		}
		parts := make([]models.OwnerAgentRef, 0, len(ticketParticipants[tid]))
		for aid := range ticketParticipants[tid] {
			parts = append(parts, *makeAgentRef(aid, userMap[aid]))
		}
		mostTransferred = append(mostTransferred, models.TicketTransferStat{
			TicketID:            tid.Hex(),
			Title:               title,
			Status:              status,
			TransferCount:       count,
			CurrentAssigned:     currentAssigned,
			ResolvedBy:          resolvedBy,
			ParticipatingAgents: parts,
		})
	}
	sort.Slice(mostTransferred, func(i, j int) bool {
		return mostTransferred[i].TransferCount > mostTransferred[j].TransferCount
	})
	if len(mostTransferred) > 20 {
		mostTransferred = mostTransferred[:20]
	}

	pairFreqs := make([]models.TransferPairStat, 0, len(pairCounts))
	for k, c := range pairCounts {
		pairFreqs = append(pairFreqs, models.TransferPairStat{
			FromAgent: *makeAgentRef(k.from, userMap[k.from]),
			ToAgent:   *makeAgentRef(k.to, userMap[k.to]),
			Count:     c,
		})
	}
	sort.Slice(pairFreqs, func(i, j int) bool {
		return pairFreqs[i].Count > pairFreqs[j].Count
	})

	byDay := make([]models.DailyCount, 0, len(dayCounts))
	for d, c := range dayCounts {
		byDay = append(byDay, models.DailyCount{Date: d, Count: c})
	}
	sort.Slice(byDay, func(i, j int) bool { return byDay[i].Date < byDay[j].Date })

	return &models.OwnerTransferStatsResponse{
		TotalEffectiveTransfers: totalEffective,
		TotalFailedAttempts:     totalFailed,
		MostUsingAgents:         mostUsing,
		LeastUsingAgents:        leastUsing,
		PerAgent:                mostUsing,
		MostTransferredTickets:  mostTransferred,
		PairFrequencies:         pairFreqs,
		TransfersByDay:          byDay,
	}, nil
}

func computeTransferRate(transferredOut, attended int64) float64 {
	if attended <= 0 || transferredOut <= 0 {
		return 0
	}
	pct := math.Round((float64(transferredOut)/float64(attended))*1000) / 10
	if pct > 100 {
		return 100
	}
	return pct
}

func buildAgentTimeDistribution(timestamps []time.Time, loc *time.Location) ([]models.HourlyActivityBucket, []models.TimeSlotActivityStat) {
	if loc == nil {
		loc = time.FixedZone("ART", -3*3600)
	}
	hourlyCounts := make([]int64, 24)
	slotCounts := [4]int64{}

	for _, ts := range timestamps {
		if ts.IsZero() {
			continue
		}
		h := ts.In(loc).Hour()
		if h < 0 || h > 23 {
			continue
		}
		hourlyCounts[h]++
		switch {
		case h < 6:
			slotCounts[0]++
		case h < 12:
			slotCounts[1]++
		case h < 18:
			slotCounts[2]++
		default:
			slotCounts[3]++
		}
	}

	hourly := make([]models.HourlyActivityBucket, 24)
	var total int64
	for h := 0; h < 24; h++ {
		hourly[h] = models.HourlyActivityBucket{
			Hour:  h,
			Label: fmt.Sprintf("%02d:00", h),
			Count: hourlyCounts[h],
		}
		total += hourlyCounts[h]
	}

	slotNames := [4]string{
		"Madrugada (00-06)",
		"Mañana (06-12)",
		"Tarde (12-18)",
		"Noche (18-24)",
	}
	slots := make([]models.TimeSlotActivityStat, 4)
	for i := 0; i < 4; i++ {
		var pct float64
		if total > 0 {
			pct = math.Round((float64(slotCounts[i])/float64(total))*1000) / 10
		}
		slots[i] = models.TimeSlotActivityStat{
			Slot:       slotNames[i],
			Count:      slotCounts[i],
			Percentage: pct,
		}
	}
	return hourly, slots
}

func buildAgentInactivityPeriods(
	timestamps []time.Time,
	lastActivity *time.Time,
	now time.Time,
	includeCurrent bool,
	minGapSeconds int64,
) ([]models.InactivityPeriod, int64, int64, int64) {
	if minGapSeconds <= 0 {
		minGapSeconds = 1800
	}

	valid := make([]time.Time, 0, len(timestamps))
	for _, ts := range timestamps {
		if !ts.IsZero() {
			valid = append(valid, ts.UTC())
		}
	}
	sort.Slice(valid, func(i, j int) bool {
		return valid[i].Before(valid[j])
	})

	periods := make([]models.InactivityPeriod, 0)
	var totalInactive, longestGap, currentIdle int64

	for i := 1; i < len(valid); i++ {
		gap := int64(valid[i].Sub(valid[i-1]).Seconds())
		if gap >= minGapSeconds {
			periods = append(periods, models.InactivityPeriod{
				StartAt:         valid[i-1],
				EndAt:           valid[i],
				DurationSeconds: gap,
			})
			totalInactive += gap
			if gap > longestGap {
				longestGap = gap
			}
		}
	}

	var refLast *time.Time
	if lastActivity != nil && !lastActivity.IsZero() {
		t := lastActivity.UTC()
		refLast = &t
	}
	if len(valid) > 0 {
		lastTS := valid[len(valid)-1]
		if refLast == nil || lastTS.After(*refLast) {
			refLast = &lastTS
		}
	}

	if refLast != nil && now.UTC().After(*refLast) {
		currentIdle = int64(now.UTC().Sub(*refLast).Seconds())
		if includeCurrent && currentIdle >= minGapSeconds {
			periods = append(periods, models.InactivityPeriod{
				StartAt:         *refLast,
				EndAt:           now.UTC(),
				DurationSeconds: currentIdle,
				IsCurrent:       true,
			})
			totalInactive += currentIdle
			if currentIdle > longestGap {
				longestGap = currentIdle
			}
		}
	}

	sort.Slice(periods, func(i, j int) bool {
		if periods[i].IsCurrent != periods[j].IsCurrent {
			return periods[i].IsCurrent
		}
		return periods[i].EndAt.After(periods[j].EndAt)
	})
	if len(periods) > 15 {
		periods = periods[:15]
	}

	return periods, totalInactive, longestGap, currentIdle
}

func (r *ownerRepository) fetchInstitutionTicketIDs(ctx context.Context, institutionID primitive.ObjectID) ([]primitive.ObjectID, error) {
	cur, err := r.ticketsCol.Find(
		ctx,
		bson.M{"institution": institutionID},
		options.Find().SetProjection(bson.M{"_id": 1}),
	)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var docs []struct {
		ID primitive.ObjectID `bson:"_id"`
	}
	if err := cur.All(ctx, &docs); err != nil {
		return nil, err
	}
	ids := make([]primitive.ObjectID, 0, len(docs))
	for _, d := range docs {
		ids = append(ids, d.ID)
	}
	return ids, nil
}

func (r *ownerRepository) GetAgentsMonitoring(from, to *time.Time, institutionID *primitive.ObjectID) ([]models.OwnerAgentMonitor, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	agents := r.fetchAllActiveAgents(ctx)
	if len(agents) == 0 {
		return []models.OwnerAgentMonitor{}, nil
	}

	var instTicketIDs []primitive.ObjectID
	if institutionID != nil {
		var err error
		instTicketIDs, err = r.fetchInstitutionTicketIDs(ctx, *institutionID)
		if err != nil {
			return nil, err
		}
		if len(instTicketIDs) == 0 {
			return []models.OwnerAgentMonitor{}, nil
		}
	}

	now := time.Now().UTC()
	statsMap := make(map[primitive.ObjectID]*models.OwnerAgentMonitor, len(agents))
	attendedSets := make(map[primitive.ObjectID]map[primitive.ObjectID]struct{}, len(agents))
	reopenedSets := make(map[primitive.ObjectID]map[primitive.ObjectID]struct{}, len(agents))
	agentInstSets := make(map[primitive.ObjectID]map[primitive.ObjectID]struct{}, len(agents))
	resSum := make(map[primitive.ObjectID]int64, len(agents))
	resCount := make(map[primitive.ObjectID]int64, len(agents))

	for i := range agents {
		a := agents[i]
		statsMap[a.ID] = &models.OwnerAgentMonitor{
			ID:             a.ID.Hex(),
			Name:           formatOwnerUserName(&a, a.Username),
			Username:       a.Username,
			Role:           a.Role,
			Specialization: a.Specialization,
			IsActive:       a.IsActive,
			IsOnline:       isUserOnline(&a, now),
			LastActivityAt: a.LastSeenAt,
		}
		attendedSets[a.ID] = make(map[primitive.ObjectID]struct{})
		reopenedSets[a.ID] = make(map[primitive.ObjectID]struct{})
		agentInstSets[a.ID] = make(map[primitive.ObjectID]struct{})
	}

	updateLastActivity := func(agentID primitive.ObjectID, ts time.Time) {
		st, ok := statsMap[agentID]
		if !ok || ts.IsZero() {
			return
		}
		if st.LastActivityAt == nil || ts.After(*st.LastActivityAt) {
			t := ts
			st.LastActivityAt = &t
		}
	}

	// 1. Tickets asignados y resueltos (atribuidos estrictamente a resolved_by)
	ticketBase := bson.M{}
	if institutionID != nil {
		ticketBase["institution"] = *institutionID
	}
	ticketMatch := mergeDateFilter(ticketBase, "created_at", from, to)
	tCur, err := r.ticketsCol.Find(ctx, ticketMatch)
	if err != nil {
		return nil, err
	}
	defer tCur.Close(ctx)

	var tickets []models.DBTicket
	if err := tCur.All(ctx, &tickets); err != nil {
		return nil, err
	}

	resolvedTicketSeen := make(map[primitive.ObjectID]struct{})
	ticketOwnerByID := make(map[primitive.ObjectID]primitive.ObjectID, len(tickets))
	ticketInstByID := make(map[primitive.ObjectID]primitive.ObjectID, len(tickets))
	allInstIDSet := make(map[primitive.ObjectID]struct{})

	recordAgentInst := func(agentID, ticketID primitive.ObjectID) {
		if instID, ok := ticketInstByID[ticketID]; ok && !instID.IsZero() {
			if _, exists := agentInstSets[agentID]; exists {
				agentInstSets[agentID][instID] = struct{}{}
				allInstIDSet[instID] = struct{}{}
			}
		}
	}

	for _, t := range tickets {
		if !t.Institution.IsZero() {
			ticketInstByID[t.ID] = t.Institution
		}
		if t.AssignedTo != nil {
			ticketOwnerByID[t.ID] = *t.AssignedTo
			if st, ok := statsMap[*t.AssignedTo]; ok {
				st.AssignedTickets++
				attendedSets[*t.AssignedTo][t.ID] = struct{}{}
				recordAgentInst(*t.AssignedTo, t.ID)
				if t.StateID == ownerStateReopenedID {
					reopenedSets[*t.AssignedTo][t.ID] = struct{}{}
				}
			}
		} else if t.ResolvedBy != nil {
			ticketOwnerByID[t.ID] = *t.ResolvedBy
			if t.StateID == ownerStateReopenedID {
				if _, ok := statsMap[*t.ResolvedBy]; ok {
					reopenedSets[*t.ResolvedBy][t.ID] = struct{}{}
				}
			}
		}

		isResolved := t.StateID == ownerStateResolvedID || t.StateID == ownerStateClosedID
		if isResolved && t.ResolvedBy != nil {
			if st, ok := statsMap[*t.ResolvedBy]; ok {
				if from == nil || to == nil || t.ResolvedAt == nil || (!t.ResolvedAt.Before(*from) && !t.ResolvedAt.After(*to)) {
					st.ResolvedTickets++
					resolvedTicketSeen[t.ID] = struct{}{}
					attendedSets[*t.ResolvedBy][t.ID] = struct{}{}
					recordAgentInst(*t.ResolvedBy, t.ID)
					if t.ResolvedAt != nil {
						sec := int64(t.ResolvedAt.Sub(t.CreatedAt).Seconds())
						if sec < 0 {
							sec = 0
						}
						resSum[*t.ResolvedBy] += sec
						resCount[*t.ResolvedBy]++
						updateLastActivity(*t.ResolvedBy, *t.ResolvedAt)
					}
				}
			}
		}
	}

	// 2. Mensajes reales de agentes
	msgBase := bson.M{
		"role":              bson.M{"$regex": "^(agent|admin|owner)$", "$options": "i"},
		"is_auto_generated": bson.M{"$ne": true},
	}
	if institutionID != nil {
		msgBase["ticket_id"] = bson.M{"$in": instTicketIDs}
	}
	msgMatch := mergeDateFilter(msgBase, "sent_at", from, to)
	if mCur, err := r.messagesCol.Find(ctx, msgMatch); err == nil {
		var msgs []models.DBMessage
		if err := mCur.All(ctx, &msgs); err == nil {
			for _, m := range msgs {
				if aid, err := primitive.ObjectIDFromHex(m.SenderID); err == nil {
					if _, ok := statsMap[aid]; ok {
						attendedSets[aid][m.TicketID] = struct{}{}
						recordAgentInst(aid, m.TicketID)
						updateLastActivity(aid, m.SentAt)
					}
				}
			}
		}
		mCur.Close(ctx)
	}

	// 3. Eventos históricos (transferencias enviadas/recibidas, intentos y resoluciones históricas)
	evBase := bson.M{}
	if institutionID != nil {
		evBase["ticket_id"] = bson.M{"$in": instTicketIDs}
	}
	evMatch := mergeDateFilter(evBase, "created_at", from, to)
	if eCur, err := r.eventsCol.Find(ctx, evMatch); err == nil {
		var events []models.TicketEvent
		if err := eCur.All(ctx, &events); err == nil {
			for _, ev := range events {
				updateLastActivity(ev.ActorID, ev.CreatedAt)

				switch ev.EventType {
				case models.EventTransferCompleted:
					fromID := ev.ActorID
					if ev.FromAgentID != nil {
						fromID = *ev.FromAgentID
					}
					if st, ok := statsMap[fromID]; ok {
						st.TransferredOutTickets++
						st.TransferButtonUses++
						attendedSets[fromID][ev.TicketID] = struct{}{}
						recordAgentInst(fromID, ev.TicketID)
					}
					if ev.ToAgentID != nil {
						if st, ok := statsMap[*ev.ToAgentID]; ok {
							st.TransferredInTickets++
							recordAgentInst(*ev.ToAgentID, ev.TicketID)
						}
					}

				case models.EventTransferFailed:
					if st, ok := statsMap[ev.ActorID]; ok {
						st.TransferFailed++
						st.TransferButtonUses++
					}

				case models.EventTicketAssigned, models.EventTicketMessageAgent:
					if _, ok := statsMap[ev.ActorID]; ok {
						attendedSets[ev.ActorID][ev.TicketID] = struct{}{}
						recordAgentInst(ev.ActorID, ev.TicketID)
					}

				case models.EventTicketReopened:
					if ownerAgentID, ok := ticketOwnerByID[ev.TicketID]; ok {
						if _, exists := statsMap[ownerAgentID]; exists {
							reopenedSets[ownerAgentID][ev.TicketID] = struct{}{}
						}
					} else if _, exists := statsMap[ev.ActorID]; exists {
						reopenedSets[ev.ActorID][ev.TicketID] = struct{}{}
					}

				case models.EventTicketResolved:
					if ev.ResolvedByID != nil {
						if _, already := resolvedTicketSeen[ev.TicketID]; !already {
							if st, ok := statsMap[*ev.ResolvedByID]; ok {
								st.ResolvedTickets++
								resolvedTicketSeen[ev.TicketID] = struct{}{}
								attendedSets[*ev.ResolvedByID][ev.TicketID] = struct{}{}
								recordAgentInst(*ev.ResolvedByID, ev.TicketID)
								if ev.ResolutionSeconds != nil && *ev.ResolutionSeconds >= 0 {
									resSum[*ev.ResolvedByID] += *ev.ResolutionSeconds
									resCount[*ev.ResolvedByID]++
								}
							}
						}
					}
				}
			}
		}
		eCur.Close(ctx)
	}

	instMap := r.fetchInstitutionMap(ctx, setToSlice(allInstIDSet))

	result := make([]models.OwnerAgentMonitor, 0, len(statsMap))
	for id, st := range statsMap {
		st.AttendedTickets = int64(len(attendedSets[id]))
		st.ReopenedTickets = int64(len(reopenedSets[id]))
		st.TransferRate = computeTransferRate(st.TransferredOutTickets, st.AttendedTickets)
		if resCount[id] > 0 {
			st.AvgResolutionSeconds = resSum[id] / resCount[id]
		}
		if len(agentInstSets[id]) > 0 {
			names := make([]string, 0, len(agentInstSets[id]))
			for instID := range agentInstSets[id] {
				if instName, ok := instMap[instID]; ok && strings.TrimSpace(instName) != "" {
					names = append(names, strings.TrimSpace(instName))
				}
			}
			sort.Strings(names)
			st.Institutions = names
		}
		if institutionID != nil &&
			st.AssignedTickets == 0 &&
			st.AttendedTickets == 0 &&
			st.ResolvedTickets == 0 &&
			st.ReopenedTickets == 0 &&
			st.TransferredOutTickets == 0 &&
			st.TransferredInTickets == 0 {
			continue
		}
		result = append(result, *st)
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].ResolvedTickets != result[j].ResolvedTickets {
			return result[i].ResolvedTickets > result[j].ResolvedTickets
		}
		return result[i].Name < result[j].Name
	})

	return result, nil
}

func (r *ownerRepository) GetAgentActivity(agentID primitive.ObjectID, from, to *time.Time, institutionID *primitive.ObjectID) (*models.OwnerAgentActivityResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	allMonitors, err := r.GetAgentsMonitoring(from, to, institutionID)
	if err != nil {
		return nil, err
	}

	var target *models.OwnerAgentMonitor
	for i := range allMonitors {
		if allMonitors[i].ID == agentID.Hex() {
			target = &allMonitors[i]
			break
		}
	}
	if target == nil {
		u, err := r.FindUserByID(agentID)
		if err != nil {
			return nil, err
		}
		target = &models.OwnerAgentMonitor{
			ID:             u.ID.Hex(),
			Name:           formatOwnerUserName(u, u.Username),
			Username:       u.Username,
			Role:           u.Role,
			Specialization: u.Specialization,
			IsActive:       u.IsActive,
			IsOnline:       isUserOnline(u, time.Now().UTC()),
			LastActivityAt: u.LastSeenAt,
		}
	}

	var instTicketIDs []primitive.ObjectID
	if institutionID != nil {
		instTicketIDs, err = r.fetchInstitutionTicketIDs(ctx, *institutionID)
		if err != nil {
			return nil, err
		}
	}

	artLoc := time.FixedZone("ART", -3*3600)
	activityTimestamps := make([]time.Time, 0, 128)
	dayAttended := make(map[string]map[primitive.ObjectID]struct{})
	dayResolved := make(map[string]map[primitive.ObjectID]struct{})
	dayTransferredOut := make(map[string]int64)
	addDayTicket := func(m map[string]map[primitive.ObjectID]struct{}, ts time.Time, tid primitive.ObjectID) {
		if ts.IsZero() {
			return
		}
		day := ts.In(artLoc).Format("2006-01-02")
		if m[day] == nil {
			m[day] = make(map[primitive.ObjectID]struct{})
		}
		m[day][tid] = struct{}{}
	}

	// Últimos tickets asignados o resueltos por el agente
	tBase := bson.M{
		"$or": []bson.M{
			{"assigned_to": agentID},
			{"resolved_by": agentID},
		},
	}
	if institutionID != nil {
		tBase["institution"] = *institutionID
	}
	tFilter := mergeDateFilter(tBase, "created_at", from, to)
	tCur, err := r.ticketsCol.Find(ctx, tFilter, options.Find().SetSort(bson.D{{Key: "updated_at", Value: -1}}).SetLimit(25))
	if err != nil {
		return nil, err
	}
	defer tCur.Close(ctx)

	var dbTickets []models.DBTicket
	_ = tCur.All(ctx, &dbTickets)
	for _, t := range dbTickets {
		if t.ResolvedBy != nil && *t.ResolvedBy == agentID && t.ResolvedAt != nil {
			activityTimestamps = append(activityTimestamps, *t.ResolvedAt)
			addDayTicket(dayResolved, *t.ResolvedAt, t.ID)
			addDayTicket(dayAttended, *t.ResolvedAt, t.ID)
		}
	}
	answeredSet, _ := r.getAnsweredTicketIDSet(ctx)
	recentTickets := r.buildTicketSummaries(ctx, dbTickets, answeredSet)

	// Eventos históricos del agente (hasta 500 para analítica real; top 40 para listado)
	eBase := bson.M{
		"event_type": bson.M{"$ne": "TRANSFER_CANCELLED"},
		"$or": []bson.M{
			{"actor_id": agentID},
			{"from_agent_id": agentID},
			{"to_agent_id": agentID},
			{"resolved_by_id": agentID},
		},
	}
	if institutionID != nil {
		if len(instTicketIDs) == 0 {
			eBase["ticket_id"] = primitive.NilObjectID
		} else {
			eBase["ticket_id"] = bson.M{"$in": instTicketIDs}
		}
	}
	eFilter := mergeDateFilter(eBase, "created_at", from, to)
	eCur, err := r.eventsCol.Find(ctx, eFilter, options.Find().SetSort(bson.D{{Key: "created_at", Value: -1}}).SetLimit(500))
	if err != nil {
		return nil, err
	}
	defer eCur.Close(ctx)

	var allEvents []models.TicketEvent
	_ = eCur.All(ctx, &allEvents)

	for _, ev := range allEvents {
		isAgentAction := ev.ActorID == agentID ||
			(ev.FromAgentID != nil && *ev.FromAgentID == agentID) ||
			(ev.ResolvedByID != nil && *ev.ResolvedByID == agentID)
		if isAgentAction {
			activityTimestamps = append(activityTimestamps, ev.CreatedAt)
		}

		switch ev.EventType {
		case models.EventTransferCompleted:
			fromID := ev.ActorID
			if ev.FromAgentID != nil {
				fromID = *ev.FromAgentID
			}
			if fromID == agentID {
				day := ev.CreatedAt.In(artLoc).Format("2006-01-02")
				dayTransferredOut[day]++
				addDayTicket(dayAttended, ev.CreatedAt, ev.TicketID)
			}
		case models.EventTicketResolved:
			if ev.ResolvedByID != nil && *ev.ResolvedByID == agentID {
				addDayTicket(dayResolved, ev.CreatedAt, ev.TicketID)
				addDayTicket(dayAttended, ev.CreatedAt, ev.TicketID)
			}
		case models.EventTicketAssigned, models.EventTicketMessageAgent:
			if ev.ActorID == agentID {
				addDayTicket(dayAttended, ev.CreatedAt, ev.TicketID)
			}
		}
	}

	// Mensajes reales enviados por el agente para enriquecer franja horaria e inactividad
	mBase := bson.M{
		"sender_id":         agentID.Hex(),
		"is_auto_generated": bson.M{"$ne": true},
	}
	if institutionID != nil {
		if len(instTicketIDs) == 0 {
			mBase["ticket_id"] = primitive.NilObjectID
		} else {
			mBase["ticket_id"] = bson.M{"$in": instTicketIDs}
		}
	}
	mFilter := mergeDateFilter(mBase, "sent_at", from, to)
	if mCur, err := r.messagesCol.Find(ctx, mFilter, options.Find().SetSort(bson.D{{Key: "sent_at", Value: -1}}).SetLimit(500)); err == nil {
		var msgs []models.DBMessage
		if err := mCur.All(ctx, &msgs); err == nil {
			for _, m := range msgs {
				activityTimestamps = append(activityTimestamps, m.SentAt)
				addDayTicket(dayAttended, m.SentAt, m.TicketID)
			}
		}
		mCur.Close(ctx)
	}

	dbEvents := allEvents
	if len(dbEvents) > 40 {
		dbEvents = dbEvents[:40]
	}

	userIDSet := make(map[primitive.ObjectID]struct{})
	for _, ev := range dbEvents {
		userIDSet[ev.ActorID] = struct{}{}
		if ev.FromAgentID != nil {
			userIDSet[*ev.FromAgentID] = struct{}{}
		}
		if ev.ToAgentID != nil {
			userIDSet[*ev.ToAgentID] = struct{}{}
		}
		if ev.ResolvedByID != nil {
			userIDSet[*ev.ResolvedByID] = struct{}{}
		}
	}
	userMap := r.fetchUserMap(ctx, setToSlice(userIDSet))

	recentEvents := make([]models.OwnerTicketEventView, 0, len(dbEvents))
	for _, ev := range dbEvents {
		var fromRef, toRef, resRef *models.OwnerAgentRef
		if ev.FromAgentID != nil {
			fromRef = makeAgentRef(*ev.FromAgentID, userMap[*ev.FromAgentID])
		}
		if ev.ToAgentID != nil {
			toRef = makeAgentRef(*ev.ToAgentID, userMap[*ev.ToAgentID])
		}
		if ev.ResolvedByID != nil {
			resRef = makeAgentRef(*ev.ResolvedByID, userMap[*ev.ResolvedByID])
		}
		recentEvents = append(recentEvents, models.OwnerTicketEventView{
			ID:                ev.ID.Hex(),
			EventType:         ev.EventType,
			ActorID:           ev.ActorID.Hex(),
			ActorName:         formatOwnerUserName(userMap[ev.ActorID], ev.ActorID.Hex()),
			ActorRole:         ev.ActorRole,
			FromAgent:         fromRef,
			ToAgent:           toRef,
			ResolvedBy:        resRef,
			FromState:         ev.FromState,
			ToState:           ev.ToState,
			Reason:            ev.Reason,
			ResolutionSeconds: ev.ResolutionSeconds,
			CreatedAt:         ev.CreatedAt,
		})
	}

	// Desempeño diario ordenado cronológicamente (máx. últimos 30 días activos)
	daySet := make(map[string]struct{})
	for d := range dayAttended {
		daySet[d] = struct{}{}
	}
	for d := range dayResolved {
		daySet[d] = struct{}{}
	}
	for d := range dayTransferredOut {
		daySet[d] = struct{}{}
	}
	days := make([]string, 0, len(daySet))
	for d := range daySet {
		days = append(days, d)
	}
	sort.Strings(days)
	if len(days) > 30 {
		days = days[len(days)-30:]
	}
	dailyPerf := make([]models.AgentDailyPerformance, 0, len(days))
	for _, d := range days {
		dailyPerf = append(dailyPerf, models.AgentDailyPerformance{
			Date:           d,
			Attended:       int64(len(dayAttended[d])),
			Resolved:       int64(len(dayResolved[d])),
			TransferredOut: dayTransferredOut[d],
		})
	}

	hourlyDist, timeSlots := buildAgentTimeDistribution(activityTimestamps, artLoc)
	now := time.Now().UTC()
	includeCurrentIdle := to == nil || !to.Before(now.Add(-5*time.Minute))
	inactivityPeriods, totalInactive, longestGap, currentIdle := buildAgentInactivityPeriods(
		activityTimestamps,
		target.LastActivityAt,
		now,
		includeCurrentIdle,
		1800,
	)

	return &models.OwnerAgentActivityResponse{
		Agent:              *target,
		RecentTickets:      recentTickets,
		RecentEvents:       recentEvents,
		DailyPerformance:   dailyPerf,
		HourlyDistribution: hourlyDist,
		TimeSlots:          timeSlots,
		InactivityPeriods:  inactivityPeriods,
		TotalInactiveSecs:  totalInactive,
		LongestGapSecs:     longestGap,
		CurrentIdleSecs:    currentIdle,
	}, nil
}

// --- CRUD de Usuarios ---

func (r *ownerRepository) ListUsers(page, limit int, role, search string) (*models.OwnerUserListResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 20
	}

	andClauses := []bson.M{activeUserFilter()}
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "owner":
		andClauses = append(andClauses, bson.M{"role": ownerRoleMatch()})
	case "agent", "admin":
		andClauses = append(andClauses, bson.M{"role": agentRoleMatch()})
	case "user":
		andClauses = append(andClauses, bson.M{"role": userRoleMatch()})
	}

	if q := strings.TrimSpace(search); q != "" {
		regex := bson.M{"$regex": regexp.QuoteMeta(q), "$options": "i"}
		andClauses = append(andClauses, bson.M{
			"$or": []bson.M{
				{"username": regex},
				{"first_name": regex},
				{"last_name": regex},
				{"identification_number": regex},
			},
		})
	}

	filter := bson.M{"$and": andClauses}
	total, err := r.usersCol.CountDocuments(ctx, filter)
	if err != nil {
		return nil, err
	}

	skip := int64((page - 1) * limit)
	cur, err := r.usersCol.Find(ctx, filter, options.Find().
		SetSort(bson.D{{Key: "_id", Value: -1}}).
		SetSkip(skip).
		SetLimit(int64(limit)))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var users []models.User
	if err := cur.All(ctx, &users); err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	items := make([]models.OwnerUserDTO, 0, len(users))
	for i := range users {
		items = append(items, toOwnerUserDTO(&users[i], now))
	}

	totalPages := int(math.Ceil(float64(total) / float64(limit)))
	if totalPages == 0 {
		totalPages = 1
	}

	return &models.OwnerUserListResponse{
		Items:      items,
		Total:      total,
		Page:       page,
		Limit:      limit,
		TotalPages: totalPages,
	}, nil
}

func (r *ownerRepository) FindUserByID(id primitive.ObjectID) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	var u models.User
	if err := r.usersCol.FindOne(ctx, bson.M{"_id": id}).Decode(&u); err != nil {
		return nil, err
	}
	return &u, nil
}

func (r *ownerRepository) FindActiveUserByUsername(username string) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	var u models.User
	filter := bson.M{
		"$and": []bson.M{
			activeUserFilter(),
			{"username": bson.M{"$regex": "^" + regexp.QuoteMeta(strings.TrimSpace(username)) + "$", "$options": "i"}},
		},
	}
	if err := r.usersCol.FindOne(ctx, filter).Decode(&u); err != nil {
		return nil, err
	}
	return &u, nil
}

func (r *ownerRepository) CountActiveOwners() (int64, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	filter := bson.M{
		"$and": []bson.M{
			activeUserFilter(),
			{"role": ownerRoleMatch()},
			{"enable": bson.M{"$ne": false}},
		},
	}
	return r.usersCol.CountDocuments(ctx, filter)
}

func nextUsersHSIID(ctx context.Context, col *mongo.Collection) int32 {
	var doc struct {
		ID int64 `bson:"id"`
	}
	err := col.FindOne(
		ctx,
		bson.M{"id": bson.M{"$type": []string{"int", "long"}}},
		options.FindOne().SetSort(bson.D{{Key: "id", Value: -1}}).SetProjection(bson.M{"id": 1}),
	).Decode(&doc)
	if err != nil || doc.ID < 0 || doc.ID >= math.MaxInt32-1 {
		return 1
	}
	return int32(doc.ID) + 1
}

func buildUsersHSIInsertDoc(user *models.User, hsiID int32, now time.Time) bson.M {
	var passwordVal any = nil
	if user.Password != nil {
		passwordVal = *user.Password
	}

	doc := bson.M{
		"_id":                   user.ID,
		"id":                    hsiID,
		"username":              user.Username,
		"first_name":            user.FirstName,
		"last_name":             user.LastName,
		"identification_number": user.DNI,
		"role":                  user.Role,
		"enable":                user.IsActive,
		"deleted":               false,
		"password":              passwordVal,
		"created_on":            now,
		"updated_on":            now,
		"created_at":            now,
		"updated_at":            now,
	}
	if strings.TrimSpace(user.MiddleNames) != "" {
		doc["middle_names"] = strings.TrimSpace(user.MiddleNames)
	}
	if strings.TrimSpace(user.Specialization) != "" {
		doc["specialization"] = strings.TrimSpace(user.Specialization)
	}
	return doc
}

func (r *ownerRepository) CreateUser(user *models.User) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	if user.ID.IsZero() {
		user.ID = primitive.NewObjectID()
	}
	hsiID := int32(user.HSIID)
	if hsiID <= 0 {
		hsiID = nextUsersHSIID(ctx, r.usersCol)
		user.HSIID = int(hsiID)
	}

	now := time.Now().UTC()
	user.CreatedOn = &now
	user.UpdatedOn = &now
	user.CreatedAt = &now
	user.UpdatedAt = &now
	user.Deleted = false

	doc := buildUsersHSIInsertDoc(user, hsiID, now)
	if _, err := r.usersCol.InsertOne(ctx, doc); err != nil {
		return nil, err
	}
	return user, nil
}

func buildUserUpdateDoc(setFields bson.M) bson.M {
	update := bson.M{"$set": setFields}
	if _, hasPwd := setFields["password"]; hasPwd {
		// Limpia el campo legado "Password" (mayúscula) para evitar que sobrescriba "password" al decodificar en login
		update["$unset"] = bson.M{"Password": ""}
	}
	return update
}

func (r *ownerRepository) UpdateUser(id primitive.ObjectID, setFields bson.M) (*models.User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	now := time.Now().UTC()
	setFields["updated_at"] = now
	setFields["updated_on"] = now
	update := buildUserUpdateDoc(setFields)
	if _, err := r.usersCol.UpdateOne(ctx, bson.M{"_id": id}, update); err != nil {
		return nil, err
	}
	return r.FindUserByID(id)
}

func (r *ownerRepository) SoftDeleteUser(id primitive.ObjectID) error {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	now := time.Now().UTC()
	update := bson.M{
		"$set": bson.M{
			"deleted":              true,
			"deleted_at":           now,
			"enable":               false,
			"is_online_forced_off": true,
			"updated_at":           now,
			"updated_on":           now,
		},
	}
	_, err := r.usersCol.UpdateOne(ctx, bson.M{"_id": id}, update)
	return err
}

// --- Estadísticas FAQ separadas 

func (r *ownerRepository) GetTicketsFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if limit < 1 || limit > 50 {
		limit = 20
	}

	match := mergeDateFilter(bson.M{}, "created_at", from, to)
	cur, err := r.ticketsCol.Find(ctx, match, options.Find().SetProjection(bson.M{
		"title":      1,
		"tags":       1,
		"created_at": 1,
	}))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var tickets []struct {
		Title     string        `bson:"title"`
		Tags      []interface{} `bson:"tags"`
		CreatedAt time.Time     `bson:"created_at"`
	}
	if err := cur.All(ctx, &tickets); err != nil {
		return nil, err
	}

	// Resolver nombres de etiquetas en lote (incluyendo referencias encadenadas y catálogo base)
	tagCatalog := r.fetchAllResolvedTags(ctx)

	type groupBucket struct {
		display   string
		count     int64
		originals map[string]struct{}
	}
	groups := make(map[string]*groupBucket)
	dayCounts := make(map[string]int64)
	tagCounts := make(map[string]int64)
	tagDisplay := make(map[string]string)
	var total int64
	var totalTicketsForTags int64

	for _, t := range tickets {
		totalTicketsForTags++
		resolvedTags := resolveTicketTagNames(nil, t.Tags, tagCatalog)
		if len(resolvedTags) == 0 {
			tagCounts["__none__"]++
			tagDisplay["__none__"] = "Sin etiqueta"
		} else {
			for _, name := range resolvedTags {
				tKey := strings.ToLower(name)
				tagCounts[tKey]++
				if _, ok := tagDisplay[tKey]; !ok {
					tagDisplay[tKey] = name
				}
			}
		}

		raw := strings.TrimSpace(t.Title)
		key := normalizeStatQuestion(raw)
		if key == "" {
			continue
		}
		total++
		dayCounts[t.CreatedAt.UTC().Format("2006-01-02")]++

		b, ok := groups[key]
		if !ok {
			b = &groupBucket{
				display:   raw,
				originals: make(map[string]struct{}),
			}
			groups[key] = b
		}
		b.count++
		if len(b.originals) < 10 {
			b.originals[raw] = struct{}{}
		}
	}

	tagRanking := make([]models.TagStatItem, 0, len(tagCounts))
	for tKey, cnt := range tagCounts {
		pct := 0.0
		if totalTicketsForTags > 0 {
			pct = math.Round((float64(cnt)/float64(totalTicketsForTags))*10000) / 100
		}
		tagRanking = append(tagRanking, models.TagStatItem{
			Tag:        tagDisplay[tKey],
			Count:      cnt,
			Percentage: pct,
		})
	}
	sort.Slice(tagRanking, func(i, j int) bool {
		if tagRanking[i].Count != tagRanking[j].Count {
			return tagRanking[i].Count > tagRanking[j].Count
		}
		if tagRanking[i].Tag == "Sin etiqueta" {
			return false
		}
		if tagRanking[j].Tag == "Sin etiqueta" {
			return true
		}
		return tagRanking[i].Tag < tagRanking[j].Tag
	})

	ranking := make([]models.FaqFrequencyItem, 0, len(groups))
	for k, b := range groups {
		pct := 0.0
		if total > 0 {
			pct = math.Round((float64(b.count)/float64(total))*10000) / 100
		}
		originals := make([]string, 0, len(b.originals))
		for orig := range b.originals {
			originals = append(originals, orig)
		}
		sort.Strings(originals)
		ranking = append(ranking, models.FaqFrequencyItem{
			Key:               k,
			DisplayQuestion:   b.display,
			Count:             b.count,
			Percentage:        pct,
			TicketsGenerated:  b.count,
			OriginalQuestions: originals,
		})
	}
	sort.Slice(ranking, func(i, j int) bool {
		if ranking[i].Count != ranking[j].Count {
			return ranking[i].Count > ranking[j].Count
		}
		return ranking[i].DisplayQuestion < ranking[j].DisplayQuestion
	})
	if len(ranking) > limit {
		ranking = ranking[:limit]
	}

	evolution := make([]models.DailyCount, 0, len(dayCounts))
	for d, c := range dayCounts {
		evolution = append(evolution, models.DailyCount{Date: d, Count: c})
	}
	sort.Slice(evolution, func(i, j int) bool { return evolution[i].Date < evolution[j].Date })

	return &models.OwnerFaqStatsResponse{
		Source:         "tickets_chat",
		Period:         period,
		From:           from,
		To:             to,
		TotalQueries:   total,
		UniqueGroups:   len(groups),
		Ranking:        ranking,
		EvolutionByDay: evolution,
		TagRanking:     tagRanking,
	}, nil
}

func (r *ownerRepository) GetChatbotFaqStats(period string, from, to *time.Time, limit int) (*models.OwnerFaqStatsResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownerQueryTimeout)
	defer cancel()

	if limit < 1 || limit > 50 {
		limit = 20
	}

	match := mergeDateFilter(bson.M{}, "created_at", from, to)
	cur, err := r.chatbotCol.Find(ctx, match)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var interactions []models.ChatbotInteraction
	if err := cur.All(ctx, &interactions); err != nil {
		return nil, err
	}

	type groupBucket struct {
		display   string
		category  string
		count     int64
		resolved  int64
		escalated int64
		originals map[string]struct{}
	}
	groups := make(map[string]*groupBucket)
	dayCounts := make(map[string]int64)
	var total int64

	for _, inter := range interactions {
		raw := strings.TrimSpace(inter.RawQuestion)
		var key, display string
		if inter.MatchedFaqID != nil && inter.MatchedFaqQuestion != "" {
			key = "faq:" + inter.MatchedFaqID.Hex()
			display = inter.MatchedFaqQuestion
		} else {
			key = normalizeStatQuestion(inter.NormalizedQuestion)
			if key == "" {
				key = normalizeStatQuestion(raw)
			}
			display = raw
		}
		if key == "" {
			continue
		}

		total++
		dayCounts[inter.CreatedAt.UTC().Format("2006-01-02")]++

		b, ok := groups[key]
		if !ok {
			b = &groupBucket{
				display:   display,
				category:  inter.MatchedLabel,
				originals: make(map[string]struct{}),
			}
			groups[key] = b
		}
		b.count++
		if inter.Resolved {
			b.resolved++
		}
		if inter.EscalatedToTicket {
			b.escalated++
		}
		if b.category == "" && inter.MatchedLabel != "" {
			b.category = inter.MatchedLabel
		}
		if raw != "" && len(b.originals) < 10 {
			b.originals[raw] = struct{}{}
		}
	}

	ranking := make([]models.FaqFrequencyItem, 0, len(groups))
	for k, b := range groups {
		pct := 0.0
		if total > 0 {
			pct = math.Round((float64(b.count)/float64(total))*10000) / 100
		}
		originals := make([]string, 0, len(b.originals))
		for orig := range b.originals {
			originals = append(originals, orig)
		}
		sort.Strings(originals)
		ranking = append(ranking, models.FaqFrequencyItem{
			Key:               k,
			DisplayQuestion:   b.display,
			Category:          b.category,
			Count:             b.count,
			Percentage:        pct,
			ResolvedCount:     b.resolved,
			EscalatedCount:    b.escalated,
			OriginalQuestions: originals,
		})
	}
	sort.Slice(ranking, func(i, j int) bool {
		if ranking[i].Count != ranking[j].Count {
			return ranking[i].Count > ranking[j].Count
		}
		return ranking[i].DisplayQuestion < ranking[j].DisplayQuestion
	})
	if len(ranking) > limit {
		ranking = ranking[:limit]
	}

	evolution := make([]models.DailyCount, 0, len(dayCounts))
	for d, c := range dayCounts {
		evolution = append(evolution, models.DailyCount{Date: d, Count: c})
	}
	sort.Slice(evolution, func(i, j int) bool { return evolution[i].Date < evolution[j].Date })

	return &models.OwnerFaqStatsResponse{
		Source:         "static_chatbot",
		Period:         period,
		From:           from,
		To:             to,
		TotalQueries:   total,
		UniqueGroups:   len(groups),
		Ranking:        ranking,
		EvolutionByDay: evolution,
	}, nil
}

// --- Helpers internos ---

func (r *ownerRepository) fetchAllActiveAgents(ctx context.Context) []models.User {
	filter := bson.M{
		"$and": []bson.M{
			activeUserFilter(),
			{"role": agentRoleMatch()},
		},
	}
	cur, err := r.usersCol.Find(ctx, filter)
	if err != nil {
		return nil
	}
	defer cur.Close(ctx)

	var agents []models.User
	_ = cur.All(ctx, &agents)
	return agents
}

func (r *ownerRepository) fetchUserMap(ctx context.Context, ids []primitive.ObjectID) map[primitive.ObjectID]*models.User {
	res := make(map[primitive.ObjectID]*models.User, len(ids))
	if len(ids) == 0 {
		return res
	}
	cur, err := r.usersCol.Find(ctx, bson.M{"_id": bson.M{"$in": ids}})
	if err != nil {
		return res
	}
	defer cur.Close(ctx)

	var users []models.User
	if err := cur.All(ctx, &users); err == nil {
		for i := range users {
			u := users[i]
			res[u.ID] = &u
		}
	}
	return res
}

func (r *ownerRepository) fetchInstitutionMap(ctx context.Context, ids []primitive.ObjectID) map[primitive.ObjectID]string {
	res := make(map[primitive.ObjectID]string, len(ids))
	if len(ids) == 0 {
		return res
	}
	cur, err := r.institutionsCol.Find(ctx, bson.M{"_id": bson.M{"$in": ids}})
	if err != nil {
		return res
	}
	defer cur.Close(ctx)

	var insts []models.DBInstitution
	if err := cur.All(ctx, &insts); err == nil {
		for _, inst := range insts {
			res[inst.ID] = inst.Name
		}
	}
	return res
}

func (r *ownerRepository) fetchTicketMap(ctx context.Context, ids []primitive.ObjectID) map[primitive.ObjectID]*models.DBTicket {
	res := make(map[primitive.ObjectID]*models.DBTicket, len(ids))
	if len(ids) == 0 {
		return res
	}
	cur, err := r.ticketsCol.Find(ctx, bson.M{"_id": bson.M{"$in": ids}})
	if err != nil {
		return res
	}
	defer cur.Close(ctx)

	var tickets []models.DBTicket
	if err := cur.All(ctx, &tickets); err == nil {
		for i := range tickets {
			t := tickets[i]
			res[t.ID] = &t
		}
	}
	return res
}

func (r *ownerRepository) fetchAllResolvedTags(ctx context.Context) map[primitive.ObjectID]string {
	rawMap := make(map[primitive.ObjectID]string, len(ownerDefaultTagIDToName)+16)
	for id, name := range ownerDefaultTagIDToName {
		rawMap[id] = name
	}

	cur, err := r.tagsCol.Find(ctx, bson.M{})
	if err == nil {
		defer cur.Close(ctx)
		var docs []bson.M
		if err := cur.All(ctx, &docs); err == nil {
			for _, doc := range docs {
				id, ok := doc["_id"].(primitive.ObjectID)
				if !ok {
					continue
				}
				name := extractTagNameFromDoc(doc)
				if name != "" {
					rawMap[id] = name
				}
			}
		}
	}

	return resolveChainedTagMap(rawMap)
}

func extractTagNameFromDoc(doc bson.M) string {
	for _, key := range []string{"name", "Name", "label", "tag", "title"} {
		if s, ok := doc[key].(string); ok {
			if trimmed := strings.TrimSpace(s); trimmed != "" {
				return trimmed
			}
		}
	}
	return ""
}

func resolveChainedTagMap(rawMap map[primitive.ObjectID]string) map[primitive.ObjectID]string {
	resolved := make(map[primitive.ObjectID]string, len(rawMap))
	for id, rawName := range rawMap {
		current := strings.TrimSpace(rawName)
		for depth := 0; depth < 5; depth++ {
			nextID, err := primitive.ObjectIDFromHex(current)
			if err != nil {
				break
			}
			nextName, exists := rawMap[nextID]
			if !exists || strings.TrimSpace(nextName) == "" || strings.EqualFold(nextName, current) {
				break
			}
			current = strings.TrimSpace(nextName)
		}
		if _, err := primitive.ObjectIDFromHex(current); err != nil && current != "" {
			resolved[id] = current
		}
	}
	return resolved
}

func (r *ownerRepository) fetchRawTicketTagsMap(ctx context.Context, ticketIDs []primitive.ObjectID) map[primitive.ObjectID][]interface{} {
	res := make(map[primitive.ObjectID][]interface{}, len(ticketIDs))
	if len(ticketIDs) == 0 {
		return res
	}
	cur, err := r.ticketsCol.Find(
		ctx,
		bson.M{"_id": bson.M{"$in": ticketIDs}},
		options.Find().SetProjection(bson.M{"tags": 1}),
	)
	if err != nil {
		return res
	}
	defer cur.Close(ctx)

	var docs []struct {
		ID   primitive.ObjectID `bson:"_id"`
		Tags []interface{}      `bson:"tags"`
	}
	if err := cur.All(ctx, &docs); err == nil {
		for _, d := range docs {
			res[d.ID] = d.Tags
		}
	}
	return res
}

func resolveTicketTagNames(objIDs []primitive.ObjectID, rawValues []interface{}, catalog map[primitive.ObjectID]string) []string {
	out := make([]string, 0, len(objIDs)+len(rawValues))
	seen := make(map[string]struct{})

	addName := func(raw string) {
		name := strings.TrimSpace(raw)
		if name == "" {
			return
		}
		if oid, err := primitive.ObjectIDFromHex(name); err == nil {
			if mapped, ok := catalog[oid]; ok && mapped != "" {
				name = mapped
			} else {
				return
			}
		}
		key := strings.ToLower(name)
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		out = append(out, name)
	}

	if len(rawValues) > 0 {
		for _, v := range rawValues {
			switch tv := v.(type) {
			case primitive.ObjectID:
				if mapped, ok := catalog[tv]; ok {
					addName(mapped)
				}
			case string:
				addName(tv)
			}
		}
	} else {
		for _, tid := range objIDs {
			if mapped, ok := catalog[tid]; ok {
				addName(mapped)
			}
		}
	}
	return out
}

func matchTagFilterValues(catalog map[primitive.ObjectID]string, tagFilter string) []interface{} {
	target := strings.TrimSpace(tagFilter)
	if target == "" {
		return nil
	}
	vals := make([]interface{}, 0, 8)
	seenHex := make(map[string]struct{})

	addOID := func(oid primitive.ObjectID) {
		hex := oid.Hex()
		if _, ok := seenHex[hex]; ok {
			return
		}
		seenHex[hex] = struct{}{}
		vals = append(vals, oid, hex)
	}

	if oid, err := primitive.ObjectIDFromHex(target); err == nil {
		addOID(oid)
		if resolvedName, ok := catalog[oid]; ok {
			target = resolvedName
		}
	}

	vals = append(vals, target)
	for id, name := range catalog {
		if strings.EqualFold(name, target) {
			addOID(id)
		}
	}
	return vals
}

func searchTagValuesByQuery(catalog map[primitive.ObjectID]string, query string) []interface{} {
	qLower := strings.ToLower(strings.TrimSpace(query))
	if qLower == "" {
		return nil
	}
	vals := make([]interface{}, 0, 8)
	for id, name := range catalog {
		if strings.Contains(strings.ToLower(name), qLower) {
			vals = append(vals, id, id.Hex(), name)
		}
	}
	return vals
}

func (r *ownerRepository) searchUserIDs(ctx context.Context, regex bson.M) []primitive.ObjectID {
	cur, err := r.usersCol.Find(ctx, bson.M{
		"$or": []bson.M{
			{"username": regex},
			{"first_name": regex},
			{"last_name": regex},
		},
	}, options.Find().SetProjection(bson.M{"_id": 1}).SetLimit(200))
	if err != nil {
		return nil
	}
	defer cur.Close(ctx)

	var docs []struct {
		ID primitive.ObjectID `bson:"_id"`
	}
	_ = cur.All(ctx, &docs)
	out := make([]primitive.ObjectID, 0, len(docs))
	for _, d := range docs {
		out = append(out, d.ID)
	}
	return out
}

func (r *ownerRepository) searchInstitutionIDs(ctx context.Context, regex bson.M) []primitive.ObjectID {
	cur, err := r.institutionsCol.Find(ctx, bson.M{"name": regex}, options.Find().SetProjection(bson.M{"_id": 1}).SetLimit(100))
	if err != nil {
		return nil
	}
	defer cur.Close(ctx)

	var docs []struct {
		ID primitive.ObjectID `bson:"_id"`
	}
	_ = cur.All(ctx, &docs)
	out := make([]primitive.ObjectID, 0, len(docs))
	for _, d := range docs {
		out = append(out, d.ID)
	}
	return out
}

func (r *ownerRepository) searchTagIDs(ctx context.Context, regex bson.M) []primitive.ObjectID {
	cur, err := r.tagsCol.Find(ctx, bson.M{"name": regex}, options.Find().SetProjection(bson.M{"_id": 1}).SetLimit(100))
	if err != nil {
		return nil
	}
	defer cur.Close(ctx)

	var docs []struct {
		ID primitive.ObjectID `bson:"_id"`
	}
	_ = cur.All(ctx, &docs)
	out := make([]primitive.ObjectID, 0, len(docs))
	for _, d := range docs {
		out = append(out, d.ID)
	}
	return out
}

func toOwnerUserDTO(u *models.User, now time.Time) models.OwnerUserDTO {
	createdAt := u.ID.Timestamp()
	if u.CreatedAt != nil && !u.CreatedAt.IsZero() {
		createdAt = *u.CreatedAt
	} else if u.CreatedOn != nil && !u.CreatedOn.IsZero() {
		createdAt = *u.CreatedOn
	}
	return models.OwnerUserDTO{
		ID:             u.ID.Hex(),
		Username:       u.Username,
		FirstName:      u.FirstName,
		LastName:       u.LastName,
		FullName:       formatOwnerUserName(u, u.Username),
		Role:           u.Role,
		DNI:            u.DNI,
		Specialization: u.Specialization,
		HasPassword:    u.Password != nil && strings.TrimSpace(*u.Password) != "",
		IsActive:       u.IsActive,
		IsOnline:       isUserOnline(u, now),
		LastSeenAt:     u.LastSeenAt,
		CreatedAt:      createdAt,
	}
}

func makeAgentRef(id primitive.ObjectID, u *models.User) *models.OwnerAgentRef {
	return &models.OwnerAgentRef{
		ID:       id.Hex(),
		Name:     formatOwnerUserName(u, id.Hex()),
		Username: safeUsername(u),
	}
}

func safeUsername(u *models.User) string {
	if u == nil {
		return ""
	}
	return u.Username
}

func setToSlice(set map[primitive.ObjectID]struct{}) []primitive.ObjectID {
	out := make([]primitive.ObjectID, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	return out
}

func normalizeStatQuestion(text string) string {
	decomposed := norm.NFD.String(strings.ToLower(strings.TrimSpace(text)))
	var b strings.Builder
	b.Grow(len(decomposed))
	for _, r := range decomposed {
		if unicode.Is(unicode.Mn, r) {
			continue
		}
		if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsSpace(r) {
			b.WriteRune(r)
		} else {
			b.WriteRune(' ')
		}
	}
	return strings.Join(strings.Fields(b.String()), " ")
}