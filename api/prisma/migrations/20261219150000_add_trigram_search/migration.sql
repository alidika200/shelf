-- Hand-written: pg_trgm provides similarity(), used to spot a suggested book
-- that is probably in the library already despite a typo or a missing "The".
-- It is a trusted extension, so the database owner may install it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
