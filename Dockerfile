# Dockerfile multi-stage optimizado para Thumbi Core API
# Etapa 1: Compilación basada en golang:1.25-alpine fijado por digest inmutable
FROM golang:1.25-alpine@sha256:1ae0735f00daffa3aaf1363a5184c0d2dc55c78e3db4ec70241cdac97bf84b59 AS builder

WORKDIR /app

# Instalar certificados CA, git y tzdata para compilación estática
RUN apk add --no-cache ca-certificates git tzdata

# Cachear capas de dependencias Go y fallar inmediatamente ante errores de descarga o integridad
COPY go.mod go.sum ./
RUN go mod download && go mod verify

# Copiar código fuente
COPY . .

# Compilar binario estático sin CGO y con strip de símbolos (-w -s)
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build \
    -ldflags="-w -s" \
    -o /app/thumbi-api \
    ./cmd/api/main.go

# Etapa 2: Imagen mínima de ejecución en producción (alpine:3.21 fijado por digest inmutable con certificados CA)
FROM alpine:3.21@sha256:87a4361f6c819618a6bafa2ed5228714cb0bb22195d2b49c95eb26799990128a

WORKDIR /app

# Instalar certificados CA raíz y zona horaria para llamadas HTTPS seguras (Google/Apple OAuth, APIs externas)
RUN apk --no-cache add ca-certificates tzdata

# Crear usuario y grupo sin privilegios de root para hardening y seguridad de contenedores
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copiar el binario compilado y las migraciones DDL de PostgreSQL/PostGIS
COPY --from=builder /app/thumbi-api /app/thumbi-api
COPY --from=builder /app/migrations /app/migrations

# Crear enlace simbólico para compatibilidad histórica con scripts previos
RUN ln -sf /app/thumbi-api /app/auth-kyc-service

# Ajustar permisos de usuario no privilegiado y directorio de almacenamiento temporal/piloto
RUN mkdir -p /app/storage/documents && chown -R appuser:appgroup /app

USER appuser

EXPOSE 8080

# Healthcheck nativo compatible con puertos dinámicos ($PORT en Railway/Render o 8080 por defecto)
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c 'wget --no-verbose --tries=1 --spider "http://127.0.0.1:${PORT:-8080}/health" || exit 1'

ENTRYPOINT ["/app/thumbi-api"]

