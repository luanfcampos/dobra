-- Up Migration
ALTER TABLE webhook_deliveries ADD COLUMN lease_until timestamptz;
GRANT UPDATE(status, attempts, last_status_code, lease_until) ON webhook_deliveries TO app;

-- Down Migration
REVOKE UPDATE(status, attempts, last_status_code, lease_until) ON webhook_deliveries FROM app;
ALTER TABLE webhook_deliveries DROP COLUMN lease_until;
