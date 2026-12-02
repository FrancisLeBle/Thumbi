package configs

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setValidProdEnv(t *testing.T) {
	t.Helper()
	t.Setenv("ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://produser:StrongRdsSecret#928@db.internal:5432/thumbi?sslmode=require")
	t.Setenv("WEBHOOK_SECRET", "super-secure-webhook-secret-key-with-at-least-32-chars")
	t.Setenv("RATE_LIMIT_STORE", "postgres")
	t.Setenv("GOOGLE_CLIENT_ID", "1234567890-abc.apps.googleusercontent.com")
	t.Setenv("APPLE_CLIENT_ID", "app.thumbi.carpooling.client")
	t.Setenv("OSRM_BASE_URL", DefaultOSRMBaseURL)
}

func clearConfigEnv(t *testing.T) {
	t.Helper()
	for _, k := range []string{
		"ENV",
		"DATABASE_URL",
		"DATABASE_URL_FILE",
		"WEBHOOK_SECRET",
		"WEBHOOK_SECRET_FILE",
		"RATE_LIMIT_STORE",
		"APP_URL",
		"ALLOWED_ORIGINS",
		"GOOGLE_CLIENT_ID",
		"APPLE_CLIENT_ID",
		"OSRM_BASE_URL",
		"EMAIL_PROVIDER",
		"EMAIL_API_KEY",
		"EMAIL_API_KEY_FILE",
		"EMAIL_FROM_ADDRESS",
		"EMAIL_FROM_NAME",
		"EMAIL_API_BASE_URL",
		"EMAIL_VERIFY_TTL",
		"PASSWORD_RESET_TTL",
		"STORAGE_PROVIDER",
		"STORAGE_LOCAL_DIR",
		"STORAGE_BUCKET",
		"STORAGE_ENDPOINT",
		"STORAGE_REGION",
		"STORAGE_ACCESS_KEY_ID",
		"STORAGE_ACCESS_KEY_ID_FILE",
		"STORAGE_SECRET_ACCESS_KEY",
		"STORAGE_SECRET_ACCESS_KEY_FILE",
		"STORAGE_PUBLIC_BASE_URL",
		"PAYMENT_PROVIDER",
		"MERCADOPAGO_ACCESS_TOKEN",
		"MERCADOPAGO_ACCESS_TOKEN_FILE",
		"MERCADOPAGO_WEBHOOK_SECRET",
		"MERCADOPAGO_WEBHOOK_SECRET_FILE",
		"MERCADOPAGO_PUBLIC_KEY",
		"MERCADOPAGO_BASE_URL",
		"MERCADOPAGO_SANDBOX",
		"API_PUBLIC_URL",
	} {
		t.Setenv(k, "")
		_ = os.Unsetenv(k)
	}
}

func TestConfig_FailFastOnMissingEnv(t *testing.T) {
	clearConfigEnv(t)

	cfg, err := LoadConfigWithEnvFile("")
	assert.Error(t, err)
	assert.Nil(t, cfg)
	assert.Contains(t, err.Error(), "ENV")
}

func TestConfig_ProductionValidation_FailsOnMissingSecretsOrDeps(t *testing.T) {
	t.Run("falla sin DATABASE_URL", func(t *testing.T) {
		setValidProdEnv(t)
		_ = os.Unsetenv("DATABASE_URL")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "DATABASE_URL")
	})

	t.Run("falla con sslmode=disable en production", func(t *testing.T) {
		setValidProdEnv(t)
		t.Setenv("DATABASE_URL", "postgres://produser:StrongRdsSecret#928@db.internal:5432/thumbi?sslmode=disable")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "sslmode=disable")
	})

	t.Run("falla sin WEBHOOK_SECRET", func(t *testing.T) {
		setValidProdEnv(t)
		_ = os.Unsetenv("WEBHOOK_SECRET")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "WEBHOOK_SECRET")
	})

	t.Run("falla con WEBHOOK_SECRET demasiado corto", func(t *testing.T) {
		setValidProdEnv(t)
		t.Setenv("WEBHOOK_SECRET", "short-secret")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "32")
	})

	t.Run("falla con RATE_LIMIT_STORE inválido", func(t *testing.T) {
		setValidProdEnv(t)
		t.Setenv("RATE_LIMIT_STORE", "redis")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "RATE_LIMIT_STORE")
	})

	t.Run("falla sin GOOGLE_CLIENT_ID o APPLE_CLIENT_ID", func(t *testing.T) {
		setValidProdEnv(t)
		_ = os.Unsetenv("GOOGLE_CLIENT_ID")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "GOOGLE_CLIENT_ID")

		setValidProdEnv(t)
		_ = os.Unsetenv("APPLE_CLIENT_ID")

		cfg, err = LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "APPLE_CLIENT_ID")
	})

	t.Run("falla sin OSRM_BASE_URL en production", func(t *testing.T) {
		setValidProdEnv(t)
		_ = os.Unsetenv("OSRM_BASE_URL")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "OSRM_BASE_URL")
	})

	t.Run("entorno desconocido distinto a local/development aplica fail-fast estricto", func(t *testing.T) {
		clearConfigEnv(t)
		t.Setenv("ENV", "staging")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "DATABASE_URL")
	})
}

func TestConfig_ProductionValidation_SuccessWhenValid(t *testing.T) {
	clearConfigEnv(t)
	setValidProdEnv(t)

	cfg, err := LoadConfigWithEnvFile("")
	require.NoError(t, err)
	assert.NotNil(t, cfg)
	assert.Equal(t, "production", cfg.Environment)
	assert.True(t, cfg.IsProduction())
	assert.False(t, cfg.IsLocalOrDev())
	assert.Equal(t, DefaultOSRMBaseURL, cfg.OSRMBaseURL)
}

func TestConfig_DevelopmentAndLocalMode_RequireDotEnv_NoHardcodedFallbacks(t *testing.T) {
	t.Run("development sin DATABASE_URL ni WEBHOOK_SECRET falla sin usar fallbacks hardcodeados", func(t *testing.T) {
		clearConfigEnv(t)
		t.Setenv("ENV", "development")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "DATABASE_URL")
	})

	t.Run("local y development cargan credenciales desde archivo .env local", func(t *testing.T) {
		for _, envName := range []string{"local", "development"} {
			clearConfigEnv(t)
			tempDir := t.TempDir()
			envPath := filepath.Join(tempDir, ".env")

			content := []byte("ENV=" + envName + "\n" +
				"DATABASE_URL=postgres://devuser:localpass@localhost:5432/thumbi_dev?sslmode=disable\n" +
				"WEBHOOK_SECRET=local-dev-webhook-secret-from-dotenv-file\n")
			require.NoError(t, os.WriteFile(envPath, content, 0600))

			cfg, err := LoadConfigWithEnvFile(envPath)
			require.NoError(t, err)
			assert.NotNil(t, cfg)
			assert.True(t, cfg.IsLocalOrDev())
			assert.Equal(t, envName, cfg.Environment)
			assert.Equal(t, "memory", cfg.RateLimitStore)
			assert.Equal(t, int64(1200), int64(cfg.SessionTTL.Seconds()))
			assert.Equal(t, DefaultOSRMBaseURL, cfg.OSRMBaseURL)
		}
	})
}

func TestConfig_SecretFilesInjection(t *testing.T) {
	clearConfigEnv(t)
	tempDir := t.TempDir()

	dbFile := filepath.Join(tempDir, "db_url")
	webhookFile := filepath.Join(tempDir, "webhook_secret")
	require.NoError(t, os.WriteFile(dbFile, []byte("postgres://prod:SecFile#99@db.internal:5432/thumbi?sslmode=require\n"), 0600))
	require.NoError(t, os.WriteFile(webhookFile, []byte("file-mounted-webhook-secret-at-least-32-chars\n"), 0600))

	t.Setenv("ENV", "production")
	t.Setenv("DATABASE_URL_FILE", dbFile)
	t.Setenv("WEBHOOK_SECRET_FILE", webhookFile)
	t.Setenv("RATE_LIMIT_STORE", "postgres")
	t.Setenv("GOOGLE_CLIENT_ID", "1234567890-abc.apps.googleusercontent.com")
	t.Setenv("APPLE_CLIENT_ID", "app.thumbi.carpooling.client")
	t.Setenv("OSRM_BASE_URL", DefaultOSRMBaseURL)

	cfg, err := LoadConfigWithEnvFile("")
	require.NoError(t, err)
	assert.Equal(t, "file-mounted-webhook-secret-at-least-32-chars", cfg.WebhookSecret)
	assert.Equal(t, "postgres", cfg.RateLimitStore)
}

func TestConfig_LoadDotEnvFile(t *testing.T) {
	tempDir := t.TempDir()
	envPath := filepath.Join(tempDir, ".test.env")

	content := []byte(`
# Test comment
TEST_CUSTOM_VAR="loaded_from_file"
TEST_EXPORTED_VAR=unquoted_value
`)
	err := os.WriteFile(envPath, content, 0600)
	require.NoError(t, err)

	_ = os.Unsetenv("TEST_CUSTOM_VAR")
	_ = os.Unsetenv("TEST_EXPORTED_VAR")
	defer func() {
		_ = os.Unsetenv("TEST_CUSTOM_VAR")
		_ = os.Unsetenv("TEST_EXPORTED_VAR")
	}()

	err = loadDotEnv(envPath)
	require.NoError(t, err)

	assert.Equal(t, "loaded_from_file", os.Getenv("TEST_CUSTOM_VAR"))
	assert.Equal(t, "unquoted_value", os.Getenv("TEST_EXPORTED_VAR"))
}

func TestConfig_OSRMValidation_RejectsPlainHTTPPublicServer(t *testing.T) {
	for _, rawURL := range []string{
		"http://router.project-osrm.org",
		"http://routing.example.com",
		"ftp://router.project-osrm.org",
	} {
		err := validateOSRMURL(rawURL, false)
		assert.Error(t, err, "expected error for %s", rawURL)
	}
	assert.Error(t, validateOSRMURL("http://router.project-osrm.org", true))
}

func TestConfig_OSRMValidation_AllowsHTTPSAndInternalSelfHostedOSRM(t *testing.T) {
	for _, rawURL := range []string{
		"https://router.project-osrm.org",
		"https://osrm.thumbi.app",
		"http://osrm:5000",
		"http://10.0.1.25:5000",
		"http://localhost:5000",
		"http://127.0.0.1:5000",
	} {
		assert.NoError(t, validateOSRMURL(rawURL, false), "expected valid URL: %s", rawURL)
	}
}

func TestConfig_EmailValidation(t *testing.T) {
	t.Run("brevo sin EMAIL_API_KEY falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("EMAIL_PROVIDER", "brevo")
		t.Setenv("EMAIL_FROM_ADDRESS", "no-reply@thumbi.app")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "EMAIL_API_KEY")
	})

	t.Run("resend con EMAIL_FROM_ADDRESS inválido falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("EMAIL_PROVIDER", "resend")
		t.Setenv("EMAIL_API_KEY", "re_test_123456")
		t.Setenv("EMAIL_FROM_ADDRESS", "not-an-email")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "EMAIL_FROM_ADDRESS")
	})

	t.Run("EMAIL_API_BASE_URL con HTTP no cifrado falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("EMAIL_PROVIDER", "brevo")
		t.Setenv("EMAIL_API_KEY", "xkeysib-valid-key")
		t.Setenv("EMAIL_FROM_ADDRESS", "no-reply@thumbi.app")
		t.Setenv("EMAIL_API_BASE_URL", "http://api.brevo.com")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "HTTPS")
	})

	t.Run("brevo válido con EMAIL_API_KEY_FILE carga correctamente", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		tempDir := t.TempDir()
		emailKeyFile := filepath.Join(tempDir, "email_api_key")
		require.NoError(t, os.WriteFile(emailKeyFile, []byte("xkeysib-secret-from-file\n"), 0600))

		t.Setenv("EMAIL_PROVIDER", "brevo")
		t.Setenv("EMAIL_API_KEY_FILE", emailKeyFile)
		t.Setenv("EMAIL_FROM_ADDRESS", "no-reply@thumbi.app")
		t.Setenv("EMAIL_FROM_NAME", "Thumbi")

		cfg, err := LoadConfigWithEnvFile("")
		require.NoError(t, err)
		assert.Equal(t, "brevo", cfg.EmailProvider)
		assert.Equal(t, "xkeysib-secret-from-file", cfg.EmailAPIKey)
		assert.Equal(t, "no-reply@thumbi.app", cfg.EmailFromAddress)
	})
}

func TestConfig_StorageValidation(t *testing.T) {
	t.Run("r2 sin bucket o credenciales falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("STORAGE_PROVIDER", "r2")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "STORAGE_BUCKET")
	})

	t.Run("r2 con HTTP no cifrado en endpoint falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("STORAGE_PROVIDER", "r2")
		t.Setenv("STORAGE_BUCKET", "thumbi-docs")
		t.Setenv("STORAGE_ENDPOINT", "http://r2.example.com")
		t.Setenv("STORAGE_ACCESS_KEY_ID", "ak-test")
		t.Setenv("STORAGE_SECRET_ACCESS_KEY", "sk-test")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "HTTPS")
	})

	t.Run("r2 válido carga correctamente", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("STORAGE_PROVIDER", "r2")
		t.Setenv("STORAGE_BUCKET", "thumbi-docs")
		t.Setenv("STORAGE_ENDPOINT", "https://account.r2.cloudflarestorage.com")
		t.Setenv("STORAGE_ACCESS_KEY_ID", "ak-test")
		t.Setenv("STORAGE_SECRET_ACCESS_KEY", "sk-test")

		cfg, err := LoadConfigWithEnvFile("")
		require.NoError(t, err)
		assert.Equal(t, "r2", cfg.StorageProvider)
		assert.Equal(t, "thumbi-docs", cfg.StorageBucket)
		assert.Equal(t, "auto", cfg.StorageRegion)
	})
}

func TestConfig_MercadoPagoValidation(t *testing.T) {
	t.Run("mercadopago sin MERCADOPAGO_ACCESS_TOKEN falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("PAYMENT_PROVIDER", "mercadopago")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "MERCADOPAGO_ACCESS_TOKEN")
	})

	t.Run("mercadopago en production sin MERCADOPAGO_WEBHOOK_SECRET falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("PAYMENT_PROVIDER", "mercadopago")
		t.Setenv("MERCADOPAGO_ACCESS_TOKEN", "APP_USR-live-token-123")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "MERCADOPAGO_WEBHOOK_SECRET")
	})

	t.Run("mercadopago con HTTP no cifrado en MERCADOPAGO_BASE_URL falla fail-fast", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("PAYMENT_PROVIDER", "mercadopago")
		t.Setenv("MERCADOPAGO_ACCESS_TOKEN", "APP_USR-live-token-123")
		t.Setenv("MERCADOPAGO_WEBHOOK_SECRET", "mp-webhook-secret-32-chars-minimum")
		t.Setenv("MERCADOPAGO_BASE_URL", "http://api.mercadopago.com")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "HTTPS")
	})

	t.Run("mercadopago válido carga desde archivos de secreto", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		tempDir := t.TempDir()
		tokenFile := filepath.Join(tempDir, "mp_token")
		secretFile := filepath.Join(tempDir, "mp_webhook_secret")
		require.NoError(t, os.WriteFile(tokenFile, []byte("APP_USR-file-token-999\n"), 0600))
		require.NoError(t, os.WriteFile(secretFile, []byte("mp-file-webhook-secret-999\n"), 0600))

		t.Setenv("PAYMENT_PROVIDER", "mercadopago")
		t.Setenv("MERCADOPAGO_ACCESS_TOKEN_FILE", tokenFile)
		t.Setenv("MERCADOPAGO_WEBHOOK_SECRET_FILE", secretFile)
		t.Setenv("API_PUBLIC_URL", "https://api.thumbi.ar")

		cfg, err := LoadConfigWithEnvFile("")
		require.NoError(t, err)
		assert.Equal(t, "mercadopago", cfg.PaymentProvider)
		assert.Equal(t, "APP_USR-file-token-999", cfg.MercadoPagoAccessToken)
		assert.Equal(t, "mp-file-webhook-secret-999", cfg.MercadoPagoWebhookSecret)
		assert.Equal(t, "https://api.thumbi.ar", cfg.APIPublicURL)
	})
}

func TestConfig_Spec07ProductionChecks(t *testing.T) {
	t.Run("rechaza secretos plantilla de .env.example en production", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("WEBHOOK_SECRET", "replace_with_64_hex_char_secret_from_openssl_rand")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "WEBHOOK_SECRET")
	})

	t.Run("rechaza APP_URL con HTTP plano en production pero permite HTTPS", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("APP_URL", "http://thumbi.ar")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "APP_URL")

		t.Setenv("APP_URL", "https://thumbi.ar")
		cfg, err = LoadConfigWithEnvFile("")
		require.NoError(t, err)
		assert.Equal(t, "https://thumbi.ar", cfg.AppURL)
	})

	t.Run("r2 rechaza credenciales plantilla replace_with_*", func(t *testing.T) {
		clearConfigEnv(t)
		setValidProdEnv(t)
		t.Setenv("STORAGE_PROVIDER", "r2")
		t.Setenv("STORAGE_BUCKET", "thumbi-docs")
		t.Setenv("STORAGE_ENDPOINT", "https://account.r2.cloudflarestorage.com")
		t.Setenv("STORAGE_ACCESS_KEY_ID", "replace_with_r2_or_s3_access_key")
		t.Setenv("STORAGE_SECRET_ACCESS_KEY", "sk-real")

		cfg, err := LoadConfigWithEnvFile("")
		assert.Error(t, err)
		assert.Nil(t, cfg)
		assert.Contains(t, err.Error(), "STORAGE_ACCESS_KEY_ID")
	})
}



