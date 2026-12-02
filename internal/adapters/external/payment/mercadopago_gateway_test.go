package payment_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/thumbi/backend/internal/adapters/external/payment"
	"github.com/thumbi/backend/internal/core/domain"
)

func TestMercadoPagoGateway_CreatePaymentIntent(t *testing.T) {
	ctx := context.Background()
	bookingID := uuid.MustParse("01960000-0000-7000-8000-000000000123")

	t.Run("crea preferencia Checkout Pro con monto en unidades mayores y back_urls", func(t *testing.T) {
		var capturedAuth string
		var capturedIdempotency string
		var capturedBody map[string]any

		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, http.MethodPost, r.Method)
			assert.Equal(t, "/checkout/preferences", r.URL.Path)
			capturedAuth = r.Header.Get("Authorization")
			capturedIdempotency = r.Header.Get("X-Idempotency-Key")
			raw, err := io.ReadAll(r.Body)
			require.NoError(t, err)
			require.NoError(t, json.Unmarshal(raw, &capturedBody))

			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{
				"id": "123456789-pref-abc",
				"init_point": "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123456789-pref-abc",
				"sandbox_init_point": "https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=123456789-pref-abc"
			}`))
		}))
		defer server.Close()

		gw, err := payment.NewMercadoPagoGateway(payment.MercadoPagoConfig{
			AccessToken:  "TEST-access-token",
			BaseURL:      server.URL,
			AppURL:       "https://app.thumbi.ar",
			APIPublicURL: "https://api.thumbi.ar",
			SandboxMode:  false,
		})
		require.NoError(t, err)

		res, err := gw.CreatePaymentIntent(ctx, bookingID, domain.MoneyFromCents(402550, domain.CurrencyARS))
		require.NoError(t, err)
		assert.Equal(t, "Bearer TEST-access-token", capturedAuth)
		assert.Equal(t, "thumbi-pref-"+bookingID.String(), capturedIdempotency)
		assert.Equal(t, bookingID.String(), capturedBody["external_reference"])
		assert.Equal(t, "https://api.thumbi.ar/v1/payments/webhook", capturedBody["notification_url"])
		assert.Equal(t, "approved", capturedBody["auto_return"])

		items := capturedBody["items"].([]any)
		firstItem := items[0].(map[string]any)
		assert.Equal(t, float64(4025.5), firstItem["unit_price"])
		assert.Equal(t, "ARS", firstItem["currency_id"])

		assert.Equal(t, "123456789-pref-abc", res.GatewayRef)
		assert.Equal(t, "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123456789-pref-abc", res.CheckoutURL)
		assert.Equal(t, bookingID.String(), res.ExternalReference)
		assert.Equal(t, domain.MoneyFromCents(402550, domain.CurrencyARS), res.Amount)
	})

	t.Run("usa sandbox_init_point cuando SandboxMode está activo", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"id": "pref-sbx-1",
				"init_point": "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-sbx-1",
				"sandbox_init_point": "https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-sbx-1"
			}`))
		}))
		defer server.Close()

		gw, err := payment.NewMercadoPagoGateway(payment.MercadoPagoConfig{
			AccessToken: "TEST-access-token",
			BaseURL:     server.URL,
			SandboxMode: true,
		})
		require.NoError(t, err)

		res, err := gw.CreatePaymentIntent(ctx, bookingID, domain.MoneyFromCents(100000, domain.CurrencyARS))
		require.NoError(t, err)
		assert.Contains(t, res.CheckoutURL, "sandbox.mercadopago.com.ar")
	})
}

func TestMercadoPagoGateway_VerifyAndConfirmPayment(t *testing.T) {
	ctx := context.Background()
	bookingID := uuid.MustParse("01960000-0000-7000-8000-000000000777")

	t.Run("verifica pago aprobado y convierte transaction_amount a centavos", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, http.MethodGet, r.Method)
			assert.Equal(t, "/v1/payments/99887766", r.URL.Path)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"id": 99887766,
				"status": "approved",
				"status_detail": "accredited",
				"external_reference": "` + bookingID.String() + `",
				"transaction_amount": 4025.5,
				"currency_id": "ARS"
			}`))
		}))
		defer server.Close()

		gw, err := payment.NewMercadoPagoGateway(payment.MercadoPagoConfig{
			AccessToken: "TEST-access-token",
			BaseURL:     server.URL,
		})
		require.NoError(t, err)

		verified, err := gw.VerifyPayment(ctx, "99887766")
		require.NoError(t, err)
		assert.True(t, verified.Approved)
		assert.Equal(t, "99887766", verified.PaymentID)
		assert.Equal(t, bookingID.String(), verified.ExternalReference)
		assert.Equal(t, domain.MoneyFromCents(402550, domain.CurrencyARS), verified.Amount)

		ok, err := gw.ConfirmPayment(ctx, "99887766")
		require.NoError(t, err)
		assert.True(t, ok)
	})

	t.Run("rechaza pagos con estado pending o rejected", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"id": 99887767,
				"status": "rejected",
				"external_reference": "` + bookingID.String() + `",
				"transaction_amount": 4025.5,
				"currency_id": "ARS"
			}`))
		}))
		defer server.Close()

		gw, err := payment.NewMercadoPagoGateway(payment.MercadoPagoConfig{
			AccessToken: "TEST-access-token",
			BaseURL:     server.URL,
		})
		require.NoError(t, err)

		ok, err := gw.ConfirmPayment(ctx, "99887767")
		assert.False(t, ok)
		assert.ErrorIs(t, err, domain.ErrPaymentFailed)
	})
}

func TestMercadoPagoGateway_ProcessRefund(t *testing.T) {
	ctx := context.Background()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/v1/payments/99887766/refunds", r.URL.Path)

		var body map[string]any
		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(raw, &body))
		assert.Equal(t, float64(1500), body["amount"])

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{
			"id": 55443322,
			"amount": 1500,
			"status": "approved"
		}`))
	}))
	defer server.Close()

	gw, err := payment.NewMercadoPagoGateway(payment.MercadoPagoConfig{
		AccessToken: "TEST-access-token",
		BaseURL:     server.URL,
	})
	require.NoError(t, err)

	res, err := gw.ProcessRefund(ctx, "99887766", domain.MoneyFromCents(150000, domain.CurrencyARS), "PASSENGER_EARLY")
	require.NoError(t, err)
	assert.Equal(t, "55443322", res.GatewayRefundRef)
	assert.Equal(t, domain.MoneyFromCents(150000, domain.CurrencyARS), res.Amount)
	assert.Equal(t, "succeeded", res.Status)
}
