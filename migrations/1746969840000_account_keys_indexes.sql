-- Up Migration
CREATE INDEX accounts_client ON accounts(client_id);
CREATE INDEX pix_keys_account ON pix_keys(account_id);

-- Down Migration
DROP INDEX pix_keys_account, accounts_client;
