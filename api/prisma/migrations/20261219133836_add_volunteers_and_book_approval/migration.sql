-- Hand-edited: Prisma also emitted
--   ALTER COLUMN "search_vector" DROP DEFAULT
-- on "books" because it cannot model generated columns and sees one as a column
-- with a default. PostgreSQL rejects that statement, and the column must stay
-- generated, so it was removed.

-- CreateEnum
CREATE TYPE "BookStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
-- The new value is not used anywhere in this migration: PostgreSQL does not
-- allow a value added to an existing enum to be used in the same transaction.
ALTER TYPE "Role" ADD VALUE 'VOLUNTEER';

-- AlterTable
ALTER TABLE "books" ADD COLUMN     "rejection_reason" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by_id" UUID,
ADD COLUMN     "status" "BookStatus" NOT NULL DEFAULT 'PENDING';

-- Hand-written: every book that existed before the approval workflow was
-- already public, so it stays public. Only books added from now on start as
-- PENDING (the column default). No reviewer is recorded for them.
UPDATE "books" SET "status" = 'APPROVED';

-- CreateIndex
CREATE INDEX "books_status_idx" ON "books"("status");

-- AddForeignKey
ALTER TABLE "books" ADD CONSTRAINT "books_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
