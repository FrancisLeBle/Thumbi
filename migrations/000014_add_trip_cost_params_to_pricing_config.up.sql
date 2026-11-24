-- 000014_add_trip_cost_params_to_pricing_config.up.sql
-- Parametrización dinámica de combustible, peajes y depreciación/desgaste vehicular en platform_pricing_config
-- Permite actualizar valores operativos en producción sin modificar código ni redesplegar.

ALTER TABLE platform_pricing_config
    ADD COLUMN IF NOT EXISTS fuel_price_per_liter NUMERIC(10, 2) NOT NULL DEFAULT 1100.00,
    ADD COLUMN IF NOT EXISTS fuel_consumption_liters_per_100km NUMERIC(5, 2) NOT NULL DEFAULT 8.50,
    ADD COLUMN IF NOT EXISTS toll_rate_per_station NUMERIC(10, 2) NOT NULL DEFAULT 1500.00,
    ADD COLUMN IF NOT EXISTS toll_interval_km INT NOT NULL DEFAULT 130,
    ADD COLUMN IF NOT EXISTS vehicle_depreciation_per_km NUMERIC(10, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE platform_pricing_config
    DROP CONSTRAINT IF EXISTS chk_ppc_fuel_price_positive,
    DROP CONSTRAINT IF EXISTS chk_ppc_fuel_consumption_range,
    DROP CONSTRAINT IF EXISTS chk_ppc_toll_rate_non_negative,
    DROP CONSTRAINT IF EXISTS chk_ppc_toll_interval_min,
    DROP CONSTRAINT IF EXISTS chk_ppc_depreciation_non_negative;

ALTER TABLE platform_pricing_config
    ADD CONSTRAINT chk_ppc_fuel_price_positive CHECK (fuel_price_per_liter > 0),
    ADD CONSTRAINT chk_ppc_fuel_consumption_range CHECK (fuel_consumption_liters_per_100km > 0 AND fuel_consumption_liters_per_100km <= 50),
    ADD CONSTRAINT chk_ppc_toll_rate_non_negative CHECK (toll_rate_per_station >= 0),
    ADD CONSTRAINT chk_ppc_toll_interval_min CHECK (toll_interval_km >= 10),
    ADD CONSTRAINT chk_ppc_depreciation_non_negative CHECK (vehicle_depreciation_per_km >= 0);
