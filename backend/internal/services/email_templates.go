package services

import (
	"bytes"
	"fmt"
	"html/template"
	"strings"
	"time"
)

var argentinaTZ = time.FixedZone("ART", -3*3600)

type TicketCreatedEmailData struct {
	TicketID   string
	ShortCode  string
	Title      string
	CreatedAt  string
	PortalURL  string
}

type AgentReplyEmailData struct {
	TicketID         string
	ShortCode        string
	Title            string
	AgentName        string
	ReplyContent     string
	AttachmentsCount int
	RepliedAt        string
	PortalURL        string
}

type TicketResolvedEmailData struct {
	TicketID       string
	ShortCode      string
	Title          string
	TagsText       string
	ResolverName   string
	ResolutionTime string
	ResolvedAt     string
	PortalURL      string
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

	createdBodyTmpl = template.Must(template.New("created").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Confirmamos que tu solicitud fue registrada correctamente en nuestro sistema de soporte.
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;">
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Número de ticket</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:700;color:#0f172a;">{{.ShortCode}} <span style="font-size:12px;font-weight:400;color:#64748b;">({{.TicketID}})</span></td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Asunto</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:600;color:#0f172a;">{{.Title}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Fecha y hora de creación</td></tr>
  <tr><td style="padding:0;font-size:14px;color:#0f172a;">{{.CreatedAt}}</td></tr>
</table>
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  A partir de ahora recibirás notificaciones automáticas en esta dirección de correo cada vez que un agente responda o actualice tu ticket.
</p>`))

	replyBodyTmpl = template.Must(template.New("reply").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Un agente de soporte ha respondido a tu ticket <strong>{{.ShortCode}}</strong>.
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin-bottom:16px;">
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Asunto: <strong style="color:#0f172a;">{{.Title}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Respondido por: <strong style="color:#0f172a;">{{.AgentName}}</strong></td></tr>
  <tr><td style="padding:3px 0;font-size:13px;color:#64748b;">Fecha y hora: <strong style="color:#0f172a;">{{.RepliedAt}}</strong></td></tr>
</table>
<div style="background-color:#f0fdfa;border-left:4px solid #0f766e;border-radius:6px;padding:14px 16px;font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-line;">{{.ReplyContent}}</div>
{{if gt .AttachmentsCount 0}}
<p style="margin:12px 0 0 0;font-size:13px;color:#0f766e;font-weight:600;">
  Esta respuesta incluye {{.AttachmentsCount}} archivo(s) adjunto(s) disponibles dentro del sistema.
</p>
{{end}}
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  Podés continuar el seguimiento y responder desde el sistema de soporte.
</p>`))

	resolvedBodyTmpl = template.Must(template.New("resolved").Parse(`
<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
  Tu ticket <strong>{{.ShortCode}}</strong> fue marcado como <strong>Resuelto</strong>. A continuación te compartimos el resumen de la atención:
</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;">
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Número de ticket</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:700;color:#0f172a;">{{.ShortCode}} <span style="font-size:12px;font-weight:400;color:#64748b;">({{.TicketID}})</span></td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Tema discutido</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:15px;font-weight:600;color:#0f172a;">{{.Title}}{{if .TagsText}} <span style="font-size:12px;font-weight:500;color:#0f766e;">({{.TagsText}})</span>{{end}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Resuelto por</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;font-weight:600;color:#0f172a;">{{.ResolverName}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Tiempo de resolución</td></tr>
  <tr><td style="padding:0 0 10px 0;font-size:14px;font-weight:600;color:#0f766e;">{{.ResolutionTime}}</td></tr>
  <tr><td style="padding:4px 0;font-size:13px;color:#64748b;">Fecha y hora de resolución</td></tr>
  <tr><td style="padding:0;font-size:14px;color:#0f172a;">{{.ResolvedAt}}</td></tr>
</table>
<p style="margin:16px 0 0 0;font-size:14px;line-height:1.6;color:#334155;">
  Si el inconveniente persiste, podés reabrir este ticket enviando un nuevo comentario desde el sistema. Recordá que los archivos adjuntos permanecen disponibles durante 72 horas desde la resolución.
</p>`))
)

func wrapEmailLayout(headerTitle, portalURL string, bodyHTML string) (string, error) {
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

func renderTicketCreatedEmail(data TicketCreatedEmailData) (subject, htmlBody, textBody string, err error) {
	subject = fmt.Sprintf("[Soporte HSI] Ticket %s creado: %s", data.ShortCode, data.Title)

	var bodyBuf bytes.Buffer
	if err = createdBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Confirmación de creación de ticket", data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	textBody = fmt.Sprintf(
		"Confirmación de creación de ticket\n\n"+
			"Tu solicitud fue registrada correctamente en la Mesa de Ayuda HSI.\n\n"+
			"- Número de ticket: %s (%s)\n"+
			"- Asunto: %s\n"+
			"- Fecha y hora: %s\n\n"+
			"Recibirás respuestas y actualizaciones del ticket en esta dirección de correo.\n"+
			"Seguimiento en el sistema: %s\n",
		data.ShortCode, data.TicketID, data.Title, data.CreatedAt, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}

func renderAgentReplyEmail(data AgentReplyEmailData) (subject, htmlBody, textBody string, err error) {
	subject = fmt.Sprintf("[Soporte HSI] Nueva respuesta en ticket %s: %s", data.ShortCode, data.Title)

	content := strings.TrimSpace(data.ReplyContent)
	if content == "" && data.AttachmentsCount > 0 {
		content = fmt.Sprintf("Se adjuntaron %d archivo(s) en la respuesta.", data.AttachmentsCount)
	}
	if len([]rune(content)) > 1200 {
		runes := []rune(content)
		content = string(runes[:1200]) + "..."
	}
	data.ReplyContent = content

	var bodyBuf bytes.Buffer
	if err = replyBodyTmpl.Execute(&bodyBuf, data); err != nil {
		return "", "", "", err
	}
	htmlBody, err = wrapEmailLayout("Nueva respuesta de soporte", data.PortalURL, bodyBuf.String())
	if err != nil {
		return "", "", "", err
	}

	attNote := ""
	if data.AttachmentsCount > 0 {
		attNote = fmt.Sprintf("\n(Incluye %d archivo(s) adjunto(s) disponibles en el sistema)\n", data.AttachmentsCount)
	}

	textBody = fmt.Sprintf(
		"Nueva respuesta en tu ticket %s (%s)\n\n"+
			"- Asunto: %s\n"+
			"- Agente: %s\n"+
			"- Fecha y hora: %s\n\n"+
			"Respuesta:\n%s\n%s\n"+
			"Podés continuar el seguimiento desde el sistema: %s\n",
		data.ShortCode, data.TicketID, data.Title, data.AgentName, data.RepliedAt, data.ReplyContent, attNote, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}

func renderTicketResolvedEmail(data TicketResolvedEmailData) (subject, htmlBody, textBody string, err error) {
	subject = fmt.Sprintf("[Soporte HSI] Ticket %s resuelto: %s", data.ShortCode, data.Title)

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

	textBody = fmt.Sprintf(
		"Confirmación de ticket resuelto\n\n"+
			"Tu ticket fue marcado como Resuelto.\n\n"+
			"- Número de ticket: %s (%s)\n"+
			"- Tema discutido: %s\n"+
			"- Resuelto por: %s\n"+
			"- Tiempo de resolución: %s\n"+
			"- Fecha y hora de resolución: %s\n\n"+
			"Si el problema persiste, podés reabrirlo respondiendo en el sistema: %s\n",
		data.ShortCode, data.TicketID, topic, data.ResolverName, data.ResolutionTime, data.ResolvedAt, data.PortalURL,
	)
	return subject, htmlBody, textBody, nil
}