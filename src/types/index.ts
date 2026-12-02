export * from './api';
import type { KYCStatus, TripStatus, VehicleStatus } from './api';

export interface Vehicle {
  id: string;
  brand: string;
  model: string;
  year?: number;
  color?: string;
  plate: string;
  seatCapacity?: number;
  isActive: boolean;
  status?: VehicleStatus;
  rejectionReason?: string;
}

export type UserVehicle = Vehicle;

export interface UserProfile {
  id?: string;
  name: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  emailVerified?: boolean;
  phone?: string;
  rating: number;
  reviewsCount: number;
  reviewCount?: number;
  isVerified: boolean;
  isIdentityVerified?: boolean;
  kycStatus?: KYCStatus;
  role?: 'PASSENGER' | 'DRIVER' | 'ADMIN';
  vehicles: Vehicle[];
}

export interface Driver {
  name: string;
  avatar?: string;
  rating?: number;
  reviewsCount?: number;
  verified?: boolean;
  vehicle?: string;
  phone?: string;
}

export interface StoredTrip {
  id: string;
  origin: string;
  destination: string;
  date: string;
  time: string;
  price: number;
  totalSeats: number;
  availableSeats: number;
  driver: string | Driver;
  status: TripStatus | string;
  role: 'driver' | 'passenger';
}

export interface TripStopInput {
  stopOrder?: number;
  locationTitle: string;
  lat: number;
  lon: number;
  estimatedArrivalTime?: string;
}

export interface PublishTripPayload {
  vehicleId?: string;
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  stops?: TripStopInput[];
  date: string;
  time: string;
  price: number;
  totalSeats: number;
  availableSeats?: number;
  driver?: string | Driver;
  status?: string;
  role?: 'driver' | 'passenger';
}

export interface CreateTripPayload {
  vehicleId?: string;
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  stops?: TripStopInput[];
  pricePerSeat: number;
  availableSeats: number;
  departureTime: string;
}

export interface SearchTripsParams {
  origin?: string;
  destination?: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  date?: string;
  seats?: number;
  filter?: 'cheapest' | 'earliest' | 'verified_only';
}

export interface TripSearchResult {
  id: string;
  driverId: string;
  driverName: string;
  driverFirstName?: string;
  driverRating: number;
  driverReviewsCount: number;
  driverVerified: boolean;
  driverAvatarUrl?: string;
  carModel: string;
  carColor?: string;
  durationMinutes: number;
  totalDistanceKm?: number;
  pickupWalkDistanceM?: number;
  dropoffWalkDistanceM?: number;
  origin: string;
  destination: string;
  pricePerSeat: number;
  capPricePerSeat?: number;
  availableSeats: number;
  departureTime: string;
  status: TripStatus;
}

export interface VehicleFormData {
  brand: string;
  model: string;
  year: number;
  color: string;
  plate: string;
  seatCapacity: number;
  driverLicenseBase64: string;
  vehicleCedulaBase64: string;
  insuranceBase64: string;
}
