-- 000014_add_trip_cost_params_to_pricing_config.down.sql

ALTER TABLE platform_pricing_config
    DROP CONSTRAINT IF EXISTS chk_ppc_fuel_price_positive,
    DROP CONSTRAINT IF EXISTS chk_ppc_fuel_consumption_range,
    DROP CONSTRAINT IF EXISTS chk_ppc_toll_rate_non_negative,
    DROP CONSTRAINT IF EXISTS chk_ppc_toll_interval_min,
    DROP CONSTRAINT IF EXISTS chk_ppc_depreciation_non_negative;

ALTER TABLE platform_pricing_config
    DROP COLUMN IF EXISTS fuel_price_per_liter,
    DROP COLUMN IF EXISTS fuel_consumption_liters_per_100km,
    DROP COLUMN IF EXISTS toll_rate_per_station,
    DROP COLUMN IF EXISTS toll_interval_km,
    DROP COLUMN IF EXISTS vehicle_depreciation_per_km;
