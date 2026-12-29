package services

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/models"
	"github.com/Historia-Clinica-La-Rioja/hsi-helpdesk/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	emailWorkerInterval = 60 * time.Second
	maxEmailLength      = 254
)

var (
	strictEmailRegex = regexp.MustCompile(`^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,63}$`)
	retryBackoffs    = []time.Duration{
		1 * time.Minute,
		5 * time.Minute,
		15 * time.Minute,
		60 * time.Minute,
	}
)

type EmailConfig struct {
	Enabled   bool
	Host      string
	Port      int
	Username  string
	Password  string
	FromName  string
	FromEmail string
	PublicURL string
	CheckMX   bool
}

type EmailAuditRecorder func(ticketID, userID primitive.ObjectID, description string)

type EmailService interface {
	ValidateEmail(raw string) (string, error)
	SendVerificationCode(recipient, userName, code string, expiresMinutes int) error
	NotifyTicketAssigned(ticketID, agentID primitive.ObjectID, recipient, title, institution, priority, agentName string, assignedAt time.Time)
	NotifyTicketTransferred(ticketID, actorID, toAgentID primitive.ObjectID, recipient, title, fromAgentName, toAgentName, reason string, transferredAt time.Time)
	NotifyTicketResolved(ticketID, actorID primitive.ObjectID, recipient, title string, tags []string, resolverName, resolutionText string, resolutionAttachments int, createdAt, resolvedAt time.Time)
	NotifyAgentPendingReply(ticketID, messageID, agentID primitive.ObjectID, recipient, title, userName, messageContent string, attachmentsCount int, sentAt time.Time, isReopened bool)
	NotifyNewTicketToAgent(ticketID, creatorID, agentID primitive.ObjectID, recipient, title, description, institution, priority string, tags []string, userName string, attachmentsCount int, createdAt time.Time)
	CancelPendingAgentReplies(ticketID primitive.ObjectID)
	StartWorker(ctx context.Context)
}

type emailService struct {
	cfg     EmailConfig
	repo    repositories.EmailRepository
	auditFn EmailAuditRecorder
}

func NewEmailService(cfg EmailConfig, repo repositories.EmailRepository, auditFn EmailAuditRecorder) EmailService {
	if cfg.FromName == "" {
		cfg.FromName = "Soporte HSI La Rioja"
	}
	if cfg.FromEmail == "" {
		cfg.FromEmail = cfg.Username
	}
	if cfg.Port <= 0 {
		cfg.Port = 587
	}
	return &emailService{
		cfg:     cfg,
		repo:    repo,
		auditFn: auditFn,
	}
}

func ValidateEmailFormat(raw string) (string, error) {
	normalized := strings.ToLower(strings.TrimSpace(raw))
	if normalized == "" {
		return "", errors.New("el correo electrónico es obligatorio")
	}
	if len(normalized) > maxEmailLength {
		return "", errors.New("el correo electrónico supera la longitud máxima permitida")
	}
	if strings.ContainsAny(normalized, " \t\r\n") {
		return "", errors.New("el correo electrónico no puede contener espacios")
	}

	parsed, err := mail.ParseAddress(normalized)
	if err != nil || strings.ToLower(parsed.Address) != normalized {
		return "", errors.New("ingresá una dirección de correo electrónico válida")
	}

	if !strictEmailRegex.MatchString(normalized) {
		return "", errors.New("ingresá un correo válido con dominio completo (ej: nombre@dominio.com)")
	}

	parts := strings.Split(normalized, "@")
	if len(parts) != 2 {
		return "", errors.New("formato de correo electrónico inválido")
	}
	localPart, domainPart := parts[0], parts[1]
	if len(localPart) > 64 || strings.HasPrefix(localPart, ".") || strings.HasSuffix(localPart, ".") || strings.Contains(localPart, "..") {
		return "", errors.New("formato de correo electrónico inválido")
	}
	if strings.Contains(domainPart, "..") {
		return "", errors.New("dominio de correo electrónico inválido")
	}
	for _, label := range strings.Split(domainPart, ".") {
		if label == "" || strings.HasPrefix(label, "-") || strings.HasSuffix(label, "-") {
			return "", errors.New("dominio de correo electrónico inválido")
		}
	}

	return normalized, nil
}

func (s *emailService) ValidateEmail(raw string) (string, error) {
	normalized, err := ValidateEmailFormat(raw)
	if err != nil {
		return "", err
	}

	if s.cfg.CheckMX {
		domain := strings.SplitN(normalized, "@", 2)[1]
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		mxRecords, lookupErr := net.DefaultResolver.LookupMX(ctx, domain)
		if lookupErr != nil || len(mxRecords) == 0 {
			return "", errors.New("el dominio del correo ingresado no parece poder recibir mensajes")
		}
	}

	return normalized, nil
}

func (s *emailService) SendVerificationCode(recipient, userName, code string, expiresMinutes int) error {
	if !s.isConfigured() {
		return errors.New("el servicio de correo no está configurado en el servidor")
	}

	validEmail, err := ValidateEmailFormat(recipient)
	if err != nil {
		return err
	}

	subject, htmlBody, textBody, err := renderVerificationCodeEmail(VerificationCodeEmailData{
		UserName:       userName,
		Code:           code,
		ExpiresMinutes: expiresMinutes,
		PortalURL:      s.cfg.PublicURL,
	})
	if err != nil {
		return fmt.Errorf("error generando el correo de verificación: %w", err)
	}

	if err := s.sendSMTP(validEmail, subject, htmlBody, textBody); err != nil {
		log.Printf("Error enviando código OTP a %s: %v", validEmail, err)
		return errors.New("no se pudo enviar el correo de verificación. Revisá la dirección e intentá nuevamente")
	}

	return nil
}

func (s *emailService) NotifyNewTicketToAgent(
	ticketID, creatorID, agentID primitive.ObjectID,
	recipient, title, description, institution, priority string,
	tags []string, userName string, attachmentsCount int, createdAt time.Time,
) {
	validEmail, err := ValidateEmailFormat(recipient)
	if err != nil {
		return
	}

	if strings.TrimSpace(userName) == "" {
		userName = "Usuario HSI"
	}
	if strings.TrimSpace(priority) == "" {
		priority = "Media"
	}

	subject, htmlBody, textBody, err := renderNewTicketForAgentEmail(NewTicketForAgentEmailData{
		TicketID:         ticketID.Hex(),
		ShortCode:        ShortTicketCode(ticketID.Hex()),
		Title:            title,
		Description:      description,
		Institution:      institution,
		Priority:         priority,
		TagsText:         strings.Join(tags, ", "),
		UserName:         userName,
		AttachmentsCount: attachmentsCount,
		CreatedAt:        FormatArgentinaTime(createdAt),
		PortalURL:        s.cfg.PublicURL,
	})
	if err != nil {
		log.Printf("Error renderizando plantilla de nuevo ticket %s para agente %s: %v", ticketID.Hex(), agentID.Hex(), err)
		return
	}

	targetAgent := agentID
	s.enqueueAndDispatch(&models.EmailNotification{
		IdempotencyKey: fmt.Sprintf("%s:%s:%s", models.EmailEventNewTicketAgent, ticketID.Hex(), agentID.Hex()),
		TicketID:       ticketID,
		EventType:      models.EmailEventNewTicketAgent,
		RecipientRole:  models.EmailRecipientRoleAgent,
		TargetAgentID:  &targetAgent,
		Recipient:      validEmail,
		Subject:        subject,
		HTMLBody:       htmlBody,
		TextBody:       textBody,
	}, creatorID)
}


func (s *emailService) NotifyTicketAssigned(ticketID, agentID primitive.ObjectID, recipient, title, institution, priority, agentName string, assignedAt time.Time) {
	validEmail, err := ValidateEmailFormat(recipient)
	if err != nil {
		return
	}

	if agentName == "" {
		agentName = "Agente de Soporte HSI"
	}

	subject, htmlBody, textBody, err := renderTicketAssignedEmail(TicketAssignedEmailData{
		TicketID:    ticketID.Hex(),
		ShortCode:   ShortTicketCode(ticketID.Hex()),
		Title:       title,
		Institution: institution,
		Priority:    priority,
		AgentName:   agentName,
		AssignedAt:  FormatArgentinaTime(assignedAt),
		PortalURL:   s.cfg.PublicURL,
	})
	if err != nil {
		log.Printf("Error renderizando plantilla de asignación para ticket %s: %v", ticketID.Hex(), err)
		return
	}

	targetAgent := agentID
	s.enqueueAndDispatch(&models.EmailNotification{
		IdempotencyKey: fmt.Sprintf("%s:%s", models.EmailEventTicketAssigned, ticketID.Hex()),
		TicketID:       ticketID,
		EventType:      models.EmailEventTicketAssigned,
		RecipientRole:  models.EmailRecipientRoleUser,
		TargetAgentID:  &targetAgent,
		Recipient:      validEmail,
		Subject:        subject,
		HTMLBody:       htmlBody,
		TextBody:       textBody,
	}, agentID)
}

func (s *emailService) NotifyTicketTransferred(ticketID, actorID, toAgentID primitive.ObjectID, recipient, title, fromAgentName, toAgentName, reason string, transferredAt time.Time) {
	validEmail, err := ValidateEmailFormat(recipient)
	if err != nil {
		return
	}

	if toAgentName == "" {
		toAgentName = "Agente de Soporte HSI"
	}

	subject, htmlBody, textBody, err := renderTicketTransferredEmail(TicketTransferredEmailData{
		TicketID:      ticketID.Hex(),
		ShortCode:     ShortTicketCode(ticketID.Hex()),
		Title:         title,
		FromAgentName: fromAgentName,
		ToAgentName:   toAgentName,
		Reason:        strings.TrimSpace(reason),
		TransferredAt: FormatArgentinaTime(transferredAt),
		PortalURL:     s.cfg.PublicURL,
	})
	if err != nil {
		log.Printf("Error renderizando plantilla de transferencia para ticket %s: %v", ticketID.Hex(), err)
		return
	}

	targetAgent := toAgentID
	s.enqueueAndDispatch(&models.EmailNotification{
		IdempotencyKey: fmt.Sprintf("%s:%s:%s:%d", models.EmailEventTicketTransferred, ticketID.Hex(), toAgentID.Hex(), transferredAt.UTC().UnixMilli()),
		TicketID:       ticketID,
		EventType:      models.EmailEventTicketTransferred,
		RecipientRole:  models.EmailRecipientRoleUser,
		TargetAgentID:  &targetAgent,
		Recipient:      validEmail,
		Subject:        subject,
		HTMLBody:       htmlBody,
		TextBody:       textBody,
	}, actorID)
}

func (s *emailService) NotifyTicketResolved(ticketID, actorID primitive.ObjectID, recipient, title string, tags []string, resolverName, resolutionText string, resolutionAttachments int, createdAt, resolvedAt time.Time) {
	validEmail, err := ValidateEmailFormat(recipient)
	if err != nil {
		return
	}

	if resolverName == "" {
		resolverName = "Equipo de Soporte HSI"
	}
	duration := resolvedAt.Sub(createdAt)
	if duration < 0 {
		duration = 0
	}

	subject, htmlBody, textBody, err := renderTicketResolvedEmail(TicketResolvedEmailData{
		TicketID:                   ticketID.Hex(),
		ShortCode:                  ShortTicketCode(ticketID.Hex()),
		Title:                      title,
		TagsText:                   strings.Join(tags, ", "),
		ResolverName:               resolverName,
		ResolutionTime:             FormatResolutionDuration(duration),
		ResolutionSummary:          resolutionText,
		ResolutionAttachmentsCount: resolutionAttachments,
		ResolvedAt:                 FormatArgentinaTime(resolvedAt),
		PortalURL:                  s.cfg.PublicURL,
	})
	if err != nil {
		log.Printf("Error renderizando plantilla de resolución para ticket %s: %v", ticketID.Hex(), err)
		return
	}

	s.enqueueAndDispatch(&models.EmailNotification{
		IdempotencyKey: fmt.Sprintf("%s:%s:%d", models.EmailEventTicketResolved, ticketID.Hex(), resolvedAt.UTC().Unix()),
		TicketID:       ticketID,
		EventType:      models.EmailEventTicketResolved,
		RecipientRole:  models.EmailRecipientRoleUser,
		Recipient:      validEmail,
		Subject:        subject,
		HTMLBody:       htmlBody,
		TextBody:       textBody,
	}, actorID)
}

func (s *emailService) NotifyAgentPendingReply(ticketID, messageID, agentID primitive.ObjectID, recipient, title, userName, messageContent string, attachmentsCount int, sentAt time.Time, isReopened bool) {
	validEmail, err := ValidateEmailFormat(recipient)
	if err != nil {
		return
	}

	if userName == "" {
		userName = "Usuario HSI"
	}

	subject, htmlBody, textBody, err := renderAgentPendingReplyEmail(AgentPendingReplyEmailData{
		TicketID:         ticketID.Hex(),
		ShortCode:        ShortTicketCode(ticketID.Hex()),
		Title:            title,
		UserName:         userName,
		MessageContent:   messageContent,
		AttachmentsCount: attachmentsCount,
		SentAt:           FormatArgentinaTime(sentAt),
		IsReopened:       isReopened,
		PortalURL:        s.cfg.PublicURL,
	})
	if err != nil {
		log.Printf("Error renderizando plantilla de pendiente para agente en ticket %s: %v", ticketID.Hex(), err)
		return
	}

	eventType := models.EmailEventAgentPendingReply
	idempotencyKey := fmt.Sprintf("%s:%s:%s", models.EmailEventAgentPendingReply, messageID.Hex(), agentID.Hex())
	if isReopened {
		eventType = models.EmailEventTicketReopened
		idempotencyKey = fmt.Sprintf("%s:%s:%s:%s", models.EmailEventTicketReopened, ticketID.Hex(), messageID.Hex(), agentID.Hex())
	}

	msgID := messageID
	targetAgent := agentID
	s.enqueueAndDispatch(&models.EmailNotification{
		IdempotencyKey: idempotencyKey,
		TicketID:       ticketID,
		MessageID:      &msgID,
		EventType:      eventType,
		RecipientRole:  models.EmailRecipientRoleAgent,
		TargetAgentID:  &targetAgent,
		Recipient:      validEmail,
		Subject:        subject,
		HTMLBody:       htmlBody,
		TextBody:       textBody,
	}, agentID)
}

func (s *emailService) CancelPendingAgentReplies(ticketID primitive.ObjectID) {
	if s.repo == nil {
		return
	}
	_ = s.repo.CancelPendingByTicketAndEvents(ticketID, []string{
		models.EmailEventAgentPendingReply,
		models.EmailEventTicketReopened,
	})
}

func (s *emailService) StartWorker(ctx context.Context) {
	if !s.isConfigured() {
		log.Println("Servicio de correo deshabilitado o sin SMTP_HOST configurado (notificaciones en espera)")
		return
	}

	log.Printf("Worker de notificaciones por correo iniciado (SMTP %s:%d, intervalo: %v)", s.cfg.Host, s.cfg.Port, emailWorkerInterval)

	go func() {
		ticker := time.NewTicker(emailWorkerInterval)
		defer ticker.Stop()

		select {
		case <-time.After(10 * time.Second):
			s.processDuePending()
		case <-ctx.Done():
			return
		}

		for {
			select {
			case <-ticker.C:
				s.processDuePending()
			case <-ctx.Done():
				return
			}
		}
	}()
}

func (s *emailService) enqueueAndDispatch(n *models.EmailNotification, actorID primitive.ObjectID) {
	if !s.isConfigured() || s.repo == nil {
		return
	}

	inserted, err := s.repo.Enqueue(n)
	if err != nil {
		log.Printf("Error encolando notificación %s: %v", n.IdempotencyKey, err)
		return
	}
	if !inserted {
		return
	}

	go s.deliverNotification(n, actorID)
}

func (s *emailService) processDuePending() {
	if !s.isConfigured() || s.repo == nil {
		return
	}

	due, err := s.repo.FindPendingDue(25)
	if err != nil {
		log.Printf("Error consultando correos pendientes: %v", err)
		return
	}

	for i := range due {
		n := due[i]
		s.deliverNotification(&n, primitive.NilObjectID)
	}
}

func (s *emailService) deliverNotification(n *models.EmailNotification, actorID primitive.ObjectID) {
	if err := s.sendSMTP(n.Recipient, n.Subject, n.HTMLBody, n.TextBody); err != nil {
		nextAttempt := n.Attempts + 1
		backoffIdx := nextAttempt - 1
		if backoffIdx >= len(retryBackoffs) {
			backoffIdx = len(retryBackoffs) - 1
		}
		nextRetry := time.Now().UTC().Add(retryBackoffs[backoffIdx])

		_ = s.repo.MarkAttemptFailed(n.ID, nextAttempt, n.MaxAttempts, nextRetry, err.Error())
		log.Printf("Error enviando correo [%s] a %s (intento %d/%d): %v", n.EventType, n.Recipient, nextAttempt, n.MaxAttempts, err)

		if s.auditFn != nil && nextAttempt >= n.MaxAttempts {
			s.auditFn(n.TicketID, actorID, fmt.Sprintf("Fallo definitivo al enviar notificación (%s) a %s", n.EventType, n.Recipient))
		}
		return
	}

	_ = s.repo.MarkSent(n.ID, time.Now().UTC())
	if s.auditFn != nil {
		s.auditFn(n.TicketID, actorID, fmt.Sprintf("Notificación por correo (%s) enviada a %s", n.EventType, n.Recipient))
	}
}

func (s *emailService) isConfigured() bool {
	return s.cfg.Enabled && strings.TrimSpace(s.cfg.Host) != "" && strings.TrimSpace(s.cfg.FromEmail) != ""
}

func (s *emailService) sendSMTP(to, subject, htmlBody, textBody string) error {
	addr := net.JoinHostPort(s.cfg.Host, strconv.Itoa(s.cfg.Port))
	tlsConfig := &tls.Config{
		ServerName: s.cfg.Host,
		MinVersion: tls.VersionTLS12,
	}

	var client *smtp.Client
	var err error

	if s.cfg.Port == 465 {
		conn, dialErr := tls.DialWithDialer(&net.Dialer{Timeout: 10 * time.Second}, "tcp", addr, tlsConfig)
		if dialErr != nil {
			return fmt.Errorf("error TLS conectando a %s: %w", addr, dialErr)
		}
		client, err = smtp.NewClient(conn, s.cfg.Host)
		if err != nil {
			_ = conn.Close()
			return fmt.Errorf("error iniciando cliente SMTP TLS: %w", err)
		}
	} else {
		conn, dialErr := net.DialTimeout("tcp", addr, 10*time.Second)
		if dialErr != nil {
			return fmt.Errorf("error conectando a %s: %w", addr, dialErr)
		}
		client, err = smtp.NewClient(conn, s.cfg.Host)
		if err != nil {
			_ = conn.Close()
			return fmt.Errorf("error iniciando cliente SMTP: %w", err)
		}
		if ok, _ := client.Extension("STARTTLS"); ok {
			if err := client.StartTLS(tlsConfig); err != nil {
				_ = client.Close()
				return fmt.Errorf("error negociando STARTTLS: %w", err)
			}
		}
	}
	defer client.Close()

	if s.cfg.Username != "" {
		auth := smtp.PlainAuth("", s.cfg.Username, s.cfg.Password, s.cfg.Host)
		if err := client.Auth(auth); err != nil {
			return fmt.Errorf("error de autenticación SMTP: %w", err)
		}
	}

	if err := client.Mail(sanitizeHeader(s.cfg.FromEmail)); err != nil {
		return err
	}
	if err := client.Rcpt(sanitizeHeader(to)); err != nil {
		return err
	}

	wc, err := client.Data()
	if err != nil {
		return err
	}

	msg := buildMIMEMessage(s.cfg.FromName, s.cfg.FromEmail, to, subject, textBody, htmlBody)
	if _, err := wc.Write(msg); err != nil {
		_ = wc.Close()
		return err
	}
	if err := wc.Close(); err != nil {
		return err
	}

	return client.Quit()
}

func buildMIMEMessage(fromName, fromEmail, to, subject, textBody, htmlBody string) []byte {
	boundary := fmt.Sprintf("hsi-alt-%d", time.Now().UnixNano())
	encodedFromName := mime.QEncoding.Encode("utf-8", sanitizeHeader(fromName))
	encodedSubject := mime.QEncoding.Encode("utf-8", sanitizeHeader(subject))

	var buf bytes.Buffer
	fmt.Fprintf(&buf, "From: %s <%s>\r\n", encodedFromName, sanitizeHeader(fromEmail))
	fmt.Fprintf(&buf, "To: %s\r\n", sanitizeHeader(to))
	fmt.Fprintf(&buf, "Subject: %s\r\n", encodedSubject)
	fmt.Fprintf(&buf, "Date: %s\r\n", time.Now().UTC().Format(time.RFC1123Z))
	buf.WriteString("MIME-Version: 1.0\r\n")
	fmt.Fprintf(&buf, "Content-Type: multipart/alternative; boundary=\"%s\"\r\n\r\n", boundary)

	fmt.Fprintf(&buf, "--%s\r\n", boundary)
	buf.WriteString("Content-Type: text/plain; charset=\"utf-8\"\r\n")
	buf.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
	buf.WriteString(textBody)
	buf.WriteString("\r\n\r\n")

	fmt.Fprintf(&buf, "--%s\r\n", boundary)
	buf.WriteString("Content-Type: text/html; charset=\"utf-8\"\r\n")
	buf.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
	buf.WriteString(htmlBody)
	buf.WriteString("\r\n\r\n")

	fmt.Fprintf(&buf, "--%s--\r\n", boundary)
	return buf.Bytes()
}

func sanitizeHeader(v string) string {
	return strings.TrimSpace(strings.NewReplacer("\r", "", "\n", "").Replace(v))
}