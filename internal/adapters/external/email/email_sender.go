package email

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/thumbi/backend/internal/core/ports"
)

const (
	DefaultBrevoBaseURL  = "https://api.brevo.com"
	DefaultResendBaseURL = "https://api.resend.com"
)

// Config parametriza el adaptador de correo transaccional de costo $0 (Brevo, Resend o Noop local).
// Para entornos productivos, el dominio de FromAddress debe contar con registros DNS SPF, DKIM y DMARC verificados.
type Config struct {
	Provider    string // "noop" | "brevo" | "resend"
	APIKey      string
	FromAddress string
	FromName    string
	BaseURL     string
	HTTPClient  *http.Client
}

// Sender implementa ports.EmailSender soportando Brevo (300/día gratis), Resend (100/día gratis) y Noop.
type Sender struct {
	provider    string
	apiKey      string
	fromAddress string
	fromName    string
	baseURL     string
	httpClient  *http.Client
}

// NewEmailSender construye el adaptador de correo transaccional.
func NewEmailSender(cfg Config) ports.EmailSender {
	provider := strings.ToLower(strings.TrimSpace(cfg.Provider))
	if provider == "" {
		provider = "noop"
	}

	fromName := strings.TrimSpace(cfg.FromName)
	if fromName == "" {
		fromName = "Thumbi"
	}

	fromAddr := strings.TrimSpace(cfg.FromAddress)
	if fromAddr == "" {
		fromAddr = "no-reply@thumbi.app"
	}

	baseURL := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if baseURL == "" {
		switch provider {
		case "brevo":
			baseURL = DefaultBrevoBaseURL
		case "resend":
			baseURL = DefaultResendBaseURL
		}
	}

	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}

	return &Sender{
		provider:    provider,
		apiKey:      strings.TrimSpace(cfg.APIKey),
		fromAddress: fromAddr,
		fromName:    fromName,
		baseURL:     baseURL,
		httpClient:  client,
	}
}

func (s *Sender) SendVerificationEmail(ctx context.Context, toEmail, firstName, verifyURL, token string) error {
	cleanEmail := strings.TrimSpace(toEmail)
	if cleanEmail == "" {
		return fmt.Errorf("destinatario vacío para correo de verificación")
	}

	greetingName := strings.TrimSpace(firstName)
	if greetingName == "" {
		greetingName = "Hola"
	} else {
		greetingName = "Hola " + greetingName
	}

	subject := "Verificá tu correo electrónico en Thumbi"
	safeGreeting := html.EscapeString(greetingName)
	safeURL := html.EscapeString(strings.TrimSpace(verifyURL))
	safeToken := html.EscapeString(strings.TrimSpace(token))

	htmlBody := fmt.Sprintf(`<!DOCTYPE html>
<html lang="es">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1A1A1A; background-color: #F7F9FA; padding: 24px;">
  <div style="max-width: 520px; margin: 0 auto; background: #FFFFFF; border-radius: 16px; padding: 28px; border: 1px solid #E5E7EB;">
    <h2 style="margin-top: 0; color: #00A896;">%s, verificá tu correo</h2>
    <p style="font-size: 15px; line-height: 1.5; color: #374151;">
      Confirmá tu dirección de correo electrónico para proteger tu cuenta de Thumbi y habilitar todas las funciones de viaje.
    </p>
    <p style="margin: 24px 0;">
      <a href="%s" style="display: inline-block; background: #00A896; color: #FFFFFF; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 10px;">
        Verificar correo
      </a>
    </p>
    <p style="font-size: 13px; color: #6B7280; word-break: break-all;">
      Si el botón no funciona, podés ingresar este código de verificación en la app:<br/>
      <strong>%s</strong>
    </p>
    <p style="font-size: 12px; color: #9CA3AF; margin-bottom: 0;">Si no creaste una cuenta en Thumbi, podés ignorar este mensaje.</p>
  </div>
</body>
</html>`, safeGreeting, safeURL, safeToken)

	textBody := fmt.Sprintf(
		"%s,\n\nConfirmá tu correo en Thumbi ingresando al siguiente enlace:\n%s\n\nCódigo de verificación: %s\n\nSi no creaste una cuenta, ignorá este correo.",
		greetingName, strings.TrimSpace(verifyURL), strings.TrimSpace(token),
	)

	return s.dispatch(ctx, cleanEmail, subject, htmlBody, textBody, "EMAIL_VERIFICATION")
}

func (s *Sender) SendPasswordResetEmail(ctx context.Context, toEmail, firstName, resetURL, token string) error {
	cleanEmail := strings.TrimSpace(toEmail)
	if cleanEmail == "" {
		return fmt.Errorf("destinatario vacío para restablecimiento de contraseña")
	}

	greetingName := strings.TrimSpace(firstName)
	if greetingName == "" {
		greetingName = "Hola"
	} else {
		greetingName = "Hola " + greetingName
	}

	subject := "Restablecé tu contraseña en Thumbi"
	safeGreeting := html.EscapeString(greetingName)
	safeURL := html.EscapeString(strings.TrimSpace(resetURL))
	safeToken := html.EscapeString(strings.TrimSpace(token))

	htmlBody := fmt.Sprintf(`<!DOCTYPE html>
<html lang="es">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1A1A1A; background-color: #F7F9FA; padding: 24px;">
  <div style="max-width: 520px; margin: 0 auto; background: #FFFFFF; border-radius: 16px; padding: 28px; border: 1px solid #E5E7EB;">
    <h2 style="margin-top: 0; color: #00A896;">%s, restablecé tu contraseña</h2>
    <p style="font-size: 15px; line-height: 1.5; color: #374151;">
      Recibimos una solicitud para cambiar tu contraseña en Thumbi. Este enlace es de un solo uso y expira en breve.
    </p>
    <p style="margin: 24px 0;">
      <a href="%s" style="display: inline-block; background: #00A896; color: #FFFFFF; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 10px;">
        Restablecer contraseña
      </a>
    </p>
    <p style="font-size: 13px; color: #6B7280; word-break: break-all;">
      También podés copiar este código de un solo uso:<br/>
      <strong>%s</strong>
    </p>
    <p style="font-size: 12px; color: #9CA3AF; margin-bottom: 0;">Si no solicitaste este cambio, tu contraseña actual seguirá vigente y podés ignorar este mensaje.</p>
  </div>
</body>
</html>`, safeGreeting, safeURL, safeToken)

	textBody := fmt.Sprintf(
		"%s,\n\nPara restablecer tu contraseña en Thumbi abrí el siguiente enlace de un solo uso:\n%s\n\nCódigo: %s\n\nSi no solicitaste este cambio, ignorá este correo.",
		greetingName, strings.TrimSpace(resetURL), strings.TrimSpace(token),
	)

	return s.dispatch(ctx, cleanEmail, subject, htmlBody, textBody, "PASSWORD_RESET")
}

func (s *Sender) dispatch(ctx context.Context, toEmail, subject, htmlBody, textBody, kind string) error {
	switch s.provider {
	case "noop":
		log.Printf("[EMAIL:NOOP] kind=%s to=%s subject=%q", kind, maskEmailForLog(toEmail), subject)
		return nil
	case "brevo":
		return s.sendViaBrevo(ctx, toEmail, subject, htmlBody, textBody)
	case "resend":
		return s.sendViaResend(ctx, toEmail, subject, htmlBody, textBody)
	default:
		return fmt.Errorf("proveedor de correo no soportado: %s", s.provider)
	}
}

func (s *Sender) sendViaBrevo(ctx context.Context, toEmail, subject, htmlBody, textBody string) error {
	if s.apiKey == "" {
		return fmt.Errorf("EMAIL_API_KEY no configurado para Brevo")
	}

	payload := map[string]any{
		"sender": map[string]string{
			"email": s.fromAddress,
			"name":  s.fromName,
		},
		"to": []map[string]string{
			{"email": toEmail},
		},
		"subject":     subject,
		"htmlContent": htmlBody,
		"textContent": textBody,
	}

	return s.postJSON(ctx, s.baseURL+"/v3/smtp/email", map[string]string{
		"api-key": s.apiKey,
	}, payload, "Brevo")
}

func (s *Sender) sendViaResend(ctx context.Context, toEmail, subject, htmlBody, textBody string) error {
	if s.apiKey == "" {
		return fmt.Errorf("EMAIL_API_KEY no configurado para Resend")
	}

	payload := map[string]any{
		"from":    fmt.Sprintf("%s <%s>", s.fromName, s.fromAddress),
		"to":      []string{toEmail},
		"subject": subject,
		"html":    htmlBody,
		"text":    textBody,
	}

	return s.postJSON(ctx, s.baseURL+"/emails", map[string]string{
		"Authorization": "Bearer " + s.apiKey,
	}, payload, "Resend")
}

func (s *Sender) postJSON(ctx context.Context, endpoint string, headers map[string]string, payload any, providerLabel string) error {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("error serializando payload de %s: %w", providerLabel, err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(encoded))
	if err != nil {
		return fmt.Errorf("error creando petición HTTP a %s: %w", providerLabel, err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("error enviando correo vía %s: %w", providerLabel, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		bodyPreview, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("respuesta HTTP %d de %s: %s", resp.StatusCode, providerLabel, strings.TrimSpace(string(bodyPreview)))
	}

	return nil
}

func maskEmailForLog(email string) string {
	parts := strings.SplitN(email, "@", 2)
	if len(parts) != 2 || len(parts[0]) == 0 {
		return "***"
	}
	local := parts[0]
	if len(local) <= 2 {
		return local[:1] + "***@" + parts[1]
	}
	return local[:2] + "***@" + parts[1]
}
