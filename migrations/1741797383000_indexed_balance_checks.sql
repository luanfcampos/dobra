-- Up Migration
-- Verify existing history before relying on the inductive balance chain.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (
      SELECT balance_after_cents, SUM(CASE direction WHEN 'C' THEN amount_cents ELSE -amount_cents END)
        OVER (PARTITION BY account_id ORDER BY id) AS expected
      FROM ledger_entries
    ) history WHERE balance_after_cents <> expected
  ) OR EXISTS (
    SELECT 1 FROM accounts a LEFT JOIN ledger_entries l ON l.account_id=a.id
    GROUP BY a.id HAVING a.balance_cents <>
      COALESCE(SUM(CASE l.direction WHEN 'C' THEN l.amount_cents ELSE -l.amount_cents END), 0)
  ) THEN
    RAISE EXCEPTION 'Existing ledger requires reconciliation' USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION verify_account_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  account uuid;
  stored bigint;
  expected numeric;
  next_balance bigint;
  next_delta numeric;
BEGIN
  IF TG_TABLE_NAME = 'accounts' THEN account := NEW.id;
  ELSE account := NEW.account_id;
  END IF;
  SELECT balance_cents INTO STRICT stored FROM accounts WHERE id = account FOR NO KEY UPDATE;
  SELECT balance_after_cents INTO expected FROM ledger_entries
    WHERE account_id = account ORDER BY id DESC LIMIT 1;
  IF stored <> COALESCE(expected, 0) THEN
    RAISE EXCEPTION 'Inconsistent account balance' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'ledger_entries' THEN
    SELECT balance_after_cents INTO expected FROM ledger_entries
      WHERE account_id = account AND id < NEW.id ORDER BY id DESC LIMIT 1;
    IF NEW.balance_after_cents <> COALESCE(expected, 0) +
      (CASE NEW.direction WHEN 'C' THEN NEW.amount_cents ELSE -NEW.amount_cents END) THEN
      RAISE EXCEPTION 'Inconsistent entry balance' USING ERRCODE = '23514';
    END IF;
    -- A separately allocated identity can arrive out of order. Check its successor too.
    SELECT balance_after_cents, CASE direction WHEN 'C' THEN amount_cents ELSE -amount_cents END
      INTO next_balance, next_delta FROM ledger_entries
      WHERE account_id = account AND id > NEW.id ORDER BY id LIMIT 1;
    IF FOUND AND next_balance <> NEW.balance_after_cents::numeric + next_delta THEN
      RAISE EXCEPTION 'Inconsistent successor balance' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- Down Migration
CREATE OR REPLACE FUNCTION verify_account_balance() RETURNS trigger LANGUAGE plpgsql AS $$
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
