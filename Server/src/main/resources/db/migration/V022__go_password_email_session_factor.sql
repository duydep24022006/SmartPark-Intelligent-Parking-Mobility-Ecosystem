-- Existing sessions remain unverified; only the strict verified GO issue path sets true.
ALTER TABLE auth_sessions ADD COLUMN go_password_email_verified boolean NOT NULL DEFAULT false;
ALTER TABLE auth_sessions ADD CONSTRAINT ck_auth_session_go_email_factor
    CHECK (NOT go_password_email_verified OR portal='GO');
CREATE FUNCTION protect_go_password_email_session_factor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.go_password_email_verified IS DISTINCT FROM OLD.go_password_email_verified THEN
        RAISE EXCEPTION 'Session factor provenance is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER auth_session_go_email_factor_immutable
    BEFORE UPDATE OF go_password_email_verified ON auth_sessions
    FOR EACH ROW EXECUTE FUNCTION protect_go_password_email_session_factor();
