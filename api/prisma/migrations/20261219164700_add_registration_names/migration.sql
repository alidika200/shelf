-- Existing display names cannot reliably be split into given and family names.
ALTER TABLE "users"
    ADD COLUMN "first_name" TEXT,
    ADD COLUMN "last_name" TEXT;
