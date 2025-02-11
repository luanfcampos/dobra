-- Up Migration
ALTER TABLE webhook_deliveries ADD COLUMN dispatch_pending boolean NOT NULL DEFAULT false;
CREATE INDEX due_dispatch ON webhook_deliveries(next_attempt_at) WHERE dispatch_pending;
CREATE INDEX expired_claims ON webhook_deliveries(lease_until) WHERE lease_until IS NOT NULL;
GRANT UPDATE(next_attempt_at, dispatch_pending) ON webhook_deliveries TO app;

-- Down Migration
REVOKE UPDATE(next_attempt_at, dispatch_pending) ON webhook_deliveries FROM app;
DROP INDEX due_dispatch, expired_claims;
ALTER TABLE webhook_deliveries DROP COLUMN dispatch_pending;
