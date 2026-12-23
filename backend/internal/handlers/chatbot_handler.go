package handlers

import (
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"golang.org/x/text/unicode/norm"
)

type ChatbotHandler struct {
	faqRepo   repositories.FaqRepository
	eventRepo repositories.EventRepository
}

func NewChatbotHandler(faqRepo repositories.FaqRepository, eventRepo repositories.EventRepository) *ChatbotHandler {
	return &ChatbotHandler{
		faqRepo:   faqRepo,
		eventRepo: eventRepo,
	}
}

func (h *ChatbotHandler) HandleAsk(c *gin.Context) {
	var body struct {
		Question       string `json:"question"`
		FailedAttempts int    `json:"failedAttempts"`
		ClientEventID  string `json:"clientEventId"`
	}

	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Formato inválido"})
		return
	}

	if h.esSaludo(body.Question) {
		c.JSON(http.StatusOK, gin.H{
			"answer":         "¡Hola! 👋 Soy el Asistente virtual de HSI. ¿En qué te puedo ayudar hoy? Podés preguntarme sobre uso de módulos, agendas, errores frecuentes o configuraciones.",
			"isCTA":          false,
			"options":        []models.Faq{},
			"failedAttempts": 0,
		})
		return
	}

	allFaqs, err := h.faqRepo.GetActiveFaqs()
	if err != nil || len(allFaqs) == 0 {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al leer la base de conocimientos"})
		return
	}

	userObjID := optionalAuthUserID(c)
	matchedFaqs := h.buscarFaqs(body.Question, allFaqs)

	// CASO A: Se encontraron coincidencias
	if len(matchedFaqs) > 0 {
		topMatch := matchedFaqs[0]
		faqID := topMatch.ID
		h.recordChatbotInteractionAsync(&models.ChatbotInteraction{
			UserID:             userObjID,
			Source:             models.ChatbotSourceFreeText,
			RawQuestion:        strings.TrimSpace(body.Question),
			NormalizedQuestion: normalizeQuestion(body.Question),
			MatchedFaqID:       &faqID,
			MatchedFaqQuestion: topMatch.Questions,
			MatchedLabel:       topMatch.Label,
			Resolved:           true,
			EscalatedToTicket:  false,
			ClientEventID:      strings.TrimSpace(body.ClientEventID),
			CreatedAt:          time.Now().UTC(),
		})

		c.JSON(http.StatusOK, gin.H{
			"answer":         "¿Te referís a alguna de estas opciones?",
			"isCTA":          false,
			"options":        matchedFaqs,
			"failedAttempts": 0,
		})
		return
	}

	// CASO B: NO se encontraron coincidencias -> Incrementamos el contador
	currentAttempts := body.FailedAttempts + 1

	if currentAttempts < 3 {
		sugerenciasGenerales := h.obtenerFaqsDestacadas(allFaqs, 3)

		var mensaje string
		if currentAttempts == 1 {
			mensaje = "No logré identificar tu consulta. ¿Te referís a alguno de estos temas o podrías intentar escribirlo con otras palabras?"
		} else {
			mensaje = "Sigo sin encontrar una coincidencia exacta. ¿Tu duda tiene que ver con alguno de estos temas?"
		}

		h.recordChatbotInteractionAsync(&models.ChatbotInteraction{
			UserID:             userObjID,
			Source:             models.ChatbotSourceFreeText,
			RawQuestion:        strings.TrimSpace(body.Question),
			NormalizedQuestion: normalizeQuestion(body.Question),
			Resolved:           false,
			EscalatedToTicket:  false,
			ClientEventID:      strings.TrimSpace(body.ClientEventID),
			CreatedAt:          time.Now().UTC(),
		})

		c.JSON(http.StatusOK, gin.H{
			"answer":         mensaje,
			"isCTA":          false,
			"options":        sugerenciasGenerales,
			"failedAttempts": currentAttempts,
		})
		return
	}

	// CASO C: Tercer intento fallido -> Derivación a Ticket
	h.recordChatbotInteractionAsync(&models.ChatbotInteraction{
		UserID:             userObjID,
		Source:             models.ChatbotSourceFreeText,
		RawQuestion:        strings.TrimSpace(body.Question),
		NormalizedQuestion: normalizeQuestion(body.Question),
		Resolved:           false,
		EscalatedToTicket:  true,
		ClientEventID:      strings.TrimSpace(body.ClientEventID),
		CreatedAt:          time.Now().UTC(),
	})

	c.JSON(http.StatusOK, gin.H{
		"answer":         "Ese inconveniente no figura en mis guías. Por favor, creá un ticket indicando: Establecimiento, Módulo y Descripción del error.",
		"isCTA":          true,
		"options":        []models.Faq{},
		"failedAttempts": 0,
	})
}

// POST /api/chatbot/interaction — Registra clics en opciones FAQ y derivaciones explícitas
func (h *ChatbotHandler) RecordInteraction(c *gin.Context) {
	var body struct {
		Source            string `json:"source"`
		FaqID             string `json:"faqId"`
		Question          string `json:"question" binding:"required"`
		Label             string `json:"label"`
		EscalatedToTicket bool   `json:"escalatedToTicket"`
		ClientEventID     string `json:"clientEventId"`
	}

	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Datos de interacción inválidos"})
		return
	}

	source := strings.TrimSpace(body.Source)
	if source == "" {
		source = models.ChatbotSourceFaqOption
	}

	var faqObjID *primitive.ObjectID
	if body.FaqID != "" {
		if id, err := primitive.ObjectIDFromHex(body.FaqID); err == nil {
			faqObjID = &id
		}
	}

	interaction := &models.ChatbotInteraction{
		UserID:             optionalAuthUserID(c),
		Source:             source,
		RawQuestion:        strings.TrimSpace(body.Question),
		NormalizedQuestion: normalizeQuestion(body.Question),
		MatchedFaqID:       faqObjID,
		MatchedFaqQuestion: strings.TrimSpace(body.Question),
		MatchedLabel:       strings.TrimSpace(body.Label),
		Resolved:           !body.EscalatedToTicket,
		EscalatedToTicket:  body.EscalatedToTicket,
		ClientEventID:      strings.TrimSpace(body.ClientEventID),
		CreatedAt:          time.Now().UTC(),
	}

	if h.eventRepo != nil {
		if err := h.eventRepo.InsertChatbotInteraction(interaction); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Error al registrar interacción"})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"status": "recorded"})
}

func (h *ChatbotHandler) recordChatbotInteractionAsync(interaction *models.ChatbotInteraction) {
	if h.eventRepo == nil || interaction.NormalizedQuestion == "" {
		return
	}
	go func(item *models.ChatbotInteraction) {
		_ = h.eventRepo.InsertChatbotInteraction(item)
	}(interaction)
}

func optionalAuthUserID(c *gin.Context) *primitive.ObjectID {
	val, exists := c.Get("user_id")
	if !exists {
		return nil
	}
	str, ok := val.(string)
	if !ok {
		return nil
	}
	id, err := primitive.ObjectIDFromHex(str)
	if err != nil {
		return nil
	}
	return &id
}

func normalizeQuestion(text string) string {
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

func (h *ChatbotHandler) esSaludo(pregunta string) bool {
	pregunta = normalizeQuestion(pregunta)
	saludos := []string{
		"hola", "holas", "holaa", "buenas", "buen dia", "buenos dias",
		"buenas tardes", "buenas noches", "saludos", "hola que tal",
		"hola como estas", "como estas", "que tal",
	}
	for _, s := range saludos {
		if pregunta == s {
			return true
		}
	}
	return false
}

func (h *ChatbotHandler) buscarFaqs(pregunta string, faqs []models.Faq) []models.Faq {
	pregunta = strings.ToLower(pregunta)
	palabras := strings.Fields(pregunta)
	stopWords := map[string]bool{
		"el": true, "la": true, "los": true, "las": true, "un": true, "una": true,
		"como": true, "mi": true, "de": true, "para": true, "que": true, "en": true,
		"a": true, "y": true, "o": true, "por": true, "con": true, "necesito": true, "quiero": true,
	}

	var resultados []models.Faq
	for _, faq := range faqs {
		textoFaq := strings.ToLower(fmt.Sprintf("%s %s", faq.Questions, faq.Answers))
		coincidencias := 0
		for _, palabra := range palabras {
			if len(palabra) > 3 && !stopWords[palabra] {
				if strings.Contains(textoFaq, palabra) {
					coincidencias++
				}
			}
		}
		if coincidencias > 0 {
			resultados = append(resultados, faq)
		}
		if len(resultados) >= 4 {
			break
		}
	}
	return resultados
}

func (h *ChatbotHandler) obtenerFaqsDestacadas(faqs []models.Faq, limite int) []models.Faq {
	if len(faqs) <= limite {
		return faqs
	}
	return faqs[:limite]
}