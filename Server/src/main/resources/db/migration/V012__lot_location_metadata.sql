-- SmartPark V4.2 Lot Location Metadata & Coordinate Integrity (PostgreSQL)
-- Persists exact Google Maps location source (GPS / COORDINATE / GOOGLE_MAPS) and update timestamp directly in DB.

ALTER TABLE lots
    ADD COLUMN IF NOT EXISTS location_source VARCHAR(30) NOT NULL DEFAULT 'COORDINATE',
    ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lots_latitude_range') THEN
        ALTER TABLE lots ADD CONSTRAINT chk_lots_latitude_range CHECK (latitude >= -90 AND latitude <= 90);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lots_longitude_range') THEN
        ALTER TABLE lots ADD CONSTRAINT chk_lots_longitude_range CHECK (longitude >= -180 AND longitude <= 180);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lots_location_source') THEN
        ALTER TABLE lots ADD CONSTRAINT chk_lots_location_source CHECK (location_source IN ('GPS', 'COORDINATE', 'GOOGLE_MAPS'));
    END IF;
END $$;
