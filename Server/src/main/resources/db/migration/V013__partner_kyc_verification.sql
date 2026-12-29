-- SmartPark V4.2 Strict Partner KYC & Legal Liability Verification (Zero-Trust Onboarding)
-- Stores owner legal identity (12-digit CCCD), site permit, matched bank account, liability contract,
-- security deposit, and mandatory 5-point Admin verification checklist directly in PostgreSQL.

CREATE TABLE IF NOT EXISTS partner_kyc_profiles (
    id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lot_id                          UUID NOT NULL UNIQUE REFERENCES lots(id) ON DELETE RESTRICT,
    owner_user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    national_id_number              VARCHAR(20) NOT NULL,
    business_license_no             VARCHAR(60),
    site_permit_ref                 VARCHAR(150) NOT NULL,
    bank_name                       VARCHAR(100) NOT NULL,
    bank_account_number             VARCHAR(40) NOT NULL,
    bank_account_holder             VARCHAR(150) NOT NULL,
    contract_number                 VARCHAR(80) NOT NULL,
    security_deposit_vnd            BIGINT NOT NULL DEFAULT 0 CHECK (security_deposit_vnd >= 0),
    liability_pledge_signed         BOOLEAN NOT NULL DEFAULT FALSE,
    evidence_notes                  TEXT,
    kyc_status                      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                                    CHECK (kyc_status IN ('PENDING', 'APPROVED', 'REJECTED')),
    check_identity_verified         BOOLEAN NOT NULL DEFAULT FALSE,
    check_site_permit_verified      BOOLEAN NOT NULL DEFAULT FALSE,
    check_field_inspection_done     BOOLEAN NOT NULL DEFAULT FALSE,
    check_bank_owner_matched        BOOLEAN NOT NULL DEFAULT FALSE,
    check_liability_contract_signed BOOLEAN NOT NULL DEFAULT FALSE,
    reviewed_by                     UUID REFERENCES users(id) ON DELETE RESTRICT,
    reviewed_at                     TIMESTAMPTZ,
    review_notes                    TEXT,
    created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_kyc_owner ON partner_kyc_profiles (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_partner_kyc_national_id ON partner_kyc_profiles (national_id_number);
CREATE INDEX IF NOT EXISTS idx_partner_kyc_status ON partner_kyc_profiles (kyc_status, created_at DESC);

-- Backfill existing seeded lots so current ACTIVE lots have verified KYC records and PENDING lots await 5-point review
INSERT INTO partner_kyc_profiles (
    lot_id, owner_user_id, national_id_number, business_license_no, site_permit_ref,
    bank_name, bank_account_number, bank_account_holder, contract_number,
    security_deposit_vnd, liability_pledge_signed, evidence_notes, kyc_status,
    check_identity_verified, check_site_permit_verified, check_field_inspection_done,
    check_bank_owner_matched, check_liability_contract_signed, reviewed_at, review_notes
)
SELECT
    l.id,
    ur.user_id,
    '001090' || LPAD((ABS(HASHTEXT(l.id::text)) % 1000000)::text, 6, '0'),
    CASE WHEN l.lot_type IN ('COMMERCIAL', 'OFFICE', 'PUBLIC') THEN 'MST-010' || LPAD((ABS(HASHTEXT(l.name)) % 10000000)::text, 7, '0') ELSE NULL END,
    'GP-TRONGXE-' || UPPER(SUBSTRING(l.id::text, 1, 8)),
    'Vietcombank',
    '102' || LPAD((ABS(HASHTEXT(ur.user_id::text)) % 1000000000)::text, 9, '0'),
    u.full_name,
    'HD-SMARTPARK-' || UPPER(SUBSTRING(l.id::text, 1, 6)),
    CASE WHEN l.lot_type IN ('COMMERCIAL', 'OFFICE') THEN 50000000 ELSE 10000000 END,
    TRUE,
    'Đã lưu bản sao CCCD, giấy phép mặt bằng & ảnh chụp thực địa cổng bãi',
    CASE WHEN l.status = 'ACTIVE' THEN 'APPROVED' ELSE 'PENDING' END,
    (l.status = 'ACTIVE'),
    (l.status = 'ACTIVE'),
    (l.status = 'ACTIVE'),
    (l.status = 'ACTIVE'),
    (l.status = 'ACTIVE'),
    CASE WHEN l.status = 'ACTIVE' THEN now() ELSE NULL END,
    CASE WHEN l.status = 'ACTIVE' THEN 'Hồ sơ pháp lý & thực địa đã đạt chuẩn hệ sinh thái xanh SmartPark' ELSE NULL END
FROM lots l
JOIN LATERAL (
    SELECT ur2.user_id FROM user_roles ur2
    WHERE ur2.lot_id = l.id AND ur2.role = 'OWNER' AND ur2.status = 'ACTIVE'
    ORDER BY ur2.created_at ASC LIMIT 1
) ur ON TRUE
JOIN users u ON u.id = ur.user_id
WHERE NOT EXISTS (SELECT 1 FROM partner_kyc_profiles pk WHERE pk.lot_id = l.id);
