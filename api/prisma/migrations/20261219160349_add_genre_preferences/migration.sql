-- Hand-edited: removed Prisma's "ALTER COLUMN search_vector DROP DEFAULT"
-- (see the note in schema.prisma; PostgreSQL rejects it for a generated column).

-- CreateTable
CREATE TABLE "genre_preferences" (
    "user_id" UUID NOT NULL,
    "genre_id" UUID NOT NULL,

    CONSTRAINT "genre_preferences_pkey" PRIMARY KEY ("user_id","genre_id")
);

-- CreateIndex
CREATE INDEX "genre_preferences_genre_id_idx" ON "genre_preferences"("genre_id");

-- AddForeignKey
ALTER TABLE "genre_preferences" ADD CONSTRAINT "genre_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "genre_preferences" ADD CONSTRAINT "genre_preferences_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "genres"("id") ON DELETE CASCADE ON UPDATE CASCADE;
