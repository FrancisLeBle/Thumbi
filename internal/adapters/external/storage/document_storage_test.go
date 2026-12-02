package storage

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/thumbi/backend/internal/core/domain"
)

const validPNGBase64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

func TestLocalDiskStorage_SaveDocument_SuccessAndPathConfinement(t *testing.T) {
	ctx := context.Background()
	baseDir := t.TempDir()
	store, err := NewDocumentStorage(Config{
		Provider: "local",
		LocalDir: baseDir,
	})
	require.NoError(t, err)

	ownerID := uuid.New()
	ref, err := store.SaveDocument(ctx, "kyc", ownerID, "front", validPNGBase64)
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(ref, "local://kyc/"+ownerID.String()+"/front_"))
	assert.True(t, strings.HasSuffix(ref, ".png"))
	assert.NotContains(t, ref, "storage.thumbi.app")

	rel := strings.TrimPrefix(ref, "local://")
	savedPath := filepath.Join(baseDir, filepath.FromSlash(rel))
	_, statErr := os.Stat(savedPath)
	assert.NoError(t, statErr)

	// Rechazar intentos de path traversal en category o docName
	_, err = store.SaveDocument(ctx, "../etc", ownerID, "passwd", validPNGBase64)
	assert.ErrorIs(t, err, domain.ErrInvalidDocumentData)

	_, err = store.SaveDocument(ctx, "kyc", ownerID, "../../secret", validPNGBase64)
	assert.ErrorIs(t, err, domain.ErrInvalidDocumentData)

	// Rechazar payload que no corresponde a imagen o PDF válido
	_, err = store.SaveDocument(ctx, "kyc", ownerID, "front", "data:image/png;base64,not_valid_image_bytes")
	assert.ErrorIs(t, err, domain.ErrInvalidDocumentData)
}

func TestS3CompatibleStorage_SaveDocument_SignsSigV4Put(t *testing.T) {
	var receivedMethod string
	var receivedPath string
	var receivedAuth string
	var receivedAmzDate string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedMethod = r.Method
		receivedPath = r.URL.Path
		receivedAuth = r.Header.Get("Authorization")
		receivedAmzDate = r.Header.Get("x-amz-date")
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	store, err := NewDocumentStorage(Config{
		Provider:        "r2",
		Bucket:          "thumbi-docs",
		Endpoint:        srv.URL,
		Region:          "auto",
		AccessKeyID:     "AKIA_TEST",
		SecretAccessKey: "SECRET_TEST",
		HTTPClient:      srv.Client(),
	})
	require.NoError(t, err)

	ownerID := uuid.New()
	ref, err := store.SaveDocument(context.Background(), "vehicles", ownerID, "license", validPNGBase64)
	require.NoError(t, err)
	assert.Equal(t, http.MethodPut, receivedMethod)
	assert.Contains(t, receivedPath, "/thumbi-docs/vehicles/"+ownerID.String()+"/license_")
	assert.True(t, strings.HasPrefix(receivedAuth, "AWS4-HMAC-SHA256 Credential=AKIA_TEST/"))
	assert.NotEmpty(t, receivedAmzDate)
	assert.True(t, strings.HasPrefix(ref, "s3://thumbi-docs/vehicles/"))
}
