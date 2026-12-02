package middleware_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/thumbi/backend/internal/adapters/handlers/http/middleware"
)

func TestWebhookAuthMiddleware_MercadoPagoSignature(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const mpSecret = "mp-webhook-secret-key-32-chars-minimum"
	const fallbackSecret = "thumbi-webhook-secret-key-32-chars-min"

	router := gin.New()
	router.POST("/v1/payments/webhook", middleware.WebhookAuthMiddlewareWithOptions(middleware.WebhookAuthOptions{
		Secret:       fallbackSecret,
		ExtraSecrets: []string{mpSecret},
	}), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	t.Run("acepta firma x-signature válida de Mercado Pago con data.id en query", func(t *testing.T) {
		manifest := "id:99887766;request-id:req-abc-123;ts:1733070000;"
		sig := middleware.ComputeWebhookSignature([]byte(manifest), mpSecret)

		body := []byte(`{"type":"payment","action":"payment.updated","data":{"id":"99887766"}}`)
		req, _ := http.NewRequest(http.MethodPost, "/v1/payments/webhook?data.id=99887766&type=payment", bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-request-id", "req-abc-123")
		req.Header.Set("x-signature", "ts=1733070000,v1="+sig)

		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		assert.Equal(t, http.StatusOK, w.Code)
	})

	t.Run("rechaza firma x-signature alterada", func(t *testing.T) {
		body := []byte(`{"type":"payment","data":{"id":"99887766"}}`)
		req, _ := http.NewRequest(http.MethodPost, "/v1/payments/webhook?data.id=99887766", bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-request-id", "req-abc-123")
		req.Header.Set("x-signature", "ts=1733070000,v1=deadbeef")

		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		assert.Equal(t, http.StatusUnauthorized, w.Code)
	})
}
