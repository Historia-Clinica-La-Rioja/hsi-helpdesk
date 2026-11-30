package handlers

import (
	"log"
	"net/http"
	"strings"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"github.com/gin-gonic/gin"
)

type UpsertFaqRequest struct {
	Label     string   `json:"label" binding:"required"`
	Questions string   `json:"questions" binding:"required"`
	Answers   string   `json:"answers" binding:"required"`
	IsActive  *bool    `json:"is_active"`
	Tags      []string `json:"tags"`
}

type FaqHandler struct {
	repo repositories.FaqRepository
}

func NewFaqHandler(repo repositories.FaqRepository) *FaqHandler {
	return &FaqHandler{
		repo: repo,
	}
}

func (h *FaqHandler) GetFaqs(c *gin.Context) {
	faqs, err := h.repo.GetActiveFaqs()
	if err != nil {
		log.Printf("Error obteniendo FAQs: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error obteniendo FAQs"})
		return
	}
	if faqs == nil {
		faqs = []models.Faq{}
	}
	c.JSON(http.StatusOK, faqs)
}

func (h *FaqHandler) CreateFaq(c *gin.Context) {
	var req UpsertFaqRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos de FAQ inválidos o incompletos"})
		return
	}

	faq, ok := buildFaqFromRequest(req, true)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Categoría, pregunta y respuesta son obligatorias"})
		return
	}

	if err := h.repo.Create(&faq); err != nil {
		log.Printf("Error creando FAQ: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo crear la FAQ"})
		return
	}

	c.JSON(http.StatusCreated, faq)
}

func (h *FaqHandler) UpdateFaq(c *gin.Context) {
	id, ok := parseObjectIDParam(c, "id", "ID de FAQ inválido")
	if !ok {
		return
	}

	var req UpsertFaqRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos de FAQ inválidos o incompletos"})
		return
	}

	faq, valid := buildFaqFromRequest(req, false)
	if !valid {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Categoría, pregunta y respuesta son obligatorias"})
		return
	}
	faq.ID = id

	if err := h.repo.Update(&faq); err != nil {
		log.Printf("Error actualizando FAQ %s: %v", id.Hex(), err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo actualizar la FAQ"})
		return
	}

	c.JSON(http.StatusOK, faq)
}

// --- Helpers internos ---

func buildFaqFromRequest(req UpsertFaqRequest, forceActive bool) (models.Faq, bool) {
	label := strings.TrimSpace(req.Label)
	questions := strings.TrimSpace(req.Questions)
	answers := strings.TrimSpace(req.Answers)
	if label == "" || questions == "" || answers == "" {
		return models.Faq{}, false
	}

	isActive := true
	if !forceActive && req.IsActive != nil {
		isActive = *req.IsActive
	}

	return models.Faq{
		Label:     label,
		Questions: questions,
		Answers:   answers,
		IsActive:  isActive,
		Tags:      sanitizeFaqTags(req.Tags),
	}, true
}

func sanitizeFaqTags(raw []string) []string {
	cleaned := make([]string, 0, len(raw))
	seen := make(map[string]struct{}, len(raw))
	for _, t := range raw {
		trimmed := strings.TrimSpace(t)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, exists := seen[key]; !exists {
			seen[key] = struct{}{}
			cleaned = append(cleaned, trimmed)
		}
	}
	return cleaned
}