export type TripStatus =
  | 'PUBLISHED'
  | 'FULL'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED_BY_PASSENGER'
  | 'CANCELLED_BY_DRIVER'
  | 'EXPIRED'
  | 'COMPLETED';

export type EscrowStatus =
  | 'HELD'
  | 'RELEASED'
  | 'REFUNDED_FULL'
  | 'REFUNDED_PARTIAL'
  | 'DISPUTED';

export type DisputeStatus =
  | 'OPENED'
  | 'IN_REVIEW'
  | 'RESOLVED_PASSENGER_REFUND'
  | 'RESOLVED_DRIVER_PAYOUT'
  | 'REJECTED';

export type DisputeReason =
  | 'NO_SHOW'
  | 'ROUTE_DEVIATION'
  | 'RECKLESS_DRIVING'
  | 'VEHICLE_MISMATCH'
  | 'PASSENGER_MISCONDUCT'
  | 'EXTRA_CHARGE_REQUESTED'
  | 'OTHER';

export type KYCDocumentType = 'DNI' | 'PASAPORTE' | 'CEDULA';

export type KYCStatus =
  | 'NOT_STARTED'
  | 'PENDING_VERIFICATION'
  | 'PENDING_MANUAL_REVIEW'
  | 'APPROVED'
  | 'REJECTED';

export type VehicleStatus =
  | 'PENDING_VERIFICATION'
  | 'APPROVED'
  | 'REJECTED';

export interface KYCStatusResponse {
  kycId?: string;
  documentType?: KYCDocumentType | string;
  documentNumber?: string;
  status: KYCStatus;
  retryCount?: number;
  remainingRetries?: number;
  canRetry?: boolean;
  rejectionReason?: string;
  reviewedAt?: string | null;
  updatedAt?: string;
}

export interface KYCSubmissionPayload {
  documentType: KYCDocumentType;
  documentNumber: string;
  frontImageBase64: string;
  backImageBase64: string;
  selfie3dBase64: string;
}

export interface KYCSubmissionResponse {
  message: string;
  status: KYCStatus;
  kycId: string;
  documentType: string;
  documentNumber: string;
  updatedAt: string;
}

export interface AdminKYCItem {
  id: string;
  userId: string;
  documentType: string;
  documentNumber: string;
  frontImageRef?: string;
  backImageRef?: string;
  selfie3dRef?: string;
  status: KYCStatus;
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminVehicleItem {
  id: string;
  userId: string;
  brand: string;
  model: string;
  year: number;
  plateNumber: string;
  color: string;
  seatCapacity: number;
  driverLicenseUrl?: string;
  vehicleCedulaUrl?: string;
  insurancePolicyUrl?: string;
  isActive: boolean;
  status: VehicleStatus;
  rejectionReason?: string;
  reviewedBy?: string;
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Trip {
  id: string;
  driverId: string;
  origin: string;
  destination: string;
  pricePerSeat: number;
  availableSeats: number;
  departureTime: string;
  status: TripStatus;
}

export interface MoneyAmount {
  amount: number;
  currency: string;
}

export interface BookingTripSummary {
  tripId: string;
  originTitle: string;
  destinationTitle: string;
  departureTime: string;
  driverId: string;
  driverFullName: string;
  vehicleBrand: string;
  vehicleModel: string;
  vehiclePlate?: string;
}

export interface BookingPaymentIntent {
  gatewayRef: string;
  clientSecret?: string;
  checkoutUrl?: string;
  sandboxInitPoint?: string;
  mode?: string;
  amount?: MoneyAmount | number;
  currency?: string;
  status?: string;
}

export interface Booking {
  id: string;
  tripId: string;
  passengerId: string;
  seatsRequested?: number;
  seatsBooked?: number;
  status: BookingStatus;
  paymentGatewayRef?: string;
  checkoutUrl?: string;
  paymentIntent?: BookingPaymentIntent;
  tripSummary?: BookingTripSummary;
  expiresAt?: string;
  createdAt: string;
  confirmedAt?: string;
  baseAmount?: MoneyAmount | number;
  platformFee?: MoneyAmount | number;
  totalPrice?: MoneyAmount | number;
}

export interface PlatformPricingConfig {
  id: string;
  currency: string;
  passengerServiceFeeBps: number;
  passengerServiceFeePercent: number;
  passengerFixedFee: MoneyAmount;
  earlyCancelFeeRetentionBps: number;
  earlyCancelFeeRetentionPercent: number;
  lateCancelWindowHours: number;
  lateCancelFeeRetentionBps: number;
  lateCancelFeeRetentionPercent: number;
  lateCancelPassengerRefundBps: number;
  lateCancelPassengerRefundPercent: number;
  lateCancelDriverCompBps: number;
  lateCancelDriverCompPercent: number;
  lateCancelPlatformRetentionBps: number;
  lateCancelPlatformRetentionPercent: number;
  fuelPricePerLiter?: MoneyAmount;
  fuelConsumptionLitersPer100km?: number;
  tollRatePerStation?: MoneyAmount;
  tollIntervalKm?: number;
  vehicleDepreciationPerKm?: MoneyAmount;
  isActive: boolean;
  updatedBy?: string;
  updatedAt: string;
}

export interface BookingPricingQuote {
  tripId: string;
  seatsRequested: number;
  currency: string;
  unitPrice: MoneyAmount;
  baseAmount: MoneyAmount;
  platformFee: MoneyAmount;
  totalPrice: MoneyAmount;
  driverPayout: MoneyAmount;
  serviceFeeBps: number;
  serviceFeePercent: number;
  fixedFee: MoneyAmount;
}

export interface RefundBreakdown {
  id: string;
  escrowTransactionId: string;
  bookingId: string;
  passengerRefundAmount: MoneyAmount;
  driverCompensationAmount: MoneyAmount;
  platformRetainedAmount: MoneyAmount;
  refundType: string;
  gatewayRefundRef?: string;
  processedAt: string;
  createdAt: string;
}

export interface EscrowTransaction {
  id: string;
  bookingId: string;
  tripId: string;
  payerId: string;
  payeeId: string;
  amount: number;
  currency: string;
  paymentGatewayRef: string;
  status: EscrowStatus;
}

export type PhoneVisibility = 'BOOKING_ONLY' | 'PUBLIC' | 'HIDDEN';

export interface Dispute {
  id: string;
  escrowTransactionId: string;
  bookingId: string;
  tripId: string;
  reporterId: string;
  defendantId: string;
  reason: DisputeReason;
  description: string;
  evidenceUrls: string[] | null;
  status: DisputeStatus;
  resolution?: string;
  adminNotes?: string;
  resolvedBy?: string;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Review {
  id: string;
  bookingId: string;
  tripId: string;
  reviewerId: string;
  reviewedId: string;
  reviewerName?: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface UserReputation {
  userId: string;
  ratingAvg: number;
  ratingCount: number;
  reviews: Review[];
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  data?: Record<string, unknown>;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface NotificationsListResponse {
  items: NotificationItem[];
  unreadCount: number;
}

export interface NotificationPreferences {
  userId: string;
  pushEnabled: boolean;
  tripUpdatesEnabled: boolean;
  messagesEnabled: boolean;
  promotionsEnabled: boolean;
  emailReceiptsEnabled: boolean;
  updatedAt?: string;
}

export interface PrivacySettings {
  userId: string;
  phoneVisibility: PhoneVisibility;
  biometricEnabled: boolean;
  updatedAt?: string;
}

export interface ApiErrorResponse {
  code: string;
  message: string;
  details?: unknown;
}
