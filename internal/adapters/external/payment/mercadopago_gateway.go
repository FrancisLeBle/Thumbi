package payment

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

const defaultMercadoPagoBaseURL = "https://api.mercadopago.com"

// MercadoPagoConfig parámetros de configuración para el adaptador oficial de Mercado Pago (Checkout Pro + Payments API).
type MercadoPagoConfig struct {
	AccessToken  string
	BaseURL      string
	AppURL       string
	APIPublicURL string
	SandboxMode  bool
	HTTPClient   *http.Client
}

// MercadoPagoGateway implementa ports.PaymentGateway y ports.PaymentVerifier contra la API REST de Mercado Pago.
type MercadoPagoGateway struct {
	accessToken  string
	baseURL      string
	appURL       string
	apiPublicURL string
	sandboxMode  bool
	httpClient   *http.Client
}

var (
	_ ports.PaymentGateway  = (*MercadoPagoGateway)(nil)
	_ ports.PaymentVerifier = (*MercadoPagoGateway)(nil)
)

// NewMercadoPagoGateway crea una instancia del adaptador real de Mercado Pago Argentina.
func NewMercadoPagoGateway(cfg MercadoPagoConfig) (*MercadoPagoGateway, error) {
	token := strings.TrimSpace(cfg.AccessToken)
	if token == "" {
		return nil, fmt.Errorf("%w: MERCADOPAGO_ACCESS_TOKEN es obligatorio", domain.ErrPaymentFailed)
	}

	baseURL := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if baseURL == "" {
		baseURL = defaultMercadoPagoBaseURL
	}

	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}

	return &MercadoPagoGateway{
		accessToken:  token,
		baseURL:      baseURL,
		appURL:       strings.TrimRight(strings.TrimSpace(cfg.AppURL), "/"),
		apiPublicURL: strings.TrimRight(strings.TrimSpace(cfg.APIPublicURL), "/"),
		sandboxMode:  cfg.SandboxMode,
		httpClient:   client,
	}, nil
}

type mpPreferenceItem struct {
	ID         string  `json:"id"`
	Title      string  `json:"title"`
	Quantity   int     `json:"quantity"`
	CurrencyID string  `json:"currency_id"`
	UnitPrice  float64 `json:"unit_price"`
}

type mpBackURLs struct {
	Success string `json:"success,omitempty"`
	Failure string `json:"failure,omitempty"`
	Pending string `json:"pending,omitempty"`
}

type mpCreatePreferenceRequest struct {
	Items              []mpPreferenceItem `json:"items"`
	ExternalReference  string             `json:"external_reference"`
	BackURLs           *mpBackURLs        `json:"back_urls,omitempty"`
	AutoReturn         string             `json:"auto_return,omitempty"`
	NotificationURL    string             `json:"notification_url,omitempty"`
	StatementDescriptor string            `json:"statement_descriptor,omitempty"`
	Expires            bool               `json:"expires"`
	ExpirationDateTo   string             `json:"expiration_date_to,omitempty"`
}

type mpCreatePreferenceResponse struct {
	ID               string `json:"id"`
	InitPoint        string `json:"init_point"`
	SandboxInitPoint string `json:"sandbox_init_point"`
}

type mpPaymentResponse struct {
	ID                json.Number `json:"id"`
	Status            string      `json:"status"`
	StatusDetail      string      `json:"status_detail"`
	ExternalReference string      `json:"external_reference"`
	TransactionAmount float64     `json:"transaction_amount"`
	CurrencyID        string      `json:"currency_id"`
	Order             *struct {
		ID json.Number `json:"id"`
	} `json:"order,omitempty"`
	Metadata map[string]any `json:"metadata,omitempty"`
}

type mpRefundRequest struct {
	Amount float64 `json:"amount,omitempty"`
}

type mpRefundResponse struct {
	ID     json.Number `json:"id"`
	Amount float64     `json:"amount"`
	Status string      `json:"status"`
}

// CreatePaymentIntent crea una preferencia de Checkout Pro en Mercado Pago con external_reference=bookingID.
func (g *MercadoPagoGateway) CreatePaymentIntent(ctx context.Context, bookingID uuid.UUID, amount domain.Money) (*ports.PaymentIntentResult, error) {
	if bookingID == uuid.Nil {
		return nil, domain.ErrBookingNotFound
	}
	if !amount.IsPositive() {
		return nil, domain.ErrPriceExceedsCapPrice
	}
	cur, err := domain.ParseCurrency(string(amount.Currency))
	if err != nil {
		return nil, err
	}

	unitPriceMajor := centsToMajor(amount.Amount)
	reqBody := mpCreatePreferenceRequest{
		Items: []mpPreferenceItem{
			{
				ID:         bookingID.String(),
				Title:      "Reserva de asiento en Thumbi",
				Quantity:   1,
				CurrencyID: cur.String(),
				UnitPrice:  unitPriceMajor,
			},
		},
		ExternalReference:   bookingID.String(),
		StatementDescriptor: "THUMBI",
		Expires:             true,
		ExpirationDateTo:    time.Now().UTC().Add(domain.DefaultBookingTTL).Format("2006-01-02T15:04:05.000Z"),
	}

	if g.appURL != "" {
		reqBody.BackURLs = &mpBackURLs{
			Success: fmt.Sprintf("%s/?mp_status=approved&booking_id=%s", g.appURL, url.QueryEscape(bookingID.String())),
			Failure: fmt.Sprintf("%s/?mp_status=failure&booking_id=%s", g.appURL, url.QueryEscape(bookingID.String())),
			Pending: fmt.Sprintf("%s/?mp_status=pending&booking_id=%s", g.appURL, url.QueryEscape(bookingID.String())),
		}
		if strings.HasPrefix(strings.ToLower(g.appURL), "https://") {
			reqBody.AutoReturn = "approved"
		}
	}

	if g.apiPublicURL != "" && strings.HasPrefix(strings.ToLower(g.apiPublicURL), "https://") {
		reqBody.NotificationURL = g.apiPublicURL + "/v1/payments/webhook"
	}

	payloadBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("%w: error serializando preferencia de Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}

	endpoint := g.baseURL + "/checkout/preferences"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payloadBytes))
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrPaymentFailed, err)
	}
	req.Header.Set("Authorization", "Bearer "+g.accessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Idempotency-Key", "thumbi-pref-"+bookingID.String())

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: error conectando con Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}
	defer resp.Body.Close()

	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("%w: error leyendo respuesta de Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: Mercado Pago devolvió HTTP %d al crear preferencia", domain.ErrPaymentFailed, resp.StatusCode)
	}

	var parsed mpCreatePreferenceResponse
	if err := json.Unmarshal(rawResp, &parsed); err != nil {
		return nil, fmt.Errorf("%w: respuesta inválida de Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}
	if strings.TrimSpace(parsed.ID) == "" {
		return nil, fmt.Errorf("%w: Mercado Pago no devolvió preference id", domain.ErrPaymentFailed)
	}

	checkoutURL := strings.TrimSpace(parsed.InitPoint)
	if g.sandboxMode && strings.TrimSpace(parsed.SandboxInitPoint) != "" {
		checkoutURL = strings.TrimSpace(parsed.SandboxInitPoint)
	}

	return &ports.PaymentIntentResult{
		GatewayRef:        parsed.ID,
		CheckoutURL:       checkoutURL,
		ExternalReference: bookingID.String(),
		Amount:            domain.MoneyFromCents(amount.Amount, cur),
		Currency:          cur,
		Status:            "requires_payment_method",
	}, nil
}

// VerifyPayment consulta GET /v1/payments/{id} en Mercado Pago y retorna el estado autoritativo verificado.
func (g *MercadoPagoGateway) VerifyPayment(ctx context.Context, paymentRef string) (*ports.VerifiedPayment, error) {
	cleanRef := strings.TrimSpace(paymentRef)
	if cleanRef == "" {
		return nil, domain.ErrPaymentFailed
	}

	endpoint := fmt.Sprintf("%s/v1/payments/%s", g.baseURL, url.PathEscape(cleanRef))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrPaymentFailed, err)
	}
	req.Header.Set("Authorization", "Bearer "+g.accessToken)
	req.Header.Set("Accept", "application/json")

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: error consultando pago en Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}
	defer resp.Body.Close()

	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("%w: error leyendo respuesta de pago de Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, domain.ErrInvalidPaymentGatewayRef
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: Mercado Pago devolvió HTTP %d consultando el pago", domain.ErrPaymentFailed, resp.StatusCode)
	}

	var parsed mpPaymentResponse
	if err := json.Unmarshal(rawResp, &parsed); err != nil {
		return nil, fmt.Errorf("%w: JSON de pago de Mercado Pago inválido: %v", domain.ErrPaymentFailed, err)
	}

	cur, err := domain.ParseCurrency(parsed.CurrencyID)
	if err != nil {
		return nil, err
	}

	paymentID := strings.TrimSpace(parsed.ID.String())
	if paymentID == "" {
		paymentID = cleanRef
	}

	prefID := ""
	if parsed.Metadata != nil {
		if v, ok := parsed.Metadata["preference_id"].(string); ok {
			prefID = strings.TrimSpace(v)
		}
	}

	amountCents := int64(math.Round(parsed.TransactionAmount * 100))
	status := strings.ToLower(strings.TrimSpace(parsed.Status))

	return &ports.VerifiedPayment{
		PaymentID:         paymentID,
		PreferenceID:      prefID,
		ExternalReference: strings.TrimSpace(parsed.ExternalReference),
		Status:            status,
		Amount:            domain.MoneyFromCents(amountCents, cur),
		Currency:          cur,
		Approved:          status == "approved",
	}, nil
}

// ConfirmPayment valida contra Mercado Pago si el pago fue acreditado (status == "approved").
func (g *MercadoPagoGateway) ConfirmPayment(ctx context.Context, gatewayRef string) (bool, error) {
	verified, err := g.VerifyPayment(ctx, gatewayRef)
	if err != nil {
		return false, err
	}
	if !verified.Approved {
		return false, fmt.Errorf("%w: estado de pago en Mercado Pago=%s", domain.ErrPaymentFailed, verified.Status)
	}
	return true, nil
}

// ProcessRefund ejecuta un reintegro total o parcial contra POST /v1/payments/{id}/refunds.
func (g *MercadoPagoGateway) ProcessRefund(ctx context.Context, gatewayRef string, amount domain.Money, reason string) (*ports.RefundResult, error) {
	cleanRef := strings.TrimSpace(gatewayRef)
	if cleanRef == "" {
		return nil, domain.ErrPaymentFailed
	}
	if amount.Amount <= 0 {
		return nil, domain.ErrInvalidRefundAmount
	}
	cur, err := domain.ParseCurrency(string(amount.Currency))
	if err != nil {
		return nil, err
	}

	reqBody := mpRefundRequest{
		Amount: centsToMajor(amount.Amount),
	}
	payloadBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrPaymentFailed, err)
	}

	endpoint := fmt.Sprintf("%s/v1/payments/%s/refunds", g.baseURL, url.PathEscape(cleanRef))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payloadBytes))
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrPaymentFailed, err)
	}
	req.Header.Set("Authorization", "Bearer "+g.accessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Idempotency-Key", fmt.Sprintf("thumbi-ref-%s-%d-%s", cleanRef, amount.Amount, strings.ToLower(strings.TrimSpace(reason))))

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: error procesando reembolso en Mercado Pago: %v", domain.ErrPaymentFailed, err)
	}
	defer resp.Body.Close()

	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("%w: error leyendo respuesta de reembolso: %v", domain.ErrPaymentFailed, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: Mercado Pago devolvió HTTP %d al procesar reembolso", domain.ErrPaymentFailed, resp.StatusCode)
	}

	var parsed mpRefundResponse
	if err := json.Unmarshal(rawResp, &parsed); err != nil {
		return nil, fmt.Errorf("%w: respuesta de reembolso inválida: %v", domain.ErrPaymentFailed, err)
	}

	refundCents := amount.Amount
	if parsed.Amount > 0 {
		refundCents = int64(math.Round(parsed.Amount * 100))
	}

	status := strings.ToLower(strings.TrimSpace(parsed.Status))
	if status == "" || status == "approved" {
		status = "succeeded"
	}

	return &ports.RefundResult{
		GatewayRefundRef: strings.TrimSpace(parsed.ID.String()),
		Amount:           domain.MoneyFromCents(refundCents, cur),
		Status:           status,
	}, nil
}

func centsToMajor(cents int64) float64 {
	return math.Round(float64(cents)) / 100.0
}
