import type { PlatformPricingConfig } from '../types';

export const DEFAULT_TRIP_PRICING_RATES = {
  fuelPricePerLiterArs: 2324,
  fuelConsumptionLitersPer100Km: 8.5,
  tollRatePerStationArs: 5500,
  tollIntervalKm: 130,
  vehicleDepreciationPerKmArs: 0,
  contingencyMarginRatio: 0.1,
} as const;

export interface SuggestedTripPricing {
  distanceKm: number;
  fuelCost: number;
  tollCost: number;
  depreciationCost: number;
  totalSharedCost: number;
  costPerSeat: number;
  recommendedPrice: number;
  minSuggested: number;
  maxCapPrice: number;
  fuelPricePerLiter: number;
  tollRatePerStation: number;
  depreciationPerKm: number;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Estima la distancia vial en kilómetros entre dos coordenadas usando Haversine * factor de ruteo interurbano (1.22).
 */
export function estimateRoadDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightKm = R * c;
  // Factor vial 1.22 (consistente con el fallback geodésico del backend), mínimo 8 km para trayectos urbanos cortos
  return Math.max(8, Math.round(straightKm * 1.22));
}

function roundToNearestHundred(value: number, floor = 500): number {
  return Math.max(floor, Math.round(value / 100) * 100);
}

/**
 * Calcula la matriz de precio sugerido y tope máximo (Cap Price) usando los parámetros activos del servidor:
 * combustible (L/100km * $/L), peajes (floor(km / intervalo) * $/peaje) y depreciación/desgaste ($/km).
 */
export function calculateSuggestedTripPricing(
  distanceKm: number,
  seatsOffered: number,
  config?: PlatformPricingConfig | null
): SuggestedTripPricing {
  const safeDistanceKm = Math.max(1, distanceKm);
  const safeSeats = Math.max(1, seatsOffered);

  const fuelPricePerLiter =
    config?.fuel_price_per_liter && config.fuel_price_per_liter.amount > 0
      ? config.fuel_price_per_liter.amount / 100
      : DEFAULT_TRIP_PRICING_RATES.fuelPricePerLiterArs;

  const consumptionPer100Km =
    config?.fuel_consumption_liters_per_100km && config.fuel_consumption_liters_per_100km > 0
      ? config.fuel_consumption_liters_per_100km
      : DEFAULT_TRIP_PRICING_RATES.fuelConsumptionLitersPer100Km;

  const tollRatePerStation =
    config?.toll_rate_per_station && config.toll_rate_per_station.amount >= 0
      ? config.toll_rate_per_station.amount / 100
      : DEFAULT_TRIP_PRICING_RATES.tollRatePerStationArs;

  const tollIntervalKm =
    config?.toll_interval_km && config.toll_interval_km >= 10
      ? config.toll_interval_km
      : DEFAULT_TRIP_PRICING_RATES.tollIntervalKm;

  const depreciationPerKm =
    config?.vehicle_depreciation_per_km && config.vehicle_depreciation_per_km.amount >= 0
      ? config.vehicle_depreciation_per_km.amount / 100
      : DEFAULT_TRIP_PRICING_RATES.vehicleDepreciationPerKmArs;

  const litersNeeded = (safeDistanceKm / 100) * consumptionPer100Km;
  const fuelCost = Math.round(litersNeeded * fuelPricePerLiter);

  const tollsCount = Math.floor(safeDistanceKm / tollIntervalKm);
  const tollCost = Math.round(tollsCount * tollRatePerStation);

  const depreciationCost = Math.round(safeDistanceKm * depreciationPerKm);

  const totalSharedCost = fuelCost + tollCost + depreciationCost;
  const rawCostPerSeat = totalSharedCost / safeSeats;
  const rawCapPrice = rawCostPerSeat * (1 + DEFAULT_TRIP_PRICING_RATES.contingencyMarginRatio);

  const costPerSeat = roundToNearestHundred(rawCostPerSeat, 500);
  const maxCapPrice = Math.max(costPerSeat, roundToNearestHundred(rawCapPrice, 500));
  const minSuggested = Math.max(500, roundToNearestHundred(rawCostPerSeat * 0.9, 500));
  const recommendedPrice = costPerSeat;

  return {
    distanceKm: Math.round(safeDistanceKm),
    fuelCost,
    tollCost,
    depreciationCost,
    totalSharedCost,
    costPerSeat,
    recommendedPrice,
    minSuggested,
    maxCapPrice,
    fuelPricePerLiter,
    tollRatePerStation,
    depreciationPerKm,
  };
}
