package handlers

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	defaultMaxUploadMB    = 25
	defaultRetentionHours = 72
	cleanupSweepInterval  = 30 * time.Minute
	attachmentURLPrefix   = "/api/attachments/"
)

var allowedExtensions = map[string]string{
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".png":  "image/png",
	".webp": "image/webp",
	".gif":  "image/gif",
	".mp4":  "video/mp4",
	".webm": "video/webm",
	".mov":  "video/quicktime",
	".mp3":  "audio/mpeg",
	".pdf":  "application/pdf",
	".doc":  "application/msword",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xls":  "application/vnd.ms-excel",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".txt":  "text/plain; charset=utf-8",
	".csv":  "text/csv; charset=utf-8",
}

var unsafeFilenameChars = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

type AttachmentHandler struct {
	attachmentsCol *mongo.Collection
	ticketsCol     *mongo.Collection
	messagesCol    *mongo.Collection
	uploadDir      string
	maxBytes       int64
	retention      time.Duration
}

func NewAttachmentHandler(db *mongo.Database, uploadDir string) *AttachmentHandler {
	dir := strings.TrimSpace(uploadDir)
	if dir == "" {
		dir = "./uploads"
	}
	_ = os.MkdirAll(dir, 0o750)

	maxMB := defaultMaxUploadMB
	if raw := strings.TrimSpace(os.Getenv("MAX_UPLOAD_MB")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 && parsed <= 100 {
			maxMB = parsed
		}
	}

	retentionHours := defaultRetentionHours
	if raw := strings.TrimSpace(os.Getenv("ATTACHMENT_RETENTION_HOURS")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed >= 0 {
			retentionHours = parsed
		}
	}

	return &AttachmentHandler{
		attachmentsCol: db.Collection("Attachments"),
		ticketsCol:     db.Collection("Tickets"),
		messagesCol:    db.Collection("Messages"),
		uploadDir:      dir,
		maxBytes:       int64(maxMB) << 20,
		retention:      time.Duration(retentionHours) * time.Hour,
	}
}

// POST /api/attachments
func (h *AttachmentHandler) Upload(c *gin.Context) {
	userObjID, _, ok := extractAuthUser(c)
	if !ok {
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, h.maxBytes+(1<<20))

	mr, err := c.Request.MultipartReader()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Solicitud multipart inválida"})
		return
	}

	var filePart *multipart.Part
	for {
		part, nextErr := mr.NextPart()
		if errors.Is(nextErr, io.EOF) {
			break
		}
		if nextErr != nil {
			var maxBytesErr *http.MaxBytesError
			if errors.As(nextErr, &maxBytesErr) {
				c.JSON(http.StatusRequestEntityTooLarge, gin.H{
					"error": fmt.Sprintf("El archivo supera el límite permitido (%d MB)", h.maxBytes>>20),
				})
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"error": "Error leyendo la solicitud multipart"})
			return
		}
		if part.FormName() == "file" {
			filePart = part
			break
		}
		_ = part.Close()
	}

	if filePart == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Archivo faltante en el campo 'file'"})
		return
	}
	defer filePart.Close()

	originalName := filePart.FileName()
	ext := strings.ToLower(filepath.Ext(originalName))
	expectedMime, allowed := allowedExtensions[ext]
	if !allowed {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Formato no permitido. Usá imágenes, videos (MP4/WEBM/MOV), audio (MP3), PDF, Word, Excel o TXT.",
		})
		return
	}

	sniffBuf := make([]byte, 512)
	n, readErr := io.ReadFull(filePart, sniffBuf)
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		var maxBytesErr *http.MaxBytesError
		if errors.As(readErr, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{
				"error": fmt.Sprintf("El archivo supera el límite permitido (%d MB)", h.maxBytes>>20),
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo leer el archivo"})
		return
	}
	if n == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "El archivo está vacío"})
		return
	}

	detectedMime := http.DetectContentType(sniffBuf[:n])
	if strings.HasPrefix(detectedMime, "text/html") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Contenido de archivo no permitido"})
		return
	}

	attID := primitive.NewObjectID()
	storedName := attID.Hex() + ext
	destPath := filepath.Join(h.uploadDir, storedName)

	dst, err := os.OpenFile(destPath, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o640)
	if err != nil {
		log.Printf("Error creando archivo en %s: %v", destPath, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo guardar el archivo en el servidor"})
		return
	}

	written := int64(0)
	nw, writeErr := dst.Write(sniffBuf[:n])
	if writeErr != nil {
		_ = dst.Close()
		_ = os.Remove(destPath)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error escribiendo el archivo"})
		return
	}
	written += int64(nw)

	var copyErr error
	if readErr == nil {
		var copied int64
		copied, copyErr = io.Copy(dst, io.LimitReader(filePart, h.maxBytes-written+1))
		written += copied
	}
	closeErr := dst.Close()

	if written > h.maxBytes {
		_ = os.Remove(destPath)
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{
			"error": fmt.Sprintf("El archivo supera el límite permitido (%d MB)", h.maxBytes>>20),
		})
		return
	}
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(destPath)
		var maxBytesErr *http.MaxBytesError
		if errors.As(copyErr, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{
				"error": fmt.Sprintf("El archivo supera el límite permitido (%d MB)", h.maxBytes>>20),
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error escribiendo el archivo"})
		return
	}

	safeName := sanitizeAttachmentName(originalName, ext)
	doc := &models.DBAttachment{
		ID:          attID,
		FileName:    safeName,
		StoredName:  storedName,
		ContentType: expectedMime,
		Size:        written,
		UploadedBy:  userObjID,
		CreatedAt:   time.Now().UTC(),
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := h.attachmentsCol.InsertOne(ctx, doc); err != nil {
		_ = os.Remove(destPath)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error registrando metadatos del adjunto"})
		return
	}

	c.JSON(http.StatusCreated, models.APIAttachment{
		ID:          attID.Hex(),
		URL:         fmt.Sprintf("%s%s/%s", attachmentURLPrefix, attID.Hex(), safeName),
		FileName:    safeName,
		ContentType: expectedMime,
		Size:        written,
	})
}

// GET /api/attachments/:id y GET /api/attachments/:id/:filename
func (h *AttachmentHandler) Serve(c *gin.Context) {
	attID, err := primitive.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ID de adjunto inválido"})
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var att models.DBAttachment
	if err := h.attachmentsCol.FindOne(ctx, bson.M{"_id": attID}).Decode(&att); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Archivo no encontrado"})
		return
	}

	if att.PurgedAt != nil {
		c.JSON(http.StatusGone, gin.H{
			"error":  "Archivo eliminado automáticamente tras cumplirse las 72 horas desde la resolución del ticket",
			"purged": true,
		})
		return
	}

	fullPath := filepath.Join(h.uploadDir, filepath.Base(att.StoredName))
	f, err := os.Open(fullPath)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Archivo no disponible en disco"})
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo leer el archivo"})
		return
	}

	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Type", att.ContentType)
	c.Header("Cache-Control", "private, max-age=3600")
	c.Header("Content-Disposition", fmt.Sprintf(`inline; filename="%s"`, att.FileName))

	http.ServeContent(c.Writer, c.Request, att.FileName, stat.ModTime(), f)
}

// StartCleanupWorker ejecuta la purga automática de adjuntos de tickets resueltos >= 72h
// y limpia archivos huérfanos que nunca fueron vinculados a ningún ticket ni mensaje.
func (h *AttachmentHandler) StartCleanupWorker(ctx context.Context) {
	log.Printf("Worker de limpieza de adjuntos iniciado (retención: %v, intervalo: %v)", h.retention, cleanupSweepInterval)

	go func() {
		select {
		case <-time.After(15 * time.Second):
			h.RunCleanupOnce()
		case <-ctx.Done():
			return
		}

		ticker := time.NewTicker(cleanupSweepInterval)
		defer ticker.Stop()

		for {
			select {
			case <-ticker.C:
				h.RunCleanupOnce()
			case <-ctx.Done():
				return
			}
		}
	}()
}

func (h *AttachmentHandler) RunCleanupOnce() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC()
	cutoff := now.Add(-h.retention)

	resolvedID, err1 := primitive.ObjectIDFromHex("6a20234c2660243a1e9df8a6")
	closedID, err2 := primitive.ObjectIDFromHex("6a20234c2660243a1e9df8a7")
	if err1 != nil || err2 != nil {
		return
	}

	// 1. Buscar tickets actualmente resueltos/cerrados cuyo cierre superó las 72 horas
	ticketFilter := bson.M{
		"state_id": bson.M{"$in": []primitive.ObjectID{resolvedID, closedID}},
		"$or": []bson.M{
			{"resolved_at": bson.M{"$lte": cutoff}},
			{"resolved_at": nil, "closed_at": bson.M{"$lte": cutoff}},
			{"resolved_at": nil, "closed_at": nil, "updated_at": bson.M{"$lte": cutoff}},
		},
	}

	tCur, err := h.ticketsCol.Find(ctx, ticketFilter, options.Find().SetProjection(bson.M{
		"_id":         1,
		"attachments": 1,
	}))
	if err != nil {
		log.Printf("Error buscando tickets resueltos para limpieza de adjuntos: %v", err)
		return
	}

	var expiredTickets []struct {
		ID          primitive.ObjectID `bson:"_id"`
		Attachments []string           `bson:"attachments"`
	}
	if err := tCur.All(ctx, &expiredTickets); err != nil {
		tCur.Close(ctx)
		return
	}
	tCur.Close(ctx)

	targetIDSet := make(map[primitive.ObjectID]struct{})
	ticketIDs := make([]primitive.ObjectID, 0, len(expiredTickets))

	for _, t := range expiredTickets {
		ticketIDs = append(ticketIDs, t.ID)
		for _, rawURL := range t.Attachments {
			if id, ok := parseAttachmentObjectID(rawURL); ok {
				targetIDSet[id] = struct{}{}
			}
		}
	}

	if len(ticketIDs) > 0 {
		mCur, err := h.messagesCol.Find(ctx, bson.M{
			"ticket_id":   bson.M{"$in": ticketIDs},
			"attachments": bson.M{"$exists": true, "$ne": bson.A{}},
		}, options.Find().SetProjection(bson.M{"attachments": 1}))
		if err == nil {
			var msgs []struct {
				Attachments []string `bson:"attachments"`
			}
			if err := mCur.All(ctx, &msgs); err == nil {
				for _, m := range msgs {
					for _, rawURL := range m.Attachments {
						if id, ok := parseAttachmentObjectID(rawURL); ok {
							targetIDSet[id] = struct{}{}
						}
					}
				}
			}
			mCur.Close(ctx)
		}
	}

	if len(targetIDSet) > 0 {
		ids := make([]primitive.ObjectID, 0, len(targetIDSet))
		for id := range targetIDSet {
			ids = append(ids, id)
		}
		purgedCount := h.purgeAttachmentsByIDs(ctx, ids, now)
		if purgedCount > 0 {
			log.Printf("Limpieza automática de adjuntos: %d archivo(s) eliminado(s) de tickets resueltos (>%v)", purgedCount, h.retention)
		}
	}

	// 2. Limpiar archivos huérfanos (subidos hace >= 72h pero nunca enviados en ningún ticket ni mensaje)
	orphanCur, err := h.attachmentsCol.Find(ctx, bson.M{
		"created_at": bson.M{"$lte": cutoff},
		"$or": []bson.M{
			{"purged_at": bson.M{"$exists": false}},
			{"purged_at": nil},
		},
	}, options.Find().SetLimit(200))
	if err != nil {
		return
	}
	defer orphanCur.Close(ctx)

	var candidates []models.DBAttachment
	if err := orphanCur.All(ctx, &candidates); err != nil {
		return
	}

	var orphanIDs []primitive.ObjectID
	for _, att := range candidates {
		prefixRegex := bson.M{"$regex": "^" + regexp.QuoteMeta(attachmentURLPrefix+att.ID.Hex()+"/")}
		inTickets, _ := h.ticketsCol.CountDocuments(ctx, bson.M{"attachments": prefixRegex})
		if inTickets > 0 {
			continue
		}
		inMessages, _ := h.messagesCol.CountDocuments(ctx, bson.M{"attachments": prefixRegex})
		if inMessages > 0 {
			continue
		}
		orphanIDs = append(orphanIDs, att.ID)
	}

	if len(orphanIDs) > 0 {
		purgedOrphans := h.purgeAttachmentsByIDs(ctx, orphanIDs, now)
		if purgedOrphans > 0 {
			log.Printf("Limpieza automática de adjuntos huérfanos: %d archivo(s) eliminado(s)", purgedOrphans)
		}
	}
}

func (h *AttachmentHandler) purgeAttachmentsByIDs(ctx context.Context, ids []primitive.ObjectID, now time.Time) int {
	cur, err := h.attachmentsCol.Find(ctx, bson.M{
		"_id": bson.M{"$in": ids},
		"$or": []bson.M{
			{"purged_at": bson.M{"$exists": false}},
			{"purged_at": nil},
		},
	})
	if err != nil {
		return 0
	}
	defer cur.Close(ctx)

	var toPurge []models.DBAttachment
	if err := cur.All(ctx, &toPurge); err != nil {
		return 0
	}

	count := 0
	for _, att := range toPurge {
		fullPath := filepath.Join(h.uploadDir, filepath.Base(att.StoredName))
		if err := os.Remove(fullPath); err != nil && !os.IsNotExist(err) {
			log.Printf("No se pudo eliminar archivo %s: %v", fullPath, err)
			continue
		}
		_, _ = h.attachmentsCol.UpdateOne(
			ctx,
			bson.M{"_id": att.ID},
			bson.M{"$set": bson.M{"purged_at": now}},
		)
		count++
	}
	return count
}

func parseAttachmentObjectID(rawURL string) (primitive.ObjectID, bool) {
	if !strings.HasPrefix(rawURL, attachmentURLPrefix) {
		return primitive.NilObjectID, false
	}
	rest := strings.TrimPrefix(rawURL, attachmentURLPrefix)
	hexID := strings.SplitN(rest, "/", 2)[0]
	id, err := primitive.ObjectIDFromHex(hexID)
	return id, err == nil
}

func sanitizeAttachmentName(original, ext string) string {
	base := strings.TrimSuffix(filepath.Base(original), filepath.Ext(original))
	clean := strings.Trim(unsafeFilenameChars.ReplaceAllString(base, "_"), "._-")
	if clean == "" {
		clean = "archivo"
	}
	if len(clean) > 80 {
		clean = clean[:80]
	}
	return clean + ext
}