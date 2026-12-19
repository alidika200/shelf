-- Hand-edited: removed Prisma's "ALTER COLUMN search_vector DROP DEFAULT"
-- (see the note in schema.prisma; PostgreSQL rejects it for a generated column).

-- CreateTable
CREATE TABLE "collections" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_books" (
    "collection_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,

    CONSTRAINT "collection_books_pkey" PRIMARY KEY ("collection_id","book_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "collections_user_id_name_key_key" ON "collections"("user_id", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "collections_id_user_id_key" ON "collections"("id", "user_id");

-- CreateIndex
CREATE INDEX "collection_books_user_id_book_id_idx" ON "collection_books"("user_id", "book_id");

-- AddForeignKey
ALTER TABLE "collections" ADD CONSTRAINT "collections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_books" ADD CONSTRAINT "collection_books_collection_id_user_id_fkey" FOREIGN KEY ("collection_id", "user_id") REFERENCES "collections"("id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_books" ADD CONSTRAINT "collection_books_user_id_book_id_fkey" FOREIGN KEY ("user_id", "book_id") REFERENCES "shelf_entries"("user_id", "book_id") ON DELETE CASCADE ON UPDATE CASCADE;
