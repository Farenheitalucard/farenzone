-- Corazón «Me encanta» del administrador en comentarios y respuestas.
-- Ejecutar una sola vez con:
-- npx wrangler d1 execute farenzone-comments --remote --file=migrations/0003_comments_likes.sql

ALTER TABLE comments ADD COLUMN liked INTEGER NOT NULL DEFAULT 0;
