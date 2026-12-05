export const COMMENT_STATUSES = ['pending', 'approved', 'spam']

export const COMMENT_LIMITS = {
  game: 80,
  name: 40,
  body: 800,
  maxBodyBytes: 20000,
}

const RATE_WINDOW_MS = 60 * 1000
const GAME_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

const schemaReady = new WeakSet()

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

export function isCommentStatus(value) {
  return COMMENT_STATUSES.includes(value)
}

export function cleanCommentText(value, max) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max)
}

export function cleanGameId(value) {
  const id = cleanCommentText(value, COMMENT_LIMITS.game)
  return GAME_ID_RE.test(id) ? id : ''
}

export function toPositiveInt(value, fallback, max) {
  const number = Number.parseInt(value, 10)
  if (!Number.isFinite(number) || number < 0) return fallback
  return Math.min(number, max)
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

export function getClientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for') || ''
  return (
    request.headers.get('cf-connecting-ip') ||
    forwarded.split(',')[0].trim() ||
    'unknown'
  )
}

export async function hashClientIp(request, env) {
  const salt = env.COMMENTS_IP_SALT || env.TURNSTILE_SECRET || 'farenzone-comments'
  return sha256Hex(`${salt}:${getClientIp(request)}`)
}

async function ensureColumn(db, table, column, definition) {
  const info = await db.prepare(`PRAGMA table_info(${table})`).all()
  const exists = (info.results || []).some((row) => row.name === column)
  if (exists) return
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run()
  } catch {
    /* another request may have added it first */
  }
}

export async function ensureCommentsSchema(db) {
  if (!db) return false
  if (schemaReady.has(db)) return true

  await db.prepare(`CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL,
      name TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      ip_hash TEXT,
      parent_id TEXT,
      is_admin INTEGER NOT NULL DEFAULT 0,
      liked INTEGER NOT NULL DEFAULT 0
    )`).run()

  // Bases creadas antes de las respuestas: añadir las columnas que falten.
  await ensureColumn(db, 'comments', 'parent_id', 'TEXT')
  await ensureColumn(db, 'comments', 'is_admin', 'INTEGER NOT NULL DEFAULT 0')
  await ensureColumn(db, 'comments', 'liked', 'INTEGER NOT NULL DEFAULT 0')

  await db.batch([
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_comments_game ON comments (game_id, status, created_at)`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_comments_status ON comments (status, created_at)`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_comments_ip ON comments (ip_hash, created_at)`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments (parent_id, status, created_at)`,
    ),
  ])

  schemaReady.add(db)
  return true
}

export async function isRateLimited(db, ipHash, now = Date.now()) {
  const row = await db
    .prepare(`SELECT COUNT(*) AS total FROM comments WHERE ip_hash = ? AND created_at > ?`)
    .bind(ipHash, now - RATE_WINDOW_MS)
    .first()
  return Number(row?.total || 0) > 0
}

export async function verifyTurnstile(request, token, env) {
  if (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY) return true
  if (typeof token !== 'string' || !token || token.length > 2048) return false

  const form = new FormData()
  form.append('secret', env.TURNSTILE_SECRET)
  form.append('response', token)
  const ip = getClientIp(request)
  if (ip && ip !== 'unknown') form.append('remoteip', ip)

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    })
    if (!response.ok) return false
    const data = await response.json()
    return data?.success === true
  } catch {
    return false
  }
}

export function commentToClient(row) {
  return {
    id: row.id,
    gameId: row.game_id,
    name: row.name,
    body: row.body,
    status: row.status,
    createdAt: Number(row.created_at),
    parentId: row.parent_id || null,
    parentName: row.parent_name || null,
    parentBody: row.parent_body || null,
    parentStatus: row.parent_status || null,
    isAdmin: Number(row.is_admin || 0) === 1,
    liked: Number(row.liked || 0) === 1,
  }
}
