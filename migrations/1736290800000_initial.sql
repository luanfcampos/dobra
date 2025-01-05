-- Up Migration
CREATE TABLE clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  secret_hash bytea NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid REFERENCES clients,
  kind text NOT NULL DEFAULT 'CUSTOMER' CHECK (kind IN ('CUSTOMER','SYSTEM')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','BLOCKED')),
  balance_cents bigint NOT NULL DEFAULT 0,
  daily_limit_cents bigint NOT NULL DEFAULT 100000 CHECK (daily_limit_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'SYSTEM') = (client_id IS NULL)),
  CHECK (kind = 'SYSTEM' OR balance_cents >= 0)
);
CREATE UNIQUE INDEX single_system ON accounts(kind) WHERE kind = 'SYSTEM';
INSERT INTO accounts(kind) VALUES ('SYSTEM') ON CONFLICT DO NOTHING;

CREATE TABLE pix_keys (
  key varchar(77) PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('EMAIL','PHONE','RANDOM')),
  account_id uuid NOT NULL REFERENCES accounts,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('DEPOSIT','TRANSFER','REFUND')),
  debit_account_id uuid NOT NULL REFERENCES accounts,
  credit_account_id uuid NOT NULL REFERENCES accounts,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  original_id uuid REFERENCES transfers,
  description varchar(140),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (debit_account_id <> credit_account_id),
  CHECK ((type = 'REFUND') = (original_id IS NOT NULL))
);
CREATE INDEX transfers_debit ON transfers(debit_account_id, created_at);
CREATE INDEX transfers_original ON transfers(original_id) WHERE original_id IS NOT NULL;

CREATE TABLE ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transfer_id uuid NOT NULL REFERENCES transfers,
  account_id uuid NOT NULL REFERENCES accounts,
  direction char(1) NOT NULL CHECK (direction IN ('D','C')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  balance_after_cents bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transfer_id, direction)
);
CREATE INDEX ledger_statement ON ledger_entries(account_id, id DESC);

-- A unicidade por direção e a imutabilidade impedem lançamentos extras após o commit.
CREATE FUNCTION verify_pair() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF 2 <> (SELECT count(*) FROM ledger_entries
           WHERE transfer_id = NEW.id AND amount_cents = NEW.amount_cents
             AND account_id = CASE direction WHEN 'D' THEN NEW.debit_account_id
                                             ELSE NEW.credit_account_id END) THEN
    RAISE EXCEPTION 'Invalid ledger pair' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER require_pair AFTER INSERT ON transfers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_pair();

CREATE TABLE idempotency_keys (
  client_id uuid NOT NULL REFERENCES clients,
  key varchar(255) NOT NULL CHECK (length(key) > 0),
  request_hash bytea NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, key),
  CHECK ((response_status IS NULL) = (response_body IS NULL))
);
CREATE INDEX idempotency_expiration ON idempotency_keys(created_at);

CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  payload jsonb NOT NULL,
  traceparent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX pending_events ON outbox_events(created_at) WHERE published_at IS NULL;

CREATE TABLE webhook_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES clients,
  url text NOT NULL,
  secret_encrypted bytea NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE webhook_deliveries (
  event_id uuid NOT NULL REFERENCES outbox_events,
  endpoint_id uuid NOT NULL REFERENCES webhook_endpoints,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','DELIVERED','DEAD')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  last_status_code integer,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, endpoint_id)
);

GRANT SELECT ON clients TO app;
GRANT SELECT, INSERT(client_id), UPDATE(balance_cents) ON accounts TO app;
GRANT SELECT, INSERT ON transfers, ledger_entries, pix_keys, outbox_events TO app;
GRANT USAGE ON SEQUENCE ledger_entries_id_seq TO app;
GRANT SELECT, INSERT, UPDATE(response_status, response_body), DELETE ON idempotency_keys TO app;

-- Down Migration
DROP TABLE webhook_deliveries, webhook_endpoints, outbox_events, idempotency_keys,
  ledger_entries, transfers, pix_keys, accounts, clients;
DROP FUNCTION verify_pair();
