-- Remove legacy anonymous authentication replay entries containing bearer tokens
-- or account recovery responses. Anonymous mutations are confined to auth routes.
DELETE FROM idempotency_keys WHERE scope = 'anonymous';
-- Authenticated requests may have included a bearer token when calling login.
DELETE FROM idempotency_keys WHERE response_body ? 'token';
