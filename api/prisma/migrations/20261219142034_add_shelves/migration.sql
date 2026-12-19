-- Hand-edited: removed Prisma's "ALTER COLUMN search_vector DROP DEFAULT"
-- (see the note in schema.prisma; PostgreSQL rejects it for a generated column).

-- CreateEnum
CREATE TYPE "ShelfStatus" AS ENUM ('WANT_TO_READ', 'READING', 'READ');

-- CreateTable
CREATE TABLE "shelf_entries" (
    "user_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "shelf" "ShelfStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shelf_entries_pkey" PRIMARY KEY ("user_id","book_id")
);

-- CreateIndex
CREATE INDEX "shelf_entries_user_id_shelf_idx" ON "shelf_entries"("user_id", "shelf");

-- CreateIndex
CREATE INDEX "shelf_entries_book_id_idx" ON "shelf_entries"("book_id");

-- AddForeignKey
ALTER TABLE "shelf_entries" ADD CONSTRAINT "shelf_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shelf_entries" ADD CONSTRAINT "shelf_entries_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;
