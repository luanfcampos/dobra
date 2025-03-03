-- Up Migration
ALTER TABLE accounts ADD CONSTRAINT safe_balance CHECK
  (balance_cents BETWEEN -9007199254740991 AND 9007199254740991),
  ADD CONSTRAINT safe_daily_limit CHECK (daily_limit_cents <= 9007199254740991);
ALTER TABLE transfers ADD CONSTRAINT safe_amount CHECK (amount_cents <= 9007199254740991);
ALTER TABLE ledger_entries ADD CONSTRAINT safe_entry_amount CHECK (amount_cents <= 9007199254740991),
  ADD CONSTRAINT safe_entry_balance CHECK (balance_after_cents BETWEEN -9007199254740991 AND 9007199254740991);

CREATE FUNCTION verify_account_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  account uuid;
  stored bigint;
  expected numeric;
BEGIN
  IF TG_TABLE_NAME = 'accounts' THEN account := NEW.id;
  ELSE account := NEW.account_id;
  END IF;
  SELECT balance_cents INTO STRICT stored FROM accounts WHERE id = account FOR NO KEY UPDATE;
  SELECT COALESCE(SUM(CASE direction WHEN 'C' THEN amount_cents ELSE -amount_cents END), 0)
    INTO expected FROM ledger_entries WHERE account_id = account;
  IF stored <> expected THEN
    RAISE EXCEPTION 'Inconsistent account balance' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'ledger_entries' THEN
    SELECT COALESCE(SUM(CASE direction WHEN 'C' THEN amount_cents ELSE -amount_cents END), 0)
      INTO expected FROM ledger_entries WHERE account_id = account AND id <= NEW.id;
    IF NEW.balance_after_cents <> expected THEN
      RAISE EXCEPTION 'Inconsistent entry balance' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER account_balance_consistency
  AFTER INSERT OR UPDATE ON accounts DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_account_balance();
CREATE CONSTRAINT TRIGGER ledger_balance_consistency
  AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_account_balance();

REVOKE INSERT ON ledger_entries FROM app;
GRANT INSERT(transfer_id, account_id, direction, amount_cents, balance_after_cents, created_at) ON ledger_entries TO app;

-- Down Migration
GRANT INSERT ON ledger_entries TO app;
DROP TRIGGER ledger_balance_consistency ON ledger_entries;
DROP TRIGGER account_balance_consistency ON accounts;
DROP FUNCTION verify_account_balance();
ALTER TABLE ledger_entries DROP CONSTRAINT safe_entry_amount, DROP CONSTRAINT safe_entry_balance;
ALTER TABLE transfers DROP CONSTRAINT safe_amount;
ALTER TABLE accounts DROP CONSTRAINT safe_balance, DROP CONSTRAINT safe_daily_limit;
