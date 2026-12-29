package services

import (
	"bytes"
	"fmt"
	"html/template"
	"strings"
	"time"
)

var argentinaTZ = time.FixedZone("ART", -3*3600)

type TicketAssignedEmailData struct {
	TicketID    string
	ShortCode   string
	Title       string
	Institution string
	Priority    string
	AgentName   string
	AssignedAt  string
	PortalURL   string
}

type TicketTransferredEmailData struct {
	TicketID      string
	ShortCode     string
	Title         string
	FromAgentName string
	ToAgentName   string
	Reason        string
	TransferredAt string
	PortalURL     string
}

type TicketResolvedEmailData struct {
	TicketID                   string
	ShortCode                  string
	Title                      string
	TagsText                   string
	ResolverName               string
	ResolutionTime             string
	ResolutionSummary          string
	ResolutionAttachmentsCount int
	ResolvedAt                 string
	PortalURL                  string
}

type AgentPendingReplyEmailData struct {
	TicketID         string
	ShortCode        string
	Title            string
	UserName         string
	MessageContent   string
	AttachmentsCount int
	SentAt           string
	IsReopened       bool
	PortalURL        string
}

func FormatArgentinaTime(t time.Time) string {
	return t.In(argentinaTZ).Format("02/01/2006 15:04 hs")
}

func ShortTicketCode(ticketID string) string {
	clean := strings.TrimSpace(ticketID)
	if len(clean) >= 6 {
		return "#" + strings.ToUpper(clean[len(clean)-6:])
	}
	return "#" + strings.ToUpper(clean)
}

func FormatResolutionDuration(d time.Duration) string {
	if d < time.Minute {
		return "Menos de 1 minuto"
	}

	totalMinutes := int(d.Minutes())
	days := totalMinutes / (60 * 24)
	hours := (totalMinutes % (60 * 24)) / 60
	minutes := totalMinutes % 60

	parts := make([]string, 0, 3)
	if days == 1 {
		parts = append(parts, "1 día")
	} else if days > 1 {
		parts = append(parts, fmt.Sprintf("%d días", days))
	}

	if hours == 1 {
		parts = append(parts, "1 hora")
	} else if hours > 1 {
		parts = append(parts, fmt.Sprintf("%d horas", hours))
	}

	if minutes == 1 {
		parts = append(parts, "1 minuto")
	} else if minutes > 1 {
		parts = append(parts, fmt.Sprintf("%d minutos", minutes))
	}

	if len(parts) == 0 {
		return "Menos de 1 minuto"
	}
	if len(parts) == 1 {
		return parts[0]
	}
	return strings.Join(parts[:len(parts)-1], ", ") + " y " + parts[len(parts)-1]
}

const emailLayoutBase = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background-color:#0f766e;padding:22px 24px;color:#ffffff;">
              <p style="margin:0;font-size:12px;letter-spacing:0.6px;text-transform:uppercase;opacity:0.9;">Mesa de Ayuda HSI · La Rioja</p>
              <h1 style="margin:6px 0 0 0;font-size:20px;font-weight:700;line-height:1.3;">{{.HeaderTitle}}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              {{.BodyHTML}}
              {{if .PortalURL}}
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;">
                <tr>
                  <td style="background-color:#0f766e;border-radius:8px;">
                    <a href="{{.PortalURL}}" target="_blank" style="display:inline-block;padding:12px 22px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;">Ir al Sistema de Soporte</a>
                  </td>
                </tr>
              </table>
              {{end}}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.5;">
              Este es un correo automático del Sistema de Soporte de Historia de Salud Integrada (HSI). Por favor, realizá el seguimiento directamente desde la plataforma.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

var (
	layoutTmpl = template.Must(template.New("layout").Parse(emailLayoutBase))

	assignedBodyTmpl = template.Must(template.New("assigned").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Tu solicitud <strong>{{.ShortCode}}</strong> ya fue asignada y está siendo atendida por un agente de soporte.
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;">
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Número de ticket</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:700;color:#0f172a;">{{.ShortCode}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Asunto</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:600;color:#0f172a;">{{.Title}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Agente asignado</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;font-weight:600;color:#0f766e;">{{.AgentName}}</td></tr>
  {{if .Institution}}
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Institución</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;color:#0f172a;">{{.Institution}}</td></tr>
  {{end}}
  {{if .Priority}}
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Prioridad</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;color:#0f172a;">{{.Priority}}</td></tr>
  {{end}}
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Fecha y hora de asignación</td></tr>
  <tr><td style="padding:0;font-size:14px;color:#0f172a;">{{.AssignedAt}}</td></tr>
</table>
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  Podés ingresar a la plataforma para ver los avances y responder al agente asignado.
</p>`))

	transferredBodyTmpl = template.Must(template.New("transferred").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Tu solicitud <strong>{{.ShortCode}}</strong> fue derivada a otro agente especializado para continuar con su atención.
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin-bottom:16px;">
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Número de ticket</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:700;color:#0f172a;">{{.ShortCode}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Asunto</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:600;color:#0f172a;">{{.Title}}</td></tr>
  {{if .FromAgentName}}
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Agente anterior</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;color:#0f172a;">{{.FromAgentName}}</td></tr>
  {{end}}
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Nuevo agente responsable</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;font-weight:600;color:#0f766e;">{{.ToAgentName}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Fecha y hora de derivación</td></tr>
  <tr><td style="padding:0;font-size:14px;color:#0f172a;">{{.TransferredAt}}</td></tr>
</table>
<div style="background-color:#f0fdfa;border-left:4px solid #0f766e;border-radius:6px;padding:14px 16px;">
  <p style="margin:0 0 4px 0;font-size:12px;font-weight:700;text-transform:uppercase;color:#0f766e;">Motivo de la transferencia</p>
  <p style="margin:0;font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-line;">{{.Reason}}</p>
</div>
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  El nuevo agente ya cuenta con todo el historial de tu ticket para continuar ayudándote desde la plataforma.
</p>`))

	resolvedBodyTmpl = template.Must(template.New("resolved").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Tu ticket <strong>{{.ShortCode}}</strong> fue marcado como <strong>Resuelto</strong>. A continuación te compartimos el resumen de la atención:
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin-bottom:16px;">
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Número de ticket</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:700;color:#0f172a;">{{.ShortCode}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Tema discutido</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:600;color:#0f172a;">{{.Title}}{{if .TagsText}} <span style="font-size:12px;font-weight:500;color:#0f766e;">({{.TagsText}})</span>{{end}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Resuelto por</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;font-weight:600;color:#0f172a;">{{.ResolverName}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Tiempo de resolución</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;font-weight:600;color:#0f766e;">{{.ResolutionTime}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Fecha y hora de resolución</td></tr>
  <tr><td style="padding:0;font-size:14px;color:#0f172a;">{{.ResolvedAt}}</td></tr>
</table>
{{if .ResolutionSummary}}
<div style="background-color:#f0fdfa;border-left:4px solid #0f766e;border-radius:6px;padding:14px 16px;">
  <p style="margin:0 0 6px 0;font-size:12px;font-weight:700;text-transform:uppercase;color:#0f766e;">Resolución proporcionada por el agente</p>
  <p style="margin:0;font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-line;">{{.ResolutionSummary}}</p>
  {{if gt .ResolutionAttachmentsCount 0}}
  <p style="margin:8px 0 0 0;font-size:12px;color:#0f766e;font-weight:600;">
    Incluye {{.ResolutionAttachmentsCount}} archivo(s) adjunto(s) disponibles en el sistema.
  </p>
  {{end}}
</div>
{{end}}
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  Si el inconveniente persiste, podés reabrir este ticket enviando un nuevo comentario desde el sistema. Recordá que los archivos adjuntos permanecen disponibles durante 72 horas desde la resolución.
</p>`))

	agentPendingBodyTmpl = template.Must(template.New("agent_pending").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  {{if .IsReopened}}
  El usuario <strong>{{.UserName}}</strong> reabrió el ticket <strong>{{.ShortCode}}</strong> y dejó un mensaje pendiente de respuesta.
  {{else}}
  Tenés una nueva respuesta pendiente de atención en el ticket <strong>{{.ShortCode}}</strong>.
  {{end}}
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin-bottom:16px;">
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Número de ticket: <strong style="color:#0f172a;">{{.ShortCode}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Asunto: <strong style="color:#0f172a;">{{.Title}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Usuario: <strong style="color:#0f172a;">{{.UserName}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Recibido: <strong style="color:#0f172a;">{{.SentAt}}</strong></td></tr>
</table>
<div style="background-color:#f8fafc;border-left:4px solid #0f766e;border-radius:6px;padding:14px 16px;">
  <p style="margin:0 0 6px 0;font-size:12px;font-weight:700;text-transform:uppercase;color:#0f766e;">Último mensaje recibido</p>
  <p style="margin:0;font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-line;">{{.MessageContent}}</p>
  {{if gt .AttachmentsCount 0}}
  <p style="margin:8px 0 0 0;font-size:12px;color:#0f766e;font-weight:600;">
    El mensaje incluye {{.AttachmentsCount}} archivo(s) adjunto(s).
  </p>
  {{end}}
</div>
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  Ingresá al panel de soporte para responder esta conversación.
</p>`))
)

func wrapEmailLayout(headerTitle, portalURL, bodyHTML string) (string, error) {
	var out bytes.Buffer
	err := layoutTmpl.Execute(&out, struct {
		HeaderTitle string
		PortalURL   string
		BodyHTML    template.HTML
	}{
		HeaderTitle: headerTitle,
		PortalURL:   portalURL,
		BodyHTML:    template.HTML(bodyHTML),
	})
	return out.String(), err
}

func truncateEmailSnippet(raw string, attachmentsCount int) string {
	content := strings.TrimSpace(raw)
	if content == "" && attachmentsCount > 0 {
		return fmt.Sprintf("Se adjuntaron %d archivo(s) en el mensaje.", attachmentsCount)
	}
	runes := []rune(content)
	if len(runes) > 1200 {
		return string(runes[:1200]) + "..."
	}
	return content
}

func renderTicketAssignedEmail(data TicketAssignedEmailData) (subject, htmlBody, textBody string, err error) {
	subject = fmt.Sprintf("[Soporte HSI] Ticket %s asignado: %s", data.ShortCode, data.Title)

	var bodyBuf bytes.Buffer
	if err = assignedBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Tu ticket está siendo atendido", data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	textBody = fmt.Sprintf(
		"Tu ticket está siendo atendido\n\n"+
			"Tu solicitud fue asignada a un agente de soporte.\n\n"+
			"- Número de ticket: %s\n"+
			"- Asunto: %s\n"+
			"- Agente asignado: %s\n"+
			"- Institución: %s\n"+
			"- Prioridad: %s\n"+
			"- Fecha y hora: %s\n\n"+
			"Seguimiento en el sistema: %s\n",
		data.ShortCode, data.Title, data.AgentName, data.Institution, data.Priority, data.AssignedAt, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}

func renderTicketTransferredEmail(data TicketTransferredEmailData) (subject, htmlBody, textBody string, err error) {
	subject = fmt.Sprintf("[Soporte HSI] Ticket %s derivado a otro agente: %s", data.ShortCode, data.Title)

	if strings.TrimSpace(data.Reason) == "" {
		data.Reason = "Derivación interna para continuar la atención especializada."
	}

	var bodyBuf bytes.Buffer
	if err = transferredBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Tu ticket fue transferido", data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	textBody = fmt.Sprintf(
		"Tu ticket fue transferido\n\n"+
			"Tu solicitud fue derivada a otro agente de soporte.\n\n"+
			"- Número de ticket: %s\n"+
			"- Asunto: %s\n"+
			"- Agente anterior: %s\n"+
			"- Nuevo agente responsable: %s\n"+
			"- Motivo de la transferencia: %s\n"+
			"- Fecha y hora: %s\n\n"+
			"Seguimiento en el sistema: %s\n",
		data.ShortCode, data.Title, data.FromAgentName, data.ToAgentName, data.Reason, data.TransferredAt, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}

func renderTicketResolvedEmail(data TicketResolvedEmailData) (subject, htmlBody, textBody string, err error) {
	subject = fmt.Sprintf("[Soporte HSI] Ticket %s resuelto: %s", data.ShortCode, data.Title)

	data.ResolutionSummary = truncateEmailSnippet(data.ResolutionSummary, data.ResolutionAttachmentsCount)

	var bodyBuf bytes.Buffer
	if err = resolvedBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Ticket resuelto", data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	topic := data.Title
	if data.TagsText != "" {
		topic = fmt.Sprintf("%s (%s)", data.Title, data.TagsText)
	}

	resolutionBlock := ""
	if data.ResolutionSummary != "" {
		resolutionBlock = fmt.Sprintf("\nResolución proporcionada por el agente:\n%s\n", data.ResolutionSummary)
	}

	textBody = fmt.Sprintf(
		"Confirmación de ticket resuelto\n\n"+
			"Tu ticket fue marcado como Resuelto.\n\n"+
			"- Número de ticket: %s\n"+
			"- Tema discutido: %s\n"+
			"- Resuelto por: %s\n"+
			"- Tiempo de resolución: %s\n"+
			"- Fecha y hora de resolución: %s\n"+
			"%s\n"+
			"Si el problema persiste, podés reabrirlo respondiendo en el sistema: %s\n",
		data.ShortCode, topic, data.ResolverName, data.ResolutionTime, data.ResolvedAt, resolutionBlock, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}

func renderAgentPendingReplyEmail(data AgentPendingReplyEmailData) (subject, htmlBody, textBody string, err error) {
	headerTitle := "Conversación pendiente de respuesta"
	if data.IsReopened {
		subject = fmt.Sprintf("[Soporte HSI] Ticket %s reabierto por el usuario: %s", data.ShortCode, data.Title)
		headerTitle = "Ticket reabierto · Atención requerida"
	} else {
		subject = fmt.Sprintf("[Soporte HSI] Respuesta pendiente en ticket %s: %s", data.ShortCode, data.Title)
	}

	data.MessageContent = truncateEmailSnippet(data.MessageContent, data.AttachmentsCount)

	var bodyBuf bytes.Buffer
	if err = agentPendingBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout(headerTitle, data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	attNote := ""
	if data.AttachmentsCount > 0 {
		attNote = fmt.Sprintf("\n(Incluye %d archivo(s) adjunto(s))\n", data.AttachmentsCount)
	}

	intro := "Tenés una conversación pendiente de respuesta."
	if data.IsReopened {
		intro = "El usuario reabrió un ticket resuelto y dejó un nuevo mensaje pendiente."
	}

	textBody = fmt.Sprintf(
		"%s\n\n"+
			"- Número de ticket: %s\n"+
			"- Asunto: %s\n"+
			"- Usuario: %s\n"+
			"- Recibido: %s\n\n"+
			"Último mensaje:\n%s\n%s\n"+
			"Responder desde el sistema: %s\n",
		intro, data.ShortCode, data.Title, data.UserName, data.SentAt, data.MessageContent, attNote, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}

type VerificationCodeEmailData struct {
	UserName       string
	Code           string
	ExpiresMinutes int
	PortalURL      string
}

var verificationCodeBodyTmpl = template.Must(template.New("verification_code").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Hola <strong>{{.UserName}}</strong>,
</p>
<p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;">
  Ingresá el siguiente código de 6 dígitos en el Sistema de Soporte HSI para confirmar tu correo electrónico y activar las notificaciones:
</p>
<div style="text-align:center;margin:22px 0;">
  <span style="display:inline-block;background-color:#f0fdfa;border:2px solid #0f766e;border-radius:10px;padding:14px 28px;font-size:30px;font-weight:700;letter-spacing:8px;color:#0f172a;font-family:monospace;">{{.Code}}</span>
</div>
<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#334155;">
  Este código es válido durante <strong>{{.ExpiresMinutes}} minutos</strong> y es de uso personal.
</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
  Si no solicitaste asociar este correo a tu cuenta de soporte, podés ignorar este mensaje.
</p>`))

func renderVerificationCodeEmail(data VerificationCodeEmailData) (subject, htmlBody, textBody string, err error) {
	if strings.TrimSpace(data.UserName) == "" {
		data.UserName = "Usuario HSI"
	}
	if data.ExpiresMinutes <= 0 {
		data.ExpiresMinutes = 15
	}

	subject = fmt.Sprintf("[Soporte HSI] Código de verificación: %s", data.Code)

	var bodyBuf bytes.Buffer
	if err = verificationCodeBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Verificá tu correo electrónico", "", bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	textBody = fmt.Sprintf(
		"Verificación de correo electrónico - Soporte HSI\n\n"+
			"Hola %s,\n\n"+
			"Tu código de verificación de 6 dígitos es: %s\n\n"+
			"Este código vence en %d minutos.\n"+
			"Si no solicitaste esta verificación, podés ignorar este mensaje.\n",
		data.UserName, data.Code, data.ExpiresMinutes,
	)
	return subject, htmlBody, textBody, nil
}

type NewTicketForAgentEmailData struct {
	TicketID         string
	ShortCode        string
	Title            string
	Description      string
	Institution      string
	Priority         string
	TagsText         string
	UserName         string
	AttachmentsCount int
	CreatedAt        string
	PortalURL        string
}

var newTicketAgentBodyTmpl = template.Must(template.New("new_ticket_agent").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Ingresó un nuevo ticket de soporte <strong>{{.ShortCode}}</strong> disponible para tomar y atender.
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin-bottom:16px;">
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Número de ticket: <strong style="color:#0f172a;">{{.ShortCode}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Asunto: <strong style="color:#0f172a;">{{.Title}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Usuario: <strong style="color:#0f172a;">{{.UserName}}</strong></td></tr>
  {{if .Institution}}
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Institución: <strong style="color:#0f172a;">{{.Institution}}</strong></td></tr>
  {{end}}
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Prioridad: <strong style="color:#0f766e;">{{.Priority}}</strong></td></tr>
  {{if .TagsText}}
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Etiquetas: <strong style="color:#0f172a;">{{.TagsText}}</strong></td></tr>
  {{end}}
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Creado: <strong style="color:#0f172a;">{{.CreatedAt}}</strong></td></tr>
</table>
<div style="background-color:#f0fdfa;border-left:4px solid #0f766e;border-radius:6px;padding:14px 16px;">
  <p style="margin:0 0 6px 0;font-size:12px;font-weight:700;text-transform:uppercase;color:#0f766e;">Descripción del incidente</p>
  <p style="margin:0;font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-line;">{{.Description}}</p>
  {{if gt .AttachmentsCount 0}}
  <p style="margin:8px 0 0 0;font-size:12px;color:#0f766e;font-weight:600;">
    Incluye {{.AttachmentsCount}} archivo(s) adjunto(s) disponibles en el sistema.
  </p>
  {{end}}
</div>
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  Ingresá al panel de soporte para tomar este ticket y responder al usuario.
</p>`))

func renderNewTicketForAgentEmail(data NewTicketForAgentEmailData) (subject, htmlBody, textBody string, err error) {
	if strings.TrimSpace(data.Priority) == "" {
		data.Priority = "Media"
	}
	if strings.TrimSpace(data.UserName) == "" {
		data.UserName = "Usuario HSI"
	}

	subject = fmt.Sprintf("[Soporte HSI] Nuevo ticket %s (%s): %s", data.ShortCode, data.Priority, data.Title)
	data.Description = truncateEmailSnippet(data.Description, data.AttachmentsCount)

	var bodyBuf bytes.Buffer
	if err = newTicketAgentBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Nuevo ticket de soporte", data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	attNote := ""
	if data.AttachmentsCount > 0 {
		attNote = fmt.Sprintf("\n(Incluye %d archivo(s) adjunto(s))\n", data.AttachmentsCount)
	}

	textBody = fmt.Sprintf(
		"Nuevo ticket de soporte disponible para atención\n\n"+
			"- Número de ticket: %s\n"+
			"- Asunto: %s\n"+
			"- Usuario: %s\n"+
			"- Institución: %s\n"+
			"- Prioridad: %s\n"+
			"- Etiquetas: %s\n"+
			"- Creado: %s\n\n"+
			"Descripción:\n%s\n%s\n"+
			"Ingresar al panel de soporte: %s\n",
		data.ShortCode, data.Title, data.UserName, data.Institution, data.Priority, data.TagsText, data.CreatedAt, data.Description, attNote, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}