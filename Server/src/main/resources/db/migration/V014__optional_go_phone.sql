-- Email-only Go registration: no user may claim a phone number without a future verified-phone flow.
-- Preserve existing UNIQUE constraint: all non-null phone numbers remain unique.
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE users ADD CONSTRAINT chk_users_phone_verified_requires_phone
    CHECK (phone IS NOT NULL OR NOT phone_verified);