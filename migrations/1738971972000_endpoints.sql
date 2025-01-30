-- Up Migration
GRANT INSERT(id, client_id, url, secret_encrypted) ON webhook_endpoints TO app;

-- Down Migration
REVOKE INSERT(id, client_id, url, secret_encrypted) ON webhook_endpoints FROM app;
