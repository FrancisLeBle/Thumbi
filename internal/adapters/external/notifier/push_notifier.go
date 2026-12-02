package notifier

import (
	"context"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type DispatchedNotification struct {
	Payload   ports.NotificationPayload
	Timestamp time.Time
}

// PushNotifier implementa ports.Notifier simulando el envío de notificaciones push / email / SNS
type PushNotifier struct {
	mu           sync.RWMutex
	dispatched   []DispatchedNotification
	OnNotifyHook func(payload ports.NotificationPayload)
}

// NewPushNotifier inicializa el notificador
func NewPushNotifier() *PushNotifier {
	return &PushNotifier{
		dispatched: make([]DispatchedNotification, 0),
	}
}

func (n *PushNotifier) SendResolutionNotification(ctx context.Context, payload ports.NotificationPayload) error {
	n.mu.Lock()
	n.dispatched = append(n.dispatched, DispatchedNotification{
		Payload:   payload,
		Timestamp: time.Now().UTC(),
	})
	hook := n.OnNotifyHook
	n.mu.Unlock()

	log.Printf("[NOTIFIER] [%s] Destinatario: %s (%s) | Título: %q | Mensaje: %q",
		payload.Type, payload.Email, payload.UserID, payload.Title, payload.Message)

	if hook != nil {
		hook(payload)
	}

	return nil
}

// GetHistory retorna una copia del historial de notificaciones emitidas (útil para auditoría y testing)
func (n *PushNotifier) GetHistory() []DispatchedNotification {
	n.mu.RLock()
	defer n.mu.RUnlock()

	copyList := make([]DispatchedNotification, len(n.dispatched))
	copy(copyList, n.dispatched)
	return copyList
}

var _ ports.Notifier = (*PushNotifier)(nil)

// NotificationSink define el contrato mínimo para persistir notificaciones emitidas en PostgreSQL.
type NotificationSink interface {
	Create(ctx context.Context, notif *domain.UserNotification) error
}

// PersistentPushNotifier envuelve PushNotifier y guarda cada notificación emitida en user_notifications ($0 costo).
type PersistentPushNotifier struct {
	inner *PushNotifier
	repo  NotificationSink
}

// NewPersistentPushNotifier crea un notificador que registra en base de datos cada evento de notificación.
func NewPersistentPushNotifier(repo NotificationSink) *PersistentPushNotifier {
	return &PersistentPushNotifier{
		inner: NewPushNotifier(),
		repo:  repo,
	}
}

func (p *PersistentPushNotifier) SendResolutionNotification(ctx context.Context, payload ports.NotificationPayload) error {
	if p.repo != nil && payload.UserID != uuid.Nil {
		if notif, err := domain.NewUserNotification(
			payload.UserID,
			payload.Type,
			payload.Title,
			payload.Message,
			payload.Metadata,
			time.Now().UTC(),
		); err == nil {
			if saveErr := p.repo.Create(ctx, notif); saveErr != nil {
				log.Printf("[WARN] No se pudo persistir notificación in-app para usuario %s: %v", payload.UserID, saveErr)
			}
		}
	}
	return p.inner.SendResolutionNotification(ctx, payload)
}

var _ ports.Notifier = (*PersistentPushNotifier)(nil)
