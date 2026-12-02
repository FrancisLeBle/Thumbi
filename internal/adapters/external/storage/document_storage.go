package storage

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

const (
	// MaxDocumentDecodedBytes limita el tamaño máximo por documento a 5 MiB.
	MaxDocumentDecodedBytes = 5 * 1024 * 1024
)

var (
	safeSegmentRegex = regexp.MustCompile(`^[a-z0-9_-]{1,48}$`)
)

// Config parametriza el adaptador de almacenamiento documental $0 (local disk o S3/Cloudflare R2).
type Config struct {
	Provider        string
	LocalDir        string
	Bucket          string
	Endpoint        string
	Region          string
	AccessKeyID     string
	SecretAccessKey string
	PublicBaseURL   string
	HTTPClient      *http.Client
}

type decodedDocument struct {
	Data        []byte
	ContentType string
	Extension   string
}

// NewDocumentStorage construye el adaptador de almacenamiento según STORAGE_PROVIDER (local | r2 | s3).
func NewDocumentStorage(cfg Config) (ports.DocumentStorage, error) {
	provider := strings.ToLower(strings.TrimSpace(cfg.Provider))
	if provider == "" {
		provider = "local"
	}

	switch provider {
	case "local":
		dir := strings.TrimSpace(cfg.LocalDir)
		if dir == "" {
			dir = "./storage/documents"
		}
		absDir, err := filepath.Abs(filepath.Clean(dir))
		if err != nil {
			return nil, fmt.Errorf("directorio local de almacenamiento inválido: %w", err)
		}
		return &LocalDiskStorage{baseDir: absDir}, nil

	case "r2", "s3":
		bucket := strings.TrimSpace(cfg.Bucket)
		endpoint := strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/")
		region := strings.TrimSpace(cfg.Region)
		if region == "" {
			region = "auto"
		}
		if bucket == "" || endpoint == "" || strings.TrimSpace(cfg.AccessKeyID) == "" || strings.TrimSpace(cfg.SecretAccessKey) == "" {
			return nil, fmt.Errorf("configuración incompleta para STORAGE_PROVIDER=%s", provider)
		}
		client := cfg.HTTPClient
		if client == nil {
			client = &http.Client{Timeout: 15 * time.Second}
		}
		return &S3CompatibleStorage{
			bucket:          bucket,
			endpoint:        endpoint,
			region:          region,
			accessKeyID:     strings.TrimSpace(cfg.AccessKeyID),
			secretAccessKey: strings.TrimSpace(cfg.SecretAccessKey),
			publicBaseURL:   strings.TrimRight(strings.TrimSpace(cfg.PublicBaseURL), "/"),
			httpClient:      client,
		}, nil

	default:
		return nil, fmt.Errorf("STORAGE_PROVIDER no soportado: %s", cfg.Provider)
	}
}

// LocalDiskStorage almacena documentos en disco local con confinamiento estricto contra path traversal.
type LocalDiskStorage struct {
	baseDir string
}

// SaveDocument valida el documento base64/DataURL, previene path traversal y retorna una referencia local://<key>.
func (s *LocalDiskStorage) SaveDocument(ctx context.Context, category string, ownerID uuid.UUID, docName string, base64OrDataURL string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if ownerID == uuid.Nil {
		return "", domain.ErrInvalidDocumentData
	}

	cleanCategory := strings.ToLower(strings.TrimSpace(category))
	cleanDocName := strings.ToLower(strings.TrimSpace(docName))
	if !safeSegmentRegex.MatchString(cleanCategory) || !safeSegmentRegex.MatchString(cleanDocName) {
		return "", domain.ErrInvalidDocumentData
	}

	decoded, err := parseAndValidateDocument(base64OrDataURL)
	if err != nil {
		return "", err
	}

	filename := fmt.Sprintf("%s_%s.%s", cleanDocName, domain.NewUUIDv7().String(), decoded.Extension)
	relPath := filepath.Join(cleanCategory, ownerID.String(), filename)
	absTarget := filepath.Clean(filepath.Join(s.baseDir, relPath))

	relCheck, err := filepath.Rel(s.baseDir, absTarget)
	if err != nil || strings.HasPrefix(relCheck, "..") || filepath.IsAbs(relCheck) {
		return "", domain.ErrInvalidDocumentData
	}

	if err := os.MkdirAll(filepath.Dir(absTarget), 0700); err != nil {
		return "", fmt.Errorf("error creando directorio de documentos: %w", err)
	}
	if err := os.WriteFile(absTarget, decoded.Data, 0600); err != nil {
		return "", fmt.Errorf("error guardando documento en disco: %w", err)
	}

	return "local://" + filepath.ToSlash(relPath), nil
}

// S3CompatibleStorage sube documentos vía HTTP PUT firmado con AWS SigV4 (Cloudflare R2 / S3 $0 free tier).
type S3CompatibleStorage struct {
	bucket          string
	endpoint        string
	region          string
	accessKeyID     string
	secretAccessKey string
	publicBaseURL   string
	httpClient      *http.Client
}

// SaveDocument valida y sube el documento usando AWS Signature V4 (sin dependencias externas).
func (s *S3CompatibleStorage) SaveDocument(ctx context.Context, category string, ownerID uuid.UUID, docName string, base64OrDataURL string) (string, error) {
	if ownerID == uuid.Nil {
		return "", domain.ErrInvalidDocumentData
	}

	cleanCategory := strings.ToLower(strings.TrimSpace(category))
	cleanDocName := strings.ToLower(strings.TrimSpace(docName))
	if !safeSegmentRegex.MatchString(cleanCategory) || !safeSegmentRegex.MatchString(cleanDocName) {
		return "", domain.ErrInvalidDocumentData
	}

	decoded, err := parseAndValidateDocument(base64OrDataURL)
	if err != nil {
		return "", err
	}

	objectKey := path.Join(cleanCategory, ownerID.String(), fmt.Sprintf("%s_%s.%s", cleanDocName, domain.NewUUIDv7().String(), decoded.Extension))
	targetURL := fmt.Sprintf("%s/%s/%s", s.endpoint, url.PathEscape(s.bucket), objectKey)

	parsedURL, err := url.Parse(targetURL)
	if err != nil {
		return "", fmt.Errorf("URL de almacenamiento inválida: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL, bytes.NewReader(decoded.Data))
	if err != nil {
		return "", fmt.Errorf("error creando petición S3/R2: %w", err)
	}

	now := time.Now().UTC()
	payloadHash := sha256Hex(decoded.Data)
	req.Header.Set("Content-Type", decoded.ContentType)
	req.Header.Set("Host", parsedURL.Host)
	req.Header.Set("x-amz-content-sha256", payloadHash)
	req.Header.Set("x-amz-date", now.Format("20060102T150405Z"))
	signSigV4(req, parsedURL, payloadHash, s.region, s.accessKeyID, s.secretAccessKey, now)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("error subiendo documento a S3/R2: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("error de almacenamiento S3/R2: HTTP %d", resp.StatusCode)
	}

	if s.publicBaseURL != "" {
		return fmt.Sprintf("%s/%s", s.publicBaseURL, objectKey), nil
	}
	return fmt.Sprintf("s3://%s/%s", s.bucket, objectKey), nil
}

func parseAndValidateDocument(raw string) (*decodedDocument, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, domain.ErrInvalidDocumentData
	}

	var declaredMime string
	payload := trimmed
	if strings.HasPrefix(strings.ToLower(trimmed), "data:") {
		commaIdx := strings.Index(trimmed, ",")
		if commaIdx < 0 {
			return nil, domain.ErrInvalidDocumentData
		}
		meta := trimmed[5:commaIdx]
		if !strings.Contains(strings.ToLower(meta), ";base64") {
			return nil, domain.ErrInvalidDocumentData
		}
		declaredMime = strings.ToLower(strings.TrimSpace(strings.Split(meta, ";")[0]))
		payload = strings.TrimSpace(trimmed[commaIdx+1:])
	}

	if payload == "" {
		return nil, domain.ErrInvalidDocumentData
	}
	if base64.StdEncoding.DecodedLen(len(payload)) > MaxDocumentDecodedBytes+128 {
		return nil, domain.ErrInvalidDocumentData
	}

	decodedBytes, err := decodeFlexibleBase64(payload)
	if err != nil || len(decodedBytes) == 0 || len(decodedBytes) > MaxDocumentDecodedBytes {
		return nil, domain.ErrInvalidDocumentData
	}

	detectedType, ext, ok := detectSupportedContentType(decodedBytes)
	if !ok {
		return nil, domain.ErrInvalidDocumentData
	}
	if declaredMime != "" && declaredMime != detectedType {
		return nil, domain.ErrInvalidDocumentData
	}

	return &decodedDocument{
		Data:        decodedBytes,
		ContentType: detectedType,
		Extension:   ext,
	}, nil
}

func decodeFlexibleBase64(s string) ([]byte, error) {
	clean := strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == ' ' || r == '\t' {
			return -1
		}
		return r
	}, s)
	if b, err := base64.StdEncoding.DecodeString(clean); err == nil {
		return b, nil
	}
	return base64.RawStdEncoding.DecodeString(strings.TrimRight(clean, "="))
}

func detectSupportedContentType(data []byte) (string, string, bool) {
	if len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF {
		return "image/jpeg", "jpg", true
	}
	if len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
		return "image/png", "png", true
	}
	if len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")) {
		return "image/webp", "webp", true
	}
	if len(data) >= 5 && bytes.Equal(data[:5], []byte("%PDF-")) {
		return "application/pdf", "pdf", true
	}
	return "", "", false
}

func signSigV4(req *http.Request, parsedURL *url.URL, payloadHash, region, accessKey, secretKey string, now time.Time) {
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")
	service := "s3"

	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n",
		parsedURL.Host, payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"

	canonicalReq := strings.Join([]string{
		req.Method,
		parsedURL.EscapedPath(),
		parsedURL.RawQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	credentialScope := fmt.Sprintf("%s/%s/%s/aws4_request", dateStamp, region, service)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256Hex([]byte(canonicalReq)),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+secretKey), dateStamp)
	kRegion := hmacSHA256(kDate, region)
	kService := hmacSHA256(kRegion, service)
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		accessKey, credentialScope, signedHeaders, signature,
	)
	req.Header.Set("Authorization", authHeader)
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(data))
	return mac.Sum(nil)
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
