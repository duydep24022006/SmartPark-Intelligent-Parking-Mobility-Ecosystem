-- UNKNOWN is not an assertion that benefits are absent. Existing/new lots are
-- fail-closed until their owner/manager explicitly affirms the narrow policy.
ALTER TABLE lots
    ADD COLUMN booked_pricing_policy VARCHAR(24) NOT NULL DEFAULT 'UNKNOWN'
        CHECK(booked_pricing_policy IN ('UNKNOWN','PLAIN_TARIFF_ONLY')),
    ADD COLUMN booked_pricing_policy_version BIGINT NOT NULL DEFAULT 0 CHECK(booked_pricing_policy_version >= 0),
    ADD COLUMN booked_pricing_policy_actor UUID REFERENCES users(id) ON DELETE RESTRICT,
    ADD COLUMN booked_pricing_policy_at TIMESTAMPTZ,
    ADD CONSTRAINT chk_booked_pricing_policy_affirmation CHECK (
        (booked_pricing_policy='UNKNOWN' AND booked_pricing_policy_version=0
            AND booked_pricing_policy_actor IS NULL AND booked_pricing_policy_at IS NULL)
        OR (booked_pricing_policy_version>0 AND booked_pricing_policy_actor IS NOT NULL AND booked_pricing_policy_at IS NOT NULL)
    );
-- Quotes created before this migration cannot prove the policy/rounding
-- revision and are ineligible for complete-price assessment. No backfill.
ALTER TABLE booked_base_quotes
    ADD COLUMN pricing_policy_version BIGINT CHECK(pricing_policy_version>=0),
    ADD COLUMN cash_rounding_step INTEGER CHECK(cash_rounding_step>=1),
    ADD COLUMN lot_config_version BIGINT CHECK(lot_config_version>=0),
    ADD CONSTRAINT chk_booked_quote_policy_snapshot CHECK (
        (pricing_policy_version IS NULL AND cash_rounding_step IS NULL AND lot_config_version IS NULL)
        OR (pricing_policy_version IS NOT NULL AND cash_rounding_step IS NOT NULL AND lot_config_version IS NOT NULL)
    );