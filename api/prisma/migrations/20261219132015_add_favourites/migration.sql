-- Hand-edited: Prisma also emitted
--   ALTER TABLE "books" ALTER COLUMN "search_vector" DROP DEFAULT;
-- because it cannot model generated columns and sees one as a column with a
-- default. PostgreSQL rejects that statement, and the column must stay
-- generated, so it was removed.

-- CreateTable
CREATE TABLE "favourites" (
    "user_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favourites_pkey" PRIMARY KEY ("user_id","book_id")
);

-- CreateIndex
CREATE INDEX "favourites_book_id_idx" ON "favourites"("book_id");

-- AddForeignKey
ALTER TABLE "favourites" ADD CONSTRAINT "favourites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favourites" ADD CONSTRAINT "favourites_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;
