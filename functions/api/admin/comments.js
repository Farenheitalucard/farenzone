import { getSessionAdmin, hasPermission, PERMISSIONS } from './_lib'
import {
  COMMENT_LIMITS,
  COMMENT_STATUSES,
  cleanCommentText,
  commentToClient,
  ensureCommentsSchema,
  isCommentStatus,
  json,
  toPositiveInt,
} from '../_comments'

async function requireModerator(context) {
  const token = (context.request.headers.get('x-admin-token') || '').trim()
  const admin = await getSessionAdmin(context.env, token)
  if (!admin) return { response: json({ error: 'unauthorized' }, 401) }
  if (!hasPermission(admin, PERMISSIONS.games)) {
    return { response: json({ error: 'forbidden' }, 403) }
  }
  return { admin }
}

async function getCounts(db) {
  const counts = { pending: 0, approved: 0, spam: 0 }
  const rows = await db
    .prepare(`SELECT status, COUNT(*) AS total FROM comments GROUP BY status`)
    .all()
  for (const row of rows.results || []) {
    if (isCommentStatus(row.status)) counts[row.status] = Number(row.total || 0)
  }
  return counts
}

export async function onRequestGet(context) {
  const { response } = await requireModerator(context)
  if (response) return response

  if (!context.env.COMMENTS_DB) {
    return json({
      comments: [],
      counts: { pending: 0, approved: 0, spam: 0 },
      enabled: false,
    })
  }

  const db = context.env.COMMENTS_DB
  await ensureCommentsSchema(db)

  const url = new URL(context.request.url)
  const status = isCommentStatus(url.searchParams.get('status'))
    ? url.searchParams.get('status')
    : 'pending'
  const limit = toPositiveInt(url.searchParams.get('limit'), 100, 200) || 100
  const offset = toPositiveInt(url.searchParams.get('offset'), 0, 100000)

  const [rows, counts] = await Promise.all([
    db
      .prepare(
        `SELECT c.id, c.game_id, c.name, c.body, c.status, c.created_at, c.is_admin, c.parent_id, c.liked,
                p.name AS parent_name, p.body AS parent_body, p.status AS parent_status
         FROM comments c
         LEFT JOIN comments p ON p.id = c.parent_id
         WHERE c.status = ?
         ORDER BY c.created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(status, limit, offset)
      .all(),
    getCounts(db),
  ])

  return json({
    comments: (rows.results || []).map(commentToClient),
    counts,
    enabled: true,
    status,
  })
}

export async function onRequestPost(context) {
  const { response } = await requireModerator(context)
  if (response) return response

  if (!context.env.COMMENTS_DB) return json({ error: 'comments_unavailable' }, 503)
  const db = context.env.COMMENTS_DB
  await ensureCommentsSchema(db)

  let payload
  try {
    payload = await context.request.json()
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  const parentId = cleanCommentText(payload?.parent, 64)
  if (!parentId) return json({ error: 'missing_parent' }, 400)

  const body = cleanCommentText(payload?.body, COMMENT_LIMITS.body)
  if (body.length < 3) return json({ error: 'comment_too_short' }, 400)

  const parent = await db
    .prepare(`SELECT id, game_id, parent_id FROM comments WHERE id = ?`)
    .bind(parentId)
    .first()
  if (!parent) return json({ error: 'not_found' }, 404)
  if (parent.parent_id) return json({ error: 'invalid_parent' }, 400)

  const id = crypto.randomUUID()
  const now = Date.now()

  await db
    .prepare(
      `INSERT INTO comments (id, game_id, name, body, status, created_at, ip_hash, parent_id, is_admin)
       VALUES (?, ?, ?, ?, 'approved', ?, NULL, ?, 1)`,
    )
    .bind(id, parent.game_id, 'FarenZone', body, now, parentId)
    .run()

  return json(
    {
      ok: true,
      comment: {
        id,
        gameId: parent.game_id,
        name: 'FarenZone',
        body,
        status: 'approved',
        createdAt: now,
        parentId,
        isAdmin: true,
      },
    },
    201,
  )
}

export async function onRequestPut(context) {
  const { response } = await requireModerator(context)
  if (response) return response

  if (!context.env.COMMENTS_DB) return json({ error: 'comments_unavailable' }, 503)
  const db = context.env.COMMENTS_DB
  await ensureCommentsSchema(db)

  let payload
  try {
    payload = await context.request.json()
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  const id = cleanCommentText(payload?.id, 64)
  if (!id) return json({ error: 'missing_id' }, 400)

  // Corazón «Me encanta»: solo el administrador puede activarlo o quitarlo.
  if (typeof payload?.liked === 'boolean') {
    const liked = payload.liked ? 1 : 0
    const result = await db
      .prepare(`UPDATE comments SET liked = ? WHERE id = ?`)
      .bind(liked, id)
      .run()
    if (Number(result?.meta?.changes || 0) === 0) return json({ error: 'not_found' }, 404)
    return json({ ok: true, id, liked: liked === 1 })
  }

  const status = payload?.status
  if (!isCommentStatus(status)) {
    return json({ error: 'invalid_status', allowed: COMMENT_STATUSES }, 400)
  }

  const result = await db
    .prepare(`UPDATE comments SET status = ? WHERE id = ?`)
    .bind(status, id)
    .run()

  if (Number(result?.meta?.changes || 0) === 0) return json({ error: 'not_found' }, 404)
  return json({ ok: true, id, status })
}

export async function onRequestDelete(context) {
  const { response } = await requireModerator(context)
  if (response) return response

  if (!context.env.COMMENTS_DB) return json({ error: 'comments_unavailable' }, 503)
  const db = context.env.COMMENTS_DB
  await ensureCommentsSchema(db)

  const id = cleanCommentText(new URL(context.request.url).searchParams.get('id'), 64)
  if (!id) return json({ error: 'missing_id' }, 400)

  // Al eliminar un comentario principal se eliminan también sus respuestas.
  const result = await db.batch([
    db.prepare(`DELETE FROM comments WHERE parent_id = ?`).bind(id),
    db.prepare(`DELETE FROM comments WHERE id = ?`).bind(id),
  ])
  const changes = Number(result?.[1]?.meta?.changes || 0)
  if (changes === 0) return json({ error: 'not_found' }, 404)
  return json({ ok: true, id })
}
