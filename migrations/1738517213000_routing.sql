-- Up Migration
ALTER TABLE outbox_events ADD COLUMN routed_at timestamptz,
  ALTER COLUMN created_at SET DEFAULT clock_timestamp();
ALTER TABLE webhook_endpoints ALTER COLUMN created_at SET DEFAULT clock_timestamp();
CREATE INDEX eligible_endpoints ON webhook_endpoints(client_id, created_at) WHERE active;
CREATE INDEX unrouted_events ON outbox_events(created_at) WHERE routed_at IS NULL AND published_at IS NULL;
GRANT UPDATE(routed_at, published_at) ON outbox_events TO app;
GRANT SELECT ON webhook_endpoints TO app;
GRANT SELECT, INSERT(event_id, endpoint_id) ON webhook_deliveries TO app;

-- Down Migration
REVOKE SELECT, INSERT(event_id, endpoint_id) ON webhook_deliveries FROM app;
REVOKE SELECT ON webhook_endpoints FROM app;
REVOKE UPDATE(routed_at, published_at) ON outbox_events FROM app;
DROP INDEX unrouted_events, eligible_endpoints;
ALTER TABLE webhook_endpoints ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE outbox_events DROP COLUMN routed_at, ALTER COLUMN created_at SET DEFAULT now();
