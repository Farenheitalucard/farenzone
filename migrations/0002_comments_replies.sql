-- Respuestas a comentarios (hilos de un nivel)
-- Ejecutar una sola vez con:
-- npx wrangler d1 execute farenzone-comments --remote --file=migrations/0002_comments_replies.sql

ALTER TABLE comments ADD COLUMN parent_id TEXT;
ALTER TABLE comments ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments (parent_id, status, created_at);
