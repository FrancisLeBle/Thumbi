package middleware

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

const (
	// Encabezados estándar de webhook admitidos
	HeaderWebhookSignature      = "X-Webhook-Signature"
	HeaderSignatureSHA256       = "X-Signature-SHA256"
	HeaderWebhookSecret         = "X-Webhook-Secret"
	HeaderMercadoPagoSignature  = "x-signature"
	HeaderMercadoPagoRequestID  = "x-request-id"
)

// WebhookAuthOptions opciones avanzadas de configuración para WebhookAuthMiddleware
type WebhookAuthOptions struct {
	Secret        string
	ExtraSecrets  []string
	AllowedIPs    []string
	AllowLoopback bool
}

// WebhookAuthMiddleware protege los endpoints de callbacks y webhooks de revisión o pasarela de pagos.
func WebhookAuthMiddleware(secret string, allowedIPs ...string) gin.HandlerFunc {
	return WebhookAuthMiddlewareWithOptions(WebhookAuthOptions{
		Secret:     secret,
		AllowedIPs: allowedIPs,
	})
}

// WebhookAuthMiddlewareWithOptions valida webhooks firmados permitiendo múltiples secretos configurados (ej. WEBHOOK_SECRET y MERCADOPAGO_WEBHOOK_SECRET).
func WebhookAuthMiddlewareWithOptions(opts WebhookAuthOptions) gin.HandlerFunc {
	secrets := collectValidSecrets(opts.Secret, opts.ExtraSecrets...)
	if len(secrets) == 0 {
		panic("error de seguridad crítico: WebhookAuthMiddleware requiere al menos un secreto no vacío")
	}

	return func(c *gin.Context) {
		// 1. Validación opcional por IP si se configuran redes o IPs permitidas
		if len(opts.AllowedIPs) > 0 {
			clientIP := c.ClientIP()
			ipAllowed := false
			parsedClientIP := net.ParseIP(clientIP)

			for _, allowed := range opts.AllowedIPs {
				if strings.Contains(allowed, "/") {
					_, ipNet, err := net.ParseCIDR(allowed)
					if err == nil && parsedClientIP != nil && ipNet.Contains(parsedClientIP) {
						ipAllowed = true
						break
					}
				} else if clientIP == allowed {
					ipAllowed = true
					break
				}
			}

			if !ipAllowed {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
					"error": "acceso denegado: dirección IP de origen no autorizada para el webhook",
					"code":  "FORBIDDEN_IP",
				})
				return
			}
		}

		// 2. Comprobar firma oficial de Mercado Pago ('x-signature: ts=...,v1=...') + 'x-request-id'
		mpSigHeader := c.GetHeader(HeaderMercadoPagoSignature)
		if mpSigHeader != "" {
			bodyBytes, err := io.ReadAll(c.Request.Body)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{
					"error": "error al leer el cuerpo de la solicitud para validar firma de Mercado Pago",
					"code":  "INVALID_BODY",
				})
				return
			}
			c.Request.Body = io.NopCloser(bytes.NewBuffer(bodyBytes))

			ts, v1, ok := parseMercadoPagoSignatureHeader(mpSigHeader)
			if !ok {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
					"error": "formato de firma x-signature de Mercado Pago inválido",
					"code":  "INVALID_WEBHOOK_SIGNATURE",
				})
				return
			}

			dataID := extractMercadoPagoDataID(c, bodyBytes)
			requestID := strings.TrimSpace(c.GetHeader(HeaderMercadoPagoRequestID))
			manifest := buildMercadoPagoManifest(dataID, requestID, ts)

			for _, s := range secrets {
				expectedSigHex := ComputeWebhookSignature([]byte(manifest), s)
				if subtle.ConstantTimeCompare([]byte(strings.ToLower(v1)), []byte(strings.ToLower(expectedSigHex))) == 1 {
					c.Set("webhook_authenticated", true)
					c.Set("webhook_auth_type", "mercadopago_hmac_sha256")
					c.Next()
					return
				}
			}

			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "firma x-signature de Mercado Pago inválida",
				"code":  "INVALID_WEBHOOK_SIGNATURE",
			})
			return
		}

		// 3. Comprobar firma HMAC-SHA256 genérica si está presente
		sigHeader := c.GetHeader(HeaderWebhookSignature)
		if sigHeader == "" {
			sigHeader = c.GetHeader(HeaderSignatureSHA256)
		}

		if sigHeader != "" {
			bodyBytes, err := io.ReadAll(c.Request.Body)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{
					"error": "error al leer el cuerpo de la solicitud para validar firma",
					"code":  "INVALID_BODY",
				})
				return
			}
			c.Request.Body = io.NopCloser(bytes.NewBuffer(bodyBytes))

			cleanSig := strings.TrimSpace(sigHeader)
			lowerSig := strings.ToLower(cleanSig)
			if strings.HasPrefix(lowerSig, "sha256=") || strings.HasPrefix(lowerSig, "sha256:") {
				cleanSig = cleanSig[7:]
			}

			for _, s := range secrets {
				expectedSigHex := ComputeWebhookSignature(bodyBytes, s)
				if subtle.ConstantTimeCompare([]byte(strings.ToLower(cleanSig)), []byte(strings.ToLower(expectedSigHex))) == 1 {
					c.Set("webhook_authenticated", true)
					c.Set("webhook_auth_type", "hmac_sha256")
					c.Next()
					return
				}
			}

			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "firma HMAC del webhook inválida",
				"code":  "INVALID_WEBHOOK_SIGNATURE",
			})
			return
		}

		// 4. Comprobar secreto compartido en encabezado 'X-Webhook-Secret'
		secretHeader := c.GetHeader(HeaderWebhookSecret)
		if secretHeader != "" {
			for _, s := range secrets {
				if subtle.ConstantTimeCompare([]byte(secretHeader), []byte(s)) == 1 {
					c.Set("webhook_authenticated", true)
					c.Set("webhook_auth_type", "shared_secret_header")
					c.Next()
					return
				}
			}

			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "secreto de webhook proporcionado en encabezado es inválido",
				"code":  "INVALID_WEBHOOK_SECRET",
			})
			return
		}

		// 5. Comprobar secreto en 'Authorization: Bearer <secret>'
		authHeader := c.GetHeader("Authorization")
		if authHeader != "" {
			parts := strings.SplitN(authHeader, " ", 2)
			if len(parts) == 2 && strings.EqualFold(parts[0], "Bearer") {
				token := strings.TrimSpace(parts[1])
				for _, s := range secrets {
					if subtle.ConstantTimeCompare([]byte(token), []byte(s)) == 1 {
						c.Set("webhook_authenticated", true)
						c.Set("webhook_auth_type", "bearer_secret")
						c.Next()
						return
					}
				}
			}
		}

		// 6. Rechazar llamada anónima
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
			"error": "autenticación requerida para el webhook: proporcione 'x-signature', 'X-Webhook-Signature', 'X-Webhook-Secret' o 'Authorization: Bearer <secret>'",
			"code":  "UNAUTHORIZED_WEBHOOK",
		})
	}
}

func collectValidSecrets(primary string, extra ...string) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0, 1+len(extra))
	for _, candidate := range append([]string{primary}, extra...) {
		trimmed := strings.TrimSpace(candidate)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func parseMercadoPagoSignatureHeader(header string) (ts, v1 string, ok bool) {
	parts := strings.Split(header, ",")
	for _, part := range parts {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(kv[0]))
		val := strings.TrimSpace(kv[1])
		switch key {
		case "ts":
			ts = val
		case "v1":
			v1 = val
		}
	}
	return ts, v1, ts != "" && v1 != ""
}

func extractMercadoPagoDataID(c *gin.Context, bodyBytes []byte) string {
	if q := strings.TrimSpace(c.Query("data.id")); q != "" {
		return strings.ToLower(q)
	}
	if q := strings.TrimSpace(c.Query("id")); q != "" {
		return strings.ToLower(q)
	}
	var payload struct {
		Data *struct {
			ID json.RawMessage `json:"id"`
		} `json:"data"`
	}
	if len(bodyBytes) > 0 && json.Unmarshal(bodyBytes, &payload) == nil && payload.Data != nil && len(payload.Data.ID) > 0 {
		raw := strings.Trim(strings.TrimSpace(string(payload.Data.ID)), `"`)
		if raw != "" {
			return strings.ToLower(raw)
		}
	}
	return ""
}

func buildMercadoPagoManifest(dataID, requestID, ts string) string {
	var b strings.Builder
	if dataID != "" {
		b.WriteString(fmt.Sprintf("id:%s;", dataID))
	}
	if requestID != "" {
		b.WriteString(fmt.Sprintf("request-id:%s;", requestID))
	}
	if ts != "" {
		b.WriteString(fmt.Sprintf("ts:%s;", ts))
	}
	return b.String()
}

// ComputeWebhookSignature genera la firma hexadecimal HMAC-SHA256 de un payload dado y secreto
func ComputeWebhookSignature(payload []byte, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(payload)
	return hex.EncodeToString(mac.Sum(nil))
}
