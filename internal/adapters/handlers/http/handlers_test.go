package http_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	adapterCrypto "github.com/thumbi/backend/internal/adapters/external/crypto"
	"github.com/thumbi/backend/internal/adapters/external/notifier"
	"github.com/thumbi/backend/internal/adapters/external/oauth"
	adapterStorage "github.com/thumbi/backend/internal/adapters/external/storage"
	adapterHttp "github.com/thumbi/backend/internal/adapters/handlers/http"
	"github.com/thumbi/backend/internal/adapters/handlers/http/middleware"
	"github.com/thumbi/backend/internal/adapters/repositories/memory"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
	"github.com/thumbi/backend/internal/core/services"
)

// validTestPNGBase64 representa una imagen PNG 1x1 válida para validar la detección MIME/magic-bytes del DocumentStorage.
const validTestPNGBase64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

type spyEmailSender struct {
	lastVerifyToken string
	lastResetToken  string
	lastRecipient   string
}

func (s *spyEmailSender) SendVerificationEmail(_ context.Context, toEmail, _, _, rawToken string) error {
	s.lastRecipient = toEmail
	s.lastVerifyToken = rawToken
	return nil
}

func (s *spyEmailSender) SendPasswordResetEmail(_ context.Context, toEmail, _, _, rawToken string) error {
	s.lastRecipient = toEmail
	s.lastResetToken = rawToken
	return nil
}

// In-memory mock DB for testing the HTTP layer end-to-end
type testEnv struct {
	userRepo       *inMemoryUserRepo
	kycRepo        *inMemoryKYCRepo
	vehicleRepo    *inMemoryVehicleRepo
	sessionRepo    *memory.SessionRepository
	authTokenRepo  *memory.AuthTokenRepository
	emailSender    *spyEmailSender
	authService    adapterHttp.AuthService
	kycService     adapterHttp.KYCService
	vehicleService adapterHttp.VehicleService
	notifier       *notifier.PushNotifier
	router         http.Handler
}

type inMemoryUserRepo struct {
	users map[uuid.UUID]*domain.User
}

func newInMemoryUserRepo() *inMemoryUserRepo {
	return &inMemoryUserRepo{users: make(map[uuid.UUID]*domain.User)}
}

func (r *inMemoryUserRepo) Create(ctx context.Context, u *domain.User) error {
	r.users[u.ID] = u
	return nil
}
func (r *inMemoryUserRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.User, error) {
	u, ok := r.users[id]
	if !ok {
		return nil, domain.ErrUserNotFound
	}
	return u, nil
}
func (r *inMemoryUserRepo) GetByEmail(ctx context.Context, email string) (*domain.User, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	for _, u := range r.users {
		if strings.ToLower(strings.TrimSpace(u.Email)) == normalized {
			return u, nil
		}
	}
	return nil, domain.ErrUserNotFound
}
func (r *inMemoryUserRepo) GetByProvider(ctx context.Context, p domain.AuthProvider, pID string) (*domain.User, error) {
	for _, u := range r.users {
		if u.Provider == p && u.ProviderID == pID {
			return u, nil
		}
	}
	return nil, domain.ErrUserNotFound
}
func (r *inMemoryUserRepo) Update(ctx context.Context, u *domain.User) error {
	r.users[u.ID] = u
	return nil
}

type inMemoryIdentityRepo struct {
	identities map[uuid.UUID]*domain.UserIdentity
}

func newInMemoryIdentityRepo() *inMemoryIdentityRepo {
	return &inMemoryIdentityRepo{identities: make(map[uuid.UUID]*domain.UserIdentity)}
}

func (r *inMemoryIdentityRepo) Create(ctx context.Context, ident *domain.UserIdentity) error {
	r.identities[ident.ID] = ident
	return nil
}

func (r *inMemoryIdentityRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.UserIdentity, error) {
	ident, ok := r.identities[id]
	if !ok {
		return nil, domain.ErrIdentityNotFound
	}
	return ident, nil
}

func (r *inMemoryIdentityRepo) GetByProviderAndID(ctx context.Context, provider domain.AuthProvider, providerUserID string) (*domain.UserIdentity, error) {
	for _, ident := range r.identities {
		if ident.Provider == provider && ident.ProviderUserID == providerUserID {
			return ident, nil
		}
	}
	return nil, domain.ErrIdentityNotFound
}

func (r *inMemoryIdentityRepo) ListByUserID(ctx context.Context, userID uuid.UUID) ([]*domain.UserIdentity, error) {
	var res []*domain.UserIdentity
	for _, ident := range r.identities {
		if ident.UserID == userID {
			res = append(res, ident)
		}
	}
	return res, nil
}

func (r *inMemoryIdentityRepo) Delete(ctx context.Context, id uuid.UUID) error {
	if _, ok := r.identities[id]; !ok {
		return domain.ErrIdentityNotFound
	}
	delete(r.identities, id)
	return nil
}

type inMemoryKYCRepo struct {
	kycs map[uuid.UUID]*domain.KYCVerification
}

func newInMemoryKYCRepo() *inMemoryKYCRepo {
	return &inMemoryKYCRepo{kycs: make(map[uuid.UUID]*domain.KYCVerification)}
}

func (r *inMemoryKYCRepo) Create(ctx context.Context, k *domain.KYCVerification) error {
	r.kycs[k.ID] = k
	return nil
}
func (r *inMemoryKYCRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.KYCVerification, error) {
	k, ok := r.kycs[id]
	if !ok {
		return nil, domain.ErrKYCNotFound
	}
	return k, nil
}
func (r *inMemoryKYCRepo) GetLatestByUserID(ctx context.Context, userID uuid.UUID) (*domain.KYCVerification, error) {
	var latest *domain.KYCVerification
	for _, k := range r.kycs {
		if k.UserID == userID {
			if latest == nil || k.CreatedAt.After(latest.CreatedAt) {
				latest = k
			}
		}
	}
	if latest == nil {
		return nil, domain.ErrUserNotFound
	}
	return latest, nil
}
func (r *inMemoryKYCRepo) ListPending(ctx context.Context, limit, offset int) ([]*domain.KYCVerification, error) {
	res := make([]*domain.KYCVerification, 0)
	for _, k := range r.kycs {
		if k.Status == domain.KYCStatusPending || k.Status == domain.KYCStatusPendingManualReview {
			res = append(res, k)
		}
	}
	sort.Slice(res, func(i, j int) bool {
		return res[i].CreatedAt.Before(res[j].CreatedAt)
	})
	return res, nil
}
func (r *inMemoryKYCRepo) Update(ctx context.Context, k *domain.KYCVerification) error {
	r.kycs[k.ID] = k
	return nil
}

type inMemoryVehicleRepo struct {
	vehicles map[uuid.UUID]*domain.Vehicle
}

func newInMemoryVehicleRepo() *inMemoryVehicleRepo {
	return &inMemoryVehicleRepo{vehicles: make(map[uuid.UUID]*domain.Vehicle)}
}

func (r *inMemoryVehicleRepo) Create(ctx context.Context, v *domain.Vehicle) error {
	r.vehicles[v.ID] = v
	return nil
}
func (r *inMemoryVehicleRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.Vehicle, error) {
	v, ok := r.vehicles[id]
	if !ok {
		return nil, domain.ErrVehicleNotFound
	}
	return v, nil
}
func (r *inMemoryVehicleRepo) GetByUserID(ctx context.Context, userID uuid.UUID) (*domain.Vehicle, error) {
	list, _ := r.ListByUserID(ctx, userID)
	if len(list) == 0 {
		return nil, domain.ErrVehicleNotFound
	}
	return list[0], nil
}
func (r *inMemoryVehicleRepo) ListByUserID(ctx context.Context, userID uuid.UUID) ([]*domain.Vehicle, error) {
	res := make([]*domain.Vehicle, 0)
	for _, v := range r.vehicles {
		if v.UserID == userID {
			res = append(res, v)
		}
	}
	sort.Slice(res, func(i, j int) bool {
		if res[i].IsActive != res[j].IsActive {
			return res[i].IsActive
		}
		return res[i].CreatedAt.After(res[j].CreatedAt)
	})
	return res, nil
}
func (r *inMemoryVehicleRepo) ListPending(ctx context.Context, limit, offset int) ([]*domain.Vehicle, error) {
	res := make([]*domain.Vehicle, 0)
	for _, v := range r.vehicles {
		if v.Status == domain.VehicleStatusPendingVerification {
			res = append(res, v)
		}
	}
	sort.Slice(res, func(i, j int) bool {
		return res[i].CreatedAt.Before(res[j].CreatedAt)
	})
	return res, nil
}
func (r *inMemoryVehicleRepo) GetByPlateNumber(ctx context.Context, plate string) (*domain.Vehicle, error) {
	normalized := strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(plate), " ", ""), "-", ""))
	for _, v := range r.vehicles {
		vNorm := strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(v.PlateNumber), " ", ""), "-", ""))
		if vNorm == normalized {
			return v, nil
		}
	}
	return nil, domain.ErrVehicleNotFound
}
func (r *inMemoryVehicleRepo) Update(ctx context.Context, v *domain.Vehicle) error {
	r.vehicles[v.ID] = v
	return nil
}
func (r *inMemoryVehicleRepo) SetActive(ctx context.Context, userID, vehicleID uuid.UUID) ([]*domain.Vehicle, error) {
	target, ok := r.vehicles[vehicleID]
	if !ok {
		return nil, domain.ErrVehicleNotFound
	}
	if target.UserID != userID {
		return nil, domain.ErrForbidden
	}
	if target.Status != domain.VehicleStatusApproved {
		return nil, domain.ErrVehicleNotAvailable
	}
	now := time.Now().UTC()
	for _, v := range r.vehicles {
		if v.UserID == userID {
			v.IsActive = v.ID == vehicleID
			v.UpdatedAt = now
		}
	}
	return r.ListByUserID(ctx, userID)
}

func setupTestApp() *testEnv {
	userRepo := newInMemoryUserRepo()
	kycRepo := newInMemoryKYCRepo()
	vehicleRepo := newInMemoryVehicleRepo()
	sessionRepo := memory.NewSessionRepository(0)
	identityRepo := newInMemoryIdentityRepo()
	authTokenRepo := memory.NewAuthTokenRepository()
	emailSender := &spyEmailSender{}
	passwordHasher := adapterCrypto.NewBcryptHasher(4)

	googleProvider := oauth.NewGoogleOAuthProvider("google-client-id")
	appleProvider := oauth.NewAppleOAuthProvider("apple-client-id")

	authService := services.NewAuthServiceWithOptions(
		userRepo,
		sessionRepo,
		[]ports.OAuthProvider{googleProvider, appleProvider},
		identityRepo,
		services.WithAuthTokenRepository(authTokenRepo),
		services.WithEmailSender(emailSender),
		services.WithPasswordHasher(passwordHasher),
		services.WithAuthAppURL("http://localhost:3000"),
	)

	docDir := filepath.Join(os.TempDir(), "thumbi-http-test-"+uuid.NewString())
	docStorage, err := adapterStorage.NewDocumentStorage(adapterStorage.Config{
		Provider: "local",
		LocalDir: docDir,
	})
	if err != nil {
		panic(err)
	}
	notifierService := notifier.NewPushNotifier()

	kycService := services.NewKYCService(userRepo, kycRepo, docStorage, notifierService)
	vehicleService := services.NewVehicleService(userRepo, vehicleRepo, docStorage, notifierService)

	authHandler := adapterHttp.NewAuthHandler(authService)
	kycHandler := adapterHttp.NewKYCHandler(kycService)
	vehicleHandler := adapterHttp.NewVehicleHandler(vehicleService)
	authMiddleware := middleware.AuthMiddleware(authService)

	cfg := baseTestRouterConfig()
	cfg.AuthHandler = authHandler
	cfg.KYCHandler = kycHandler
	cfg.VehicleHandler = vehicleHandler
	cfg.AuthMiddleware = authMiddleware

	router := mustSetupTestRouter(cfg)

	return &testEnv{
		userRepo:       userRepo,
		kycRepo:        kycRepo,
		vehicleRepo:    vehicleRepo,
		sessionRepo:    sessionRepo,
		authTokenRepo:  authTokenRepo,
		emailSender:    emailSender,
		authService:    authService,
		kycService:     kycService,
		vehicleService: vehicleService,
		notifier:       notifierService,
		router:         router,
	}
}

func (e *testEnv) createAdminSession(t *testing.T) (string, uuid.UUID) {
	t.Helper()
	adminID := domain.NewUUIDv7()
	admin := domain.NewEmailUser(adminID, "admin@thumbi.test", "Admin", "Thumbi", "+5491100000000", "hash")
	admin.Role = domain.RoleAdmin
	admin.EmailVerified = true
	require.NoError(t, e.userRepo.Create(context.Background(), admin))

	token := "admin-session-" + domain.NewUUIDv7().String()
	sess := domain.NewSession(domain.NewUUIDv7(), adminID, token, "test-agent", "127.0.0.1")
	require.NoError(t, e.sessionRepo.Save(context.Background(), sess, domain.SessionTTL))
	return token, adminID
}

func TestHTTP_SocialLogin_And_TTL20Minutes(t *testing.T) {
	env := setupTestApp()

	// 1. Social Login con Google (RF-01, RF-02, RF-03, RF-04)
	body, _ := json.Marshal(map[string]string{
		"provider": "GOOGLE",
		"id_token": "mock-google-testuser",
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/social-login", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	env.router.ServeHTTP(w, req)

	assert.Equal(t, http.StatusCreated, w.Code)

	var res map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &res)

	token, ok := res["access_token"].(string)
	assert.True(t, ok)
	assert.NotEmpty(t, token)

	expiresIn, ok := res["expires_in"].(float64)
	assert.True(t, ok)
	assert.Equal(t, float64(1200), expiresIn, "RF-04: TTL de 20 minutos (1200s)")

	userMap := res["user"].(map[string]interface{})
	assert.Equal(t, "PASSENGER", userMap["role"], "RF-02: Perfil unificado base de Pasajero")

	// 2. Acceso a ruta protegida con token opaco de sesión
	reqMe := httptest.NewRequest(http.MethodGet, "/v1/auth/me", nil)
	reqMe.Header.Set("Authorization", "Bearer "+token)
	wMe := httptest.NewRecorder()
	env.router.ServeHTTP(wMe, reqMe)

	assert.Equal(t, http.StatusOK, wMe.Code)
	var meRes adapterHttp.AuthMeResponse
	_ = json.Unmarshal(wMe.Body.Bytes(), &meRes)
	if assert.NotNil(t, meRes.User) {
		assert.Equal(t, domain.RolePassenger, meRes.User.Role)
		assert.True(t, meRes.Capabilities.CanBookRides)
		assert.False(t, meRes.Capabilities.CanPublishRides)
	}

	// 3. Logout destruye la sesión inmediatamente -> /v1/auth/me debe responder 401
	reqLogout := httptest.NewRequest(http.MethodPost, "/v1/auth/logout", nil)
	reqLogout.Header.Set("Authorization", "Bearer "+token)
	wLogout := httptest.NewRecorder()
	env.router.ServeHTTP(wLogout, reqLogout)
	assert.Equal(t, http.StatusOK, wLogout.Code)

	reqMeAfterLogout := httptest.NewRequest(http.MethodGet, "/v1/auth/me", nil)
	reqMeAfterLogout.Header.Set("Authorization", "Bearer "+token)
	wMeAfterLogout := httptest.NewRecorder()
	env.router.ServeHTTP(wMeAfterLogout, reqMeAfterLogout)
	assert.Equal(t, http.StatusUnauthorized, wMeAfterLogout.Code)
}

func TestHTTP_ManualKYC_AdminRBAC_And_ResubmitFlow(t *testing.T) {
	env := setupTestApp()

	// 1. Registrar usuario con email (sin verificar) -> KYC debe responder 403 EMAIL_NOT_VERIFIED
	regBody, _ := json.Marshal(map[string]string{
		"email":      "kyc.user@example.com",
		"password":   "ThumbiPass2026!",
		"first_name": "Carlos",
		"last_name":  "Gomez",
		"phone":      "+5491155551111",
	})
	reqReg := httptest.NewRequest(http.MethodPost, "/v1/auth/register", bytes.NewReader(regBody))
	reqReg.Header.Set("Content-Type", "application/json")
	wReg := httptest.NewRecorder()
	env.router.ServeHTTP(wReg, reqReg)
	require.Equal(t, http.StatusCreated, wReg.Code)

	var regRes map[string]interface{}
	require.NoError(t, json.Unmarshal(wReg.Body.Bytes(), &regRes))
	token := regRes["access_token"].(string)

	kycPayload, _ := json.Marshal(map[string]string{
		"document_type":      "DNI",
		"document_number":    "34123456",
		"front_image_base64": validTestPNGBase64,
		"back_image_base64":  validTestPNGBase64,
		"selfie_3d_base64":   validTestPNGBase64,
	})

	reqBlocked := httptest.NewRequest(http.MethodPost, "/v1/kyc/submit", bytes.NewReader(kycPayload))
	reqBlocked.Header.Set("Authorization", "Bearer "+token)
	wBlocked := httptest.NewRecorder()
	env.router.ServeHTTP(wBlocked, reqBlocked)
	assert.Equal(t, http.StatusForbidden, wBlocked.Code)

	// 2. Verificar correo y enviar KYC -> 201 PENDING_MANUAL_REVIEW
	verifyBody, _ := json.Marshal(map[string]string{"token": env.emailSender.lastVerifyToken})
	reqVerify := httptest.NewRequest(http.MethodPost, "/v1/auth/verify-email", bytes.NewReader(verifyBody))
	reqVerify.Header.Set("Content-Type", "application/json")
	wVerify := httptest.NewRecorder()
	env.router.ServeHTTP(wVerify, reqVerify)
	require.Equal(t, http.StatusOK, wVerify.Code)

	reqSubmit := httptest.NewRequest(http.MethodPost, "/v1/kyc/submit", bytes.NewReader(kycPayload))
	reqSubmit.Header.Set("Authorization", "Bearer "+token)
	wSubmit := httptest.NewRecorder()
	env.router.ServeHTTP(wSubmit, reqSubmit)
	require.Equal(t, http.StatusCreated, wSubmit.Code)

	var submitRes map[string]interface{}
	require.NoError(t, json.Unmarshal(wSubmit.Body.Bytes(), &submitRes))
	assert.Equal(t, "PENDING_MANUAL_REVIEW", submitRes["status"])
	kycID := submitRes["kyc_id"].(string)

	// 3. Usuario no-admin intentando listar o resolver -> 403 Forbidden
	reqNonAdmin := httptest.NewRequest(http.MethodGet, "/v1/admin/kyc/pending", nil)
	reqNonAdmin.Header.Set("Authorization", "Bearer "+token)
	wNonAdmin := httptest.NewRecorder()
	env.router.ServeHTTP(wNonAdmin, reqNonAdmin)
	assert.Equal(t, http.StatusForbidden, wNonAdmin.Code)

	// 4. Admin aprueba -> status APPROVED
	adminToken, _ := env.createAdminSession(t)
	reqList := httptest.NewRequest(http.MethodGet, "/v1/admin/kyc/pending", nil)
	reqList.Header.Set("Authorization", "Bearer "+adminToken)
	wList := httptest.NewRecorder()
	env.router.ServeHTTP(wList, reqList)
	require.Equal(t, http.StatusOK, wList.Code)

	approveBody, _ := json.Marshal(map[string]interface{}{"approved": true})
	reqApprove := httptest.NewRequest(http.MethodPost, "/v1/admin/kyc/"+kycID+"/resolve", bytes.NewReader(approveBody))
	reqApprove.Header.Set("Authorization", "Bearer "+adminToken)
	reqApprove.Header.Set("Content-Type", "application/json")
	wApprove := httptest.NewRecorder()
	env.router.ServeHTTP(wApprove, reqApprove)
	require.Equal(t, http.StatusOK, wApprove.Code)

	var approveRes map[string]interface{}
	require.NoError(t, json.Unmarshal(wApprove.Body.Bytes(), &approveRes))
	assert.Equal(t, "APPROVED", approveRes["status"])
}

func TestHTTP_VehicleRegistration_AdminAndWebhook_And_ActiveSwitching(t *testing.T) {
	env := setupTestApp()

	// 1. Crear usuario social (email ya verificado por OAuth)
	body, _ := json.Marshal(map[string]string{
		"provider": "APPLE",
		"id_token": "mock-apple-marta",
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/social-login", bytes.NewReader(body))
	w := httptest.NewRecorder()
	env.router.ServeHTTP(w, req)
	require.Equal(t, http.StatusCreated, w.Code)

	var res map[string]interface{}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &res))
	token := res["access_token"].(string)
	userMap := res["user"].(map[string]interface{})
	userID := userMap["id"].(string)

	// 2. Intentar registrar vehículo SIN KYC aprobado -> 403 Forbidden
	vehPayload, _ := json.Marshal(map[string]interface{}{
		"brand":                 "Volkswagen",
		"model":                 "Gol",
		"year":                  2020,
		"plate_number":          "AF111GG",
		"color":                 "Rojo",
		"seat_capacity":         4,
		"driver_license_base64": validTestPNGBase64,
		"vehicle_cedula_base64": validTestPNGBase64,
		"insurance_base64":      validTestPNGBase64,
	})

	reqV1 := httptest.NewRequest(http.MethodPost, "/v1/vehicles/register", bytes.NewReader(vehPayload))
	reqV1.Header.Set("Authorization", "Bearer "+token)
	wV1 := httptest.NewRecorder()
	env.router.ServeHTTP(wV1, reqV1)
	assert.Equal(t, http.StatusForbidden, wV1.Code)

	// 3. Enviar KYC y aprobarlo como ADMIN
	kycPayload, _ := json.Marshal(map[string]string{
		"document_type":      "DNI",
		"document_number":    "34123456",
		"front_image_base64": validTestPNGBase64,
		"back_image_base64":  validTestPNGBase64,
		"selfie_3d_base64":   validTestPNGBase64,
	})
	reqK := httptest.NewRequest(http.MethodPost, "/v1/kyc/submit", bytes.NewReader(kycPayload))
	reqK.Header.Set("Authorization", "Bearer "+token)
	wK := httptest.NewRecorder()
	env.router.ServeHTTP(wK, reqK)
	require.Equal(t, http.StatusCreated, wK.Code)

	var kycSubmitRes map[string]interface{}
	require.NoError(t, json.Unmarshal(wK.Body.Bytes(), &kycSubmitRes))
	kycID := kycSubmitRes["kyc_id"].(string)

	adminToken, _ := env.createAdminSession(t)
	approveKYCBody, _ := json.Marshal(map[string]interface{}{"approved": true})
	reqAdminApproveKYC := httptest.NewRequest(http.MethodPost, "/v1/admin/kyc/"+kycID+"/resolve", bytes.NewReader(approveKYCBody))
	reqAdminApproveKYC.Header.Set("Authorization", "Bearer "+adminToken)
	wAdminApproveKYC := httptest.NewRecorder()
	env.router.ServeHTTP(wAdminApproveKYC, reqAdminApproveKYC)
	require.Equal(t, http.StatusOK, wAdminApproveKYC.Code)

	// 4. Registrar vehículo con KYC aprobado -> 201 Created (PENDING_VERIFICATION, is_active=false)
	reqV2 := httptest.NewRequest(http.MethodPost, "/v1/vehicles/register", bytes.NewReader(vehPayload))
	reqV2.Header.Set("Authorization", "Bearer "+token)
	wV2 := httptest.NewRecorder()
	env.router.ServeHTTP(wV2, reqV2)
	require.Equal(t, http.StatusCreated, wV2.Code)

	var vehRes map[string]interface{}
	require.NoError(t, json.Unmarshal(wV2.Body.Bytes(), &vehRes))
	assert.Equal(t, "PENDING_VERIFICATION", vehRes["status"])
	vehData := vehRes["vehicle"].(map[string]interface{})
	vehID := vehData["id"].(string)
	assert.Equal(t, false, vehData["is_active"])

	// 4.1 Intentar activar un vehículo aún pendiente -> 400 VEHICLE_NOT_APPROVED
	reqActivatePending := httptest.NewRequest(http.MethodPost, "/v1/vehicles/"+vehID+"/active", nil)
	reqActivatePending.Header.Set("Authorization", "Bearer "+token)
	wActivatePending := httptest.NewRecorder()
	env.router.ServeHTTP(wActivatePending, reqActivatePending)
	assert.Equal(t, http.StatusBadRequest, wActivatePending.Code)

	// 5. Simular dictamen asíncrono de rechazo (RF-12, RF-13)
	resolPayload, _ := json.Marshal(map[string]interface{}{
		"approved": false,
		"reason":   "Cédula no coincide con el titular",
	})

	// 5.1 Intento de llamada anónima sin autenticación -> 401 Unauthorized
	reqAnon := httptest.NewRequest(http.MethodPost, "/v1/vehicles/"+vehID+"/resolution", bytes.NewReader(resolPayload))
	wAnon := httptest.NewRecorder()
	env.router.ServeHTTP(wAnon, reqAnon)
	assert.Equal(t, http.StatusUnauthorized, wAnon.Code, "Llamada anónima al webhook debe ser rechazada")

	// 5.2 Llamada con firma HMAC válida -> 200 OK
	reqRes := httptest.NewRequest(http.MethodPost, "/v1/vehicles/"+vehID+"/resolution", bytes.NewReader(resolPayload))
	sig := middleware.ComputeWebhookSignature(resolPayload, testWebhookSecret)
	reqRes.Header.Set(middleware.HeaderWebhookSignature, "sha256="+sig)
	wRes := httptest.NewRecorder()
	env.router.ServeHTTP(wRes, reqRes)
	assert.Equal(t, http.StatusOK, wRes.Code)

	// 6. Validar que el usuario retiene 100% capacidad como pasajero (RF-13)
	user, err := env.userRepo.GetByID(context.Background(), uuid.MustParse(userID))
	require.NoError(t, err)
	assert.Equal(t, domain.RolePassenger, user.Role)
	assert.False(t, user.IsDriverActive)
	assert.True(t, user.CanBookRides(), "RF-13: Retiene capacidad para buscar y reservar viajes")
	assert.False(t, user.CanPublishRides(), "Bloqueada la creación de viajes como conductor")
}

func TestHTTP_EmailAuth_RegisterLoginVerifyResetAndChangePassword(t *testing.T) {
	env := setupTestApp()

	// 1. Register
	regBody, _ := json.Marshal(map[string]string{
		"email":      "ana.lopez@example.com",
		"password":   "ThumbiPass2026!",
		"first_name": "Ana",
		"last_name":  "López",
		"phone":      "+5491144445555",
	})
	reqReg := httptest.NewRequest(http.MethodPost, "/v1/auth/register", bytes.NewReader(regBody))
	reqReg.Header.Set("Content-Type", "application/json")
	wReg := httptest.NewRecorder()
	env.router.ServeHTTP(wReg, reqReg)
	require.Equal(t, http.StatusCreated, wReg.Code)

	var regRes map[string]interface{}
	require.NoError(t, json.Unmarshal(wReg.Body.Bytes(), &regRes))
	accessToken := regRes["access_token"].(string)
	assert.NotEmpty(t, accessToken)
	assert.Equal(t, true, regRes["verification_email_sent"])
	require.NotEmpty(t, env.emailSender.lastVerifyToken)

	// 2. Resend verification & Verify email with newest token
	reqResend := httptest.NewRequest(http.MethodPost, "/v1/auth/resend-verification", nil)
	reqResend.Header.Set("Authorization", "Bearer "+accessToken)
	wResend := httptest.NewRecorder()
	env.router.ServeHTTP(wResend, reqResend)
	assert.Equal(t, http.StatusOK, wResend.Code)

	verifyBody, _ := json.Marshal(map[string]string{"token": env.emailSender.lastVerifyToken})
	reqVerify := httptest.NewRequest(http.MethodPost, "/v1/auth/verify-email", bytes.NewReader(verifyBody))
	reqVerify.Header.Set("Content-Type", "application/json")
	wVerify := httptest.NewRecorder()
	env.router.ServeHTTP(wVerify, reqVerify)
	require.Equal(t, http.StatusOK, wVerify.Code)

	// Replay del token debe fallar (single-use)
	reqVerifyReplay := httptest.NewRequest(http.MethodPost, "/v1/auth/verify-email", bytes.NewReader(verifyBody))
	reqVerifyReplay.Header.Set("Content-Type", "application/json")
	wVerifyReplay := httptest.NewRecorder()
	env.router.ServeHTTP(wVerifyReplay, reqVerifyReplay)
	assert.Equal(t, http.StatusBadRequest, wVerifyReplay.Code)

	// 3. ChangePassword con contraseña actual errónea -> 400 (no 401)
	badChangeBody, _ := json.Marshal(map[string]string{
		"current_password": "IncorrectPassword!",
		"new_password":     "NewStrongPass2026!",
	})
	reqBadChange := httptest.NewRequest(http.MethodPost, "/v1/auth/change-password", bytes.NewReader(badChangeBody))
	reqBadChange.Header.Set("Authorization", "Bearer "+accessToken)
	reqBadChange.Header.Set("Content-Type", "application/json")
	wBadChange := httptest.NewRecorder()
	env.router.ServeHTTP(wBadChange, reqBadChange)
	assert.Equal(t, http.StatusBadRequest, wBadChange.Code)

	// 4. ForgotPassword (anti-enumeración + envío real para usuario existente)
	forgotBody, _ := json.Marshal(map[string]string{"email": "ana.lopez@example.com"})
	reqForgot := httptest.NewRequest(http.MethodPost, "/v1/auth/forgot-password", bytes.NewReader(forgotBody))
	reqForgot.Header.Set("Content-Type", "application/json")
	wForgot := httptest.NewRecorder()
	env.router.ServeHTTP(wForgot, reqForgot)
	require.Equal(t, http.StatusOK, wForgot.Code)
	require.NotEmpty(t, env.emailSender.lastResetToken)

	// 5. ResetPassword revoca sesiones activas y actualiza la contraseña
	resetBody, _ := json.Marshal(map[string]string{
		"token":        env.emailSender.lastResetToken,
		"new_password": "ResetThumbi2026!",
	})
	reqReset := httptest.NewRequest(http.MethodPost, "/v1/auth/reset-password", bytes.NewReader(resetBody))
	reqReset.Header.Set("Content-Type", "application/json")
	wReset := httptest.NewRecorder()
	env.router.ServeHTTP(wReset, reqReset)
	require.Equal(t, http.StatusOK, wReset.Code)

	// La sesión anterior quedó revocada -> 401
	reqOldSession := httptest.NewRequest(http.MethodGet, "/v1/auth/me", nil)
	reqOldSession.Header.Set("Authorization", "Bearer "+accessToken)
	wOldSession := httptest.NewRecorder()
	env.router.ServeHTTP(wOldSession, reqOldSession)
	assert.Equal(t, http.StatusUnauthorized, wOldSession.Code)

	// Login con la nueva contraseña -> 200 OK
	loginBody, _ := json.Marshal(map[string]string{
		"email":    "ana.lopez@example.com",
		"password": "ResetThumbi2026!",
	})
	reqLogin := httptest.NewRequest(http.MethodPost, "/v1/auth/login", bytes.NewReader(loginBody))
	reqLogin.Header.Set("Content-Type", "application/json")
	wLogin := httptest.NewRecorder()
	env.router.ServeHTTP(wLogin, reqLogin)
	require.Equal(t, http.StatusOK, wLogin.Code)
}
