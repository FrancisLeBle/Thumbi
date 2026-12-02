import { apiClient } from './apiClient';
import { Dispute, DisputeReason, Review, UserReputation } from '../types/api';

export interface CreateDisputePayload {
  bookingId: string;
  reason: DisputeReason;
  description: string;
}

export type DisputeResolutionAction =
  | 'RESOLVED_PASSENGER_REFUND'
  | 'RESOLVED_DRIVER_PAYOUT'
  | 'REJECTED';

export interface CreateReviewPayload {
  bookingId: string;
  rating: number;
  comment?: string;
}

/**
 * Inicia una disputa formal asociada a una reserva y su custodia/pago.
 * Endpoint: POST /v1/disputes
 */
export async function createDispute(payload: CreateDisputePayload): Promise<Dispute> {
  return apiClient.post<Dispute>('/v1/disputes', {
    booking_id: payload.bookingId,
    reason: payload.reason,
    description: payload.description,
  });
}

/**
 * Lista las disputas del usuario autenticado (o todas si es ADMIN).
 * Endpoint: GET /v1/disputes
 */
export async function listDisputes(limit = 20, offset = 0): Promise<Dispute[]> {
  const res = await apiClient.get<{ items?: Dispute[] } | Dispute[]>(
    `/v1/disputes?limit=${limit}&offset=${offset}`
  );
  if (Array.isArray(res)) {
    return res;
  }
  return Array.isArray(res?.items) ? res.items : [];
}

/**
 * Obtiene el detalle de una disputa por ID.
 * Endpoint: GET /v1/disputes/:id
 */
export async function getDisputeById(disputeId: string): Promise<Dispute> {
  return apiClient.get<Dispute>(`/v1/disputes/${disputeId}`);
}

/**
 * Resuelve una disputa abierta (solo ADMIN).
 * Endpoint: POST /v1/disputes/:id/resolve
 */
export async function resolveDispute(
  disputeId: string,
  resolution: DisputeResolutionAction,
  adminNotes = ''
): Promise<Dispute> {
  return apiClient.post<Dispute>(`/v1/disputes/${disputeId}/resolve`, {
    resolution,
    admin_notes: adminNotes.trim(),
  });
}

/**
 * Envía una reseña post-viaje para una reserva confirmada o completada.
 * Endpoint: POST /v1/reviews
 */
export async function createReview(payload: CreateReviewPayload): Promise<Review> {
  return apiClient.post<Review>('/v1/reviews', {
    booking_id: payload.bookingId,
    rating: payload.rating,
    comment: (payload.comment || '').trim(),
  });
}

/**
 * Obtiene la reputación y reseñas recibidas por un usuario.
 * Endpoint: GET /v1/users/:user_id/reviews
 */
export async function getUserReviews(
  userId: string,
  limit = 20,
  offset = 0
): Promise<UserReputation> {
  const res = await apiClient.get<UserReputation>(
    `/v1/users/${userId}/reviews?limit=${limit}&offset=${offset}`
  );
  return {
    userId: res.userId || userId,
    ratingAvg: typeof res.ratingAvg === 'number' ? res.ratingAvg : 0,
    ratingCount: typeof res.ratingCount === 'number' ? res.ratingCount : 0,
    reviews: Array.isArray(res.reviews) ? res.reviews : [],
  };
}

export const disputeService = {
  createDispute,
  listDisputes,
  getDisputeById,
  resolveDispute,
  createReview,
  getUserReviews,
};

export const reviewService = {
  createReview,
  getUserReviews,
};

export default disputeService;
