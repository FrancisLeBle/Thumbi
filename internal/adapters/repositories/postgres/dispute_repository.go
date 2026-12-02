package postgres

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// disputeRepository implementa ports.DisputeRepository interactuando con PostgreSQL
type disputeRepository struct {
	db DBExecutor
}

// NewDisputeRepository crea una nueva instancia del repositorio PostgreSQL para disputas
func NewDisputeRepository(db DBExecutor) ports.DisputeRepository {
	return &disputeRepository{db: db}
}

// Save registra una nueva reclamación formal en la tabla disputes
func (r *disputeRepository) Save(ctx context.Context, dispute *domain.Dispute) error {
	if !dispute.Reason.IsValid() || !dispute.Status.IsValid() {
		return fmt.Errorf("%w: motivo o estado de disputa inválido", domain.ErrInvalidStatus)
	}
	query := `
		INSERT INTO disputes (
			id, escrow_transaction_id, booking_id, trip_id,
			reporter_id, defendant_id, reason, description,
			evidence_urls, status, admin_notes, resolved_by,
			resolved_at, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4,
			$5, $6, $7, $8,
			$9, $10, $11, $12,
			$13, $14, $15
		)
	`

	evidence := dispute.EvidenceURLs
	if evidence == nil {
		evidence = []string{}
	}

	exec := executor(ctx, r.db)
	_, err := exec.Exec(
		ctx,
		query,
		dispute.ID,
		dispute.EscrowTransactionID,
		dispute.BookingID,
		dispute.TripID,
		dispute.ReporterID,
		dispute.DefendantID,
		dispute.Reason.String(),
		dispute.Description,
		evidence,
		dispute.Status.String(),
		dispute.AdminNotes,
		dispute.ResolvedBy,
		dispute.ResolvedAt,
		dispute.CreatedAt,
		dispute.UpdatedAt,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return domain.ErrDisputeAlreadyExists
		}
		return fmt.Errorf("error al insertar disputa: %w", err)
	}

	return nil
}

// FindByID recupera una disputa por su identificador único
func (r *disputeRepository) FindByID(ctx context.Context, id uuid.UUID) (*domain.Dispute, error) {
	if id == uuid.Nil {
		return nil, domain.ErrDisputeNotFound
	}
	query := `
		SELECT 
			id, escrow_transaction_id, booking_id, trip_id,
			reporter_id, defendant_id, reason, description,
			evidence_urls, status, admin_notes, resolved_by,
			resolved_at, created_at, updated_at
		FROM disputes
		WHERE id = $1
	`

	exec := executor(ctx, r.db)
	return r.scanDispute(exec.QueryRow(ctx, query, id))
}

// FindByEscrowID recupera la disputa asociada a una transacción de fondos en custodia específica
func (r *disputeRepository) FindByEscrowID(ctx context.Context, escrowID uuid.UUID) (*domain.Dispute, error) {
	if escrowID == uuid.Nil {
		return nil, domain.ErrDisputeNotFound
	}
	query := `
		SELECT 
			id, escrow_transaction_id, booking_id, trip_id,
			reporter_id, defendant_id, reason, description,
			evidence_urls, status, admin_notes, resolved_by,
			resolved_at, created_at, updated_at
		FROM disputes
		WHERE escrow_transaction_id = $1
	`

	exec := executor(ctx, r.db)
	return r.scanDispute(exec.QueryRow(ctx, query, escrowID))
}

// Update persiste los cambios de estado, notas administrativas y resolución de la disputa
func (r *disputeRepository) Update(ctx context.Context, dispute *domain.Dispute) error {
	if !dispute.Status.IsValid() {
		return fmt.Errorf("%w: estado de disputa %s", domain.ErrInvalidStatus, dispute.Status)
	}
	query := `
		UPDATE disputes
		SET status = $1,
		    admin_notes = $2,
		    resolved_by = $3,
		    resolved_at = $4,
		    updated_at = $5
		WHERE id = $6
	`

	exec := executor(ctx, r.db)
	tag, err := exec.Exec(
		ctx,
		query,
		dispute.Status.String(),
		dispute.AdminNotes,
		dispute.ResolvedBy,
		dispute.ResolvedAt,
		dispute.UpdatedAt,
		dispute.ID,
	)
	if err != nil {
		return fmt.Errorf("error al actualizar disputa con id %s: %w", dispute.ID, err)
	}

	if tag.RowsAffected() == 0 {
		return domain.ErrDisputeNotFound
	}

	return nil
}

// List consulta el catálogo de disputas de forma paginada para la mesa de mediación o soporte
func (r *disputeRepository) List(ctx context.Context, limit, offset int) ([]*domain.Dispute, error) {
	query := `
		SELECT 
			id, escrow_transaction_id, booking_id, trip_id,
			reporter_id, defendant_id, reason, description,
			evidence_urls, status, admin_notes, resolved_by,
			resolved_at, created_at, updated_at
		FROM disputes
		ORDER BY created_at DESC
		LIMIT $1 OFFSET $2
	`

	exec := executor(ctx, r.db)
	rows, err := exec.Query(ctx, query, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("error listando disputas: %w", err)
	}
	defer rows.Close()

	return r.scanDisputesRows(rows)
}

// ListByUserID consulta de forma paginada únicamente las disputas donde el usuario es denunciante, denunciado o conductor del viaje
func (r *disputeRepository) ListByUserID(ctx context.Context, userID uuid.UUID, limit, offset int) ([]*domain.Dispute, error) {
	if userID == uuid.Nil {
		return []*domain.Dispute{}, nil
	}
	query := `
		SELECT 
			d.id, d.escrow_transaction_id, d.booking_id, d.trip_id,
			d.reporter_id, d.defendant_id, d.reason, d.description,
			d.evidence_urls, d.status, d.admin_notes, d.resolved_by,
			d.resolved_at, d.created_at, d.updated_at
		FROM disputes d
		INNER JOIN trips t ON t.id = d.trip_id
		WHERE d.reporter_id = $1 OR d.defendant_id = $1 OR t.driver_id = $1
		ORDER BY d.created_at DESC
		LIMIT $2 OFFSET $3
	`

	exec := executor(ctx, r.db)
	rows, err := exec.Query(ctx, query, userID, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("error listando disputas del usuario %s: %w", userID, err)
	}
	defer rows.Close()

	return r.scanDisputesRows(rows)
}

func (r *disputeRepository) scanDisputesRows(rows pgx.Rows) ([]*domain.Dispute, error) {
	disputes := make([]*domain.Dispute, 0)
	for rows.Next() {
		var d domain.Dispute
		var reasonStr, statusStr string

		if err := rows.Scan(
			&d.ID,
			&d.EscrowTransactionID,
			&d.BookingID,
			&d.TripID,
			&d.ReporterID,
			&d.DefendantID,
			&reasonStr,
			&d.Description,
			&d.EvidenceURLs,
			&statusStr,
			&d.AdminNotes,
			&d.ResolvedBy,
			&d.ResolvedAt,
			&d.CreatedAt,
			&d.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("error escaneando fila de disputa: %w", err)
		}

		d.Reason = domain.DisputeReason(reasonStr)
		d.Status = domain.DisputeStatus(statusStr)
		if !d.Reason.IsValid() || !d.Status.IsValid() {
			return nil, fmt.Errorf("%w: motivo o estado de disputa inválido en base de datos", domain.ErrInvalidStatus)
		}
		if d.EvidenceURLs == nil {
			d.EvidenceURLs = []string{}
		}

		disputes = append(disputes, &d)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterando filas de disputas: %w", err)
	}

	return disputes, nil
}

// scanDispute es una función auxiliar para el mapeo de una fila única a domain.Dispute
func (r *disputeRepository) scanDispute(row pgx.Row) (*domain.Dispute, error) {
	var d domain.Dispute
	var reasonStr, statusStr string

	err := row.Scan(
		&d.ID,
		&d.EscrowTransactionID,
		&d.BookingID,
		&d.TripID,
		&d.ReporterID,
		&d.DefendantID,
		&reasonStr,
		&d.Description,
		&d.EvidenceURLs,
		&statusStr,
		&d.AdminNotes,
		&d.ResolvedBy,
		&d.ResolvedAt,
		&d.CreatedAt,
		&d.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrDisputeNotFound
		}
		return nil, fmt.Errorf("error escaneando datos de la disputa: %w", err)
	}

	d.Reason = domain.DisputeReason(reasonStr)
	d.Status = domain.DisputeStatus(statusStr)
	if !d.Reason.IsValid() || !d.Status.IsValid() {
		return nil, fmt.Errorf("%w: motivo o estado de disputa inválido en base de datos", domain.ErrInvalidStatus)
	}
	if d.EvidenceURLs == nil {
		d.EvidenceURLs = []string{}
	}

	return &d, nil
}
