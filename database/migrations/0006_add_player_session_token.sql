-- 0006: per-account session token (2026-12-06).
-- syncProgress/buyMap/selectMap accept a playerId with no proof of
-- identity, so anyone could forge any account's score (2026-12-06
-- attack: owner's best forged to 9999, ~26 accounts mass-flagged by
-- forged 600+ syncs). loginOrRegister now issues a random UUID token
-- per account, stored here and required on every mutation. NULL until
-- the account's first login after this migration; a NULL stored token
-- never accepts a sync.
ALTER TABLE players ADD COLUMN session_token TEXT;
