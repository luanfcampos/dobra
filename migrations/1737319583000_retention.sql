-- Up Migration
CREATE FUNCTION stamp_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER receipt_retention BEFORE UPDATE OF response_status ON idempotency_keys
FOR EACH ROW WHEN (OLD.response_status IS NULL AND NEW.response_status IS NOT NULL)
EXECUTE FUNCTION stamp_receipt();

-- Down Migration
DROP TRIGGER receipt_retention ON idempotency_keys;
DROP FUNCTION stamp_receipt();
