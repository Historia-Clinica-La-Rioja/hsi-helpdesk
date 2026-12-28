package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/config"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/handlers"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/middleware"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	publicDir       = "./public"
	shutdownTimeout = 10 * time.Second
)

type appHandlers struct {
	ticket       *handlers.TicketHandler
	auth         *handlers.AuthHandler
	accountEmail *handlers.AccountEmailHandler
	institution  *handlers.InstitutionHandler
	priority     *handlers.PriorityHandler
	faq          *handlers.FaqHandler
	chatbot      *handlers.ChatbotHandler
	presence     *handlers.PresenceHandler
	owner        *handlers.OwnerHandler
	shift        *handlers.ShiftHandler
	attachment   *handlers.AttachmentHandler
}

func main() {
	cfg := config.LoadConfig()

	client := config.ConnectDB(cfg)
	db := client.Database(cfg.MongoDB)

	ticketRepo := repositories.NewTicketRepository(db)
	userRepo := repositories.NewUserRepository(db)
	institutionRepo := repositories.NewInstitutionRepository(db)
	priorityRepo := repositories.NewPriorityRepository(db)
	faqRepo := repositories.NewFaqRepository(db)
	emailRepo := repositories.NewEmailRepository(db)
	emailVerifRepo := repositories.NewEmailVerificationRepository(db)
	eventRepo := repositories.NewEventRepository(db)
	ownerRepo := repositories.NewOwnerRepository(db)
	shiftRepo := repositories.NewShiftRepository(db)

	userRepo.EnsureIndexes(context.Background())
	emailRepo.EnsureIndexes(context.Background())
	emailVerifRepo.EnsureIndexes(context.Background())
	eventRepo.EnsureIndexes(context.Background())
	shiftRepo.EnsureIndexes(context.Background())

	emailSvc := services.NewEmailService(services.EmailConfig{
		Enabled:   cfg.EmailEnabled,
		Host:      cfg.SMTPHost,
		Port:      cfg.SMTPPort,
		Username:  cfg.SMTPUser,
		Password:  cfg.SMTPPass,
		FromName:  cfg.SMTPFromName,
		FromEmail: cfg.SMTPFromEmail,
		PublicURL: cfg.AppPublicURL,
		CheckMX:   cfg.SMTPCheckMX,
	}, emailRepo, func(ticketID, userID primitive.ObjectID, desc string) {
		_ = ticketRepo.InsertAuditLog(&models.AuditLog{
			ID:          primitive.NewObjectID(),
			TicketID:    ticketID,
			UserID:      userID,
			Type:        "EMAIL",
			Description: desc,
			InsertedAt:  time.Now().UTC(),
		})
	})

	accountEmailSvc := services.NewAccountEmailService(userRepo, emailVerifRepo, emailSvc)

	shiftService := services.NewShiftService(shiftRepo, services.ShiftServiceConfig{
		HighLoadThreshold: cfg.ShiftHighLoadThreshold,
		LowResolutionPct:  cfg.ShiftLowResolutionPct,
		Timezone:          cfg.ShiftTimezone,
	})

	h := appHandlers{
		ticket:       handlers.NewTicketHandler(services.NewTicketService(ticketRepo, eventRepo, emailSvc)),
		auth:         handlers.NewAuthHandler(services.NewAuthService(userRepo, cfg.HsiApiUrl)),
		accountEmail: handlers.NewAccountEmailHandler(accountEmailSvc),
		institution:  handlers.NewInstitutionHandler(institutionRepo),
		priority:     handlers.NewPriorityHandler(priorityRepo),
		faq:          handlers.NewFaqHandler(faqRepo),
		chatbot:      handlers.NewChatbotHandler(faqRepo, eventRepo),
		presence:     handlers.NewPresenceHandler(eventRepo),
		owner:        handlers.NewOwnerHandler(services.NewOwnerService(ownerRepo)),
		shift:        handlers.NewShiftHandler(shiftService),
		attachment:   handlers.NewAttachmentHandler(db, os.Getenv("UPLOAD_DIR")),
	}

	router := setupRouter(h)

	srv := &http.Server{
		Addr:              fmt.Sprintf(":%s", cfg.ServerPort),
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	h.attachment.StartCleanupWorker(ctx)
	emailSvc.StartWorker(ctx)

	go func() {
		log.Printf("Servidor iniciado en el puerto %s", cfg.ServerPort)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("Error al iniciar el servidor: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("Apagando servidor...")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("Error durante el cierre del servidor HTTP: %v", err)
	}
	if err := client.Disconnect(shutdownCtx); err != nil {
		log.Printf("Error al cerrar conexión con MongoDB: %v", err)
	}
}

func setupRouter(h appHandlers) *gin.Engine {
	router := gin.Default()
	router.MaxMultipartMemory = 8 << 20
	router.Use(middleware.CORS())

	supportOnly := middleware.RequireRoles("agent", "owner", "admin")
	ownerOnly := middleware.RequireRoles("owner")

	api := router.Group("/api")
	{
		api.GET("/ping", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{
				"status":  "success",
				"message": "HSI Support API is running",
			})
		})

		auth := api.Group("/auth")
		{
			auth.POST("/login/hsi", h.auth.LoginHSI)
			auth.POST("/login/agent", h.auth.LoginAgent)
			auth.POST("/login/sso", h.auth.LoginSSO)
			auth.POST("/login/sso/complete", h.auth.CompleteSSORegistration)
			auth.POST("/logout", h.auth.Logout)
		}

		protected := api.Group("")
		protected.Use(middleware.AuthMiddleware())
		{
			accountEmail := protected.Group("/account/email")
			{
				accountEmail.GET("/status", h.accountEmail.GetStatus)
				accountEmail.POST("/request-code", h.accountEmail.RequestCode)
				accountEmail.POST("/verify", h.accountEmail.VerifyCode)
				accountEmail.POST("/dismiss", h.accountEmail.DismissPrompt)
			}

			protected.GET("/institutions", h.institution.GetInstitutions)
			protected.GET("/priorities", h.priority.GetPriorities)
			protected.GET("/agents", h.ticket.GetAgents)
			protected.GET("/tags", h.ticket.GetTags)

			protected.GET("/faqs", h.faq.GetFaqs)
			protected.POST("/faqs", supportOnly, h.faq.CreateFaq)
			protected.PUT("/faqs/:id", supportOnly, h.faq.UpdateFaq)

			protected.POST("/chatbot/ask", h.chatbot.HandleAsk)
			protected.POST("/chatbot/interaction", h.chatbot.RecordInteraction)

			presence := protected.Group("/presence")
			presence.Use(supportOnly)
			{
				presence.POST("/heartbeat", h.presence.Heartbeat)
				presence.POST("/offline", h.presence.Offline)
			}

			protected.POST("/attachments", h.attachment.Upload)
			protected.GET("/attachments/:id", h.attachment.Serve)
			protected.GET("/attachments/:id/:filename", h.attachment.Serve)

			tickets := protected.Group("/tickets")
			{
				tickets.POST("", h.ticket.CreateTicket)
				tickets.GET("", h.ticket.GetTickets)
				tickets.GET("/:id", h.ticket.GetTicket)
				tickets.PUT("/:id", h.ticket.UpdateTicket)
				tickets.PUT("/:id/status", supportOnly, h.ticket.UpdateTicketStatus)
				tickets.PUT("/:id/assign", supportOnly, h.ticket.AssignTicket)
				tickets.POST("/:id/transfer-attempt", supportOnly, h.ticket.RecordTransferAttempt)
				tickets.PUT("/:id/priority", supportOnly, h.ticket.ChangeTicketPriority)
				tickets.POST("/:id/messages", h.ticket.AddMessage)
				tickets.POST("/:id/close/confirm", h.ticket.ConfirmClose)
				tickets.POST("/:id/close/reject", h.ticket.RejectClose)
			}

			owner := protected.Group("/owner")
			owner.Use(ownerOnly, h.owner.RequireActiveOwnerMiddleware())
			{
				owner.GET("/dashboard", h.owner.GetDashboard)
				owner.GET("/tickets", h.owner.ListTickets)
				owner.GET("/tickets/:id", h.owner.GetTicketDetail)
				owner.GET("/transfers", h.owner.ListTransfers)
				owner.GET("/transfers/stats", h.owner.GetTransferStats)
				owner.GET("/agents", h.owner.ListAgents)
				owner.GET("/agents/ranking", h.owner.GetAgentRanking)
				owner.GET("/agents/:id/activity", h.owner.GetAgentActivity)
				owner.GET("/users", h.owner.ListUsers)
				owner.POST("/users", h.owner.CreateUser)
				owner.PUT("/users/:id", h.owner.UpdateUser)
				owner.PATCH("/users/:id/role", h.owner.UpdateUserRole)
				owner.DELETE("/users/:id", h.owner.DeleteUser)
				owner.GET("/stats/tickets-faq", h.owner.GetTicketsFaqStats)
				owner.GET("/stats/chatbot-faq", h.owner.GetChatbotFaqStats)
			}

			shifts := protected.Group("/shifts")
			{
				shifts.GET("", supportOnly, h.shift.ListShifts)
				shifts.GET("/:id", supportOnly, h.shift.GetShift)
				shifts.POST("", ownerOnly, h.owner.RequireActiveOwnerMiddleware(), h.shift.CreateShift)
				shifts.PUT("/:id", ownerOnly, h.owner.RequireActiveOwnerMiddleware(), h.shift.UpdateShift)
				shifts.DELETE("/:id", ownerOnly, h.owner.RequireActiveOwnerMiddleware(), h.shift.DeleteShift)
			}
		}
	}

	router.NoRoute(serveSPA(publicDir))
	return router
}

func serveSPA(dir string) gin.HandlerFunc {
	absPublicDir, err := filepath.Abs(dir)
	if err != nil {
		absPublicDir = filepath.Clean(dir)
	}
	indexFile := filepath.Join(absPublicDir, "index.html")

	return func(c *gin.Context) {
		reqPath := c.Request.URL.Path

		if reqPath == "/api" || strings.HasPrefix(reqPath, "/api/") {
			c.JSON(http.StatusNotFound, gin.H{"error": "Endpoint not found"})
			return
		}

		cleanPath := filepath.Clean(strings.TrimPrefix(reqPath, "/"))
		if cleanPath != "." && cleanPath != "" {
			targetPath := filepath.Join(absPublicDir, cleanPath)
			rel, relErr := filepath.Rel(absPublicDir, targetPath)
			if relErr == nil && !strings.HasPrefix(rel, "..") {
				if info, statErr := os.Stat(targetPath); statErr == nil && !info.IsDir() {
					c.File(targetPath)
					return
				}
			}
			if filepath.Ext(cleanPath) != "" {
				c.Status(http.StatusNotFound)
				return
			}
		}

		c.Header("Cache-Control", "no-cache, no-store, must-revalidate")
		c.File(indexFile)
	}
}