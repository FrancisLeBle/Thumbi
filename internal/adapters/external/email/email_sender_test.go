package email

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEmailSender_Noop(t *testing.T) {
	sender := NewEmailSender(Config{Provider: "noop"})
	err := sender.SendVerificationEmail(context.Background(), "ana@example.com", "Ana", "https://thumbi.app/?verify_token=abc", "abc")
	assert.NoError(t, err)

	err = sender.SendPasswordResetEmail(context.Background(), "ana@example.com", "Ana", "https://thumbi.app/?reset_token=xyz", "xyz")
	assert.NoError(t, err)
}

func TestEmailSender_Brevo_SendsExpectedRequestAndEscapesHTML(t *testing.T) {
	var receivedHeader string
	var receivedPath string
	var receivedBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedPath = r.URL.Path
		receivedHeader = r.Header.Get("api-key")
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &receivedBody)
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"messageId":"<brevo-123>"}`))
	}))
	defer srv.Close()

	sender := NewEmailSender(Config{
		Provider:    "brevo",
		APIKey:      "xkeysib-test-secret",
		FromAddress: "no-reply@thumbi.app",
		FromName:    "Thumbi",
		BaseURL:     srv.URL,
	})

	err := sender.SendVerificationEmail(
		context.Background(),
		"user@example.com",
		`<script>alert(1)</script>`,
		"https://thumbi.app/?verify_token=tok123",
		"tok123",
	)
	require.NoError(t, err)
	assert.Equal(t, "/v3/smtp/email", receivedPath)
	assert.Equal(t, "xkeysib-test-secret", receivedHeader)
	assert.NotContains(t, receivedBody["htmlContent"], "<script>")
	assert.Contains(t, receivedBody["htmlContent"], "&lt;script&gt;")
}

func TestEmailSender_Resend_SendsBearerHeaderAndHandlesErrors(t *testing.T) {
	var authHeader string
	var receivedPath string
	statusCode := http.StatusOK

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedPath = r.URL.Path
		authHeader = r.Header.Get("Authorization")
		w.WriteHeader(statusCode)
		_, _ = w.Write([]byte(`{"id":"re_123"}`))
	}))
	defer srv.Close()

	sender := NewEmailSender(Config{
		Provider:    "resend",
		APIKey:      "re_test_secret",
		FromAddress: "no-reply@thumbi.app",
		FromName:    "Thumbi",
		BaseURL:     srv.URL,
	})

	err := sender.SendPasswordResetEmail(
		context.Background(),
		"user@example.com",
		"Carlos",
		"https://thumbi.app/?reset_token=rst123",
		"rst123",
	)
	require.NoError(t, err)
	assert.Equal(t, "/emails", receivedPath)
	assert.Equal(t, "Bearer re_test_secret", authHeader)

	statusCode = http.StatusBadRequest
	err = sender.SendPasswordResetEmail(context.Background(), "user@example.com", "Carlos", "https://thumbi.app/?reset_token=rst123", "rst123")
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "400")
}
