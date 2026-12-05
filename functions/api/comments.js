import {
  COMMENT_LIMITS,
  cleanCommentText,
  cleanGameId,
  commentToClient,
  ensureCommentsSchema,
  hashClientIp,
  isRateLimited,
  json,
  toPositiveInt,
  verifyTurnstile,
} from './_comments'

export async function onRequestGet(context) {
  const { request, env } = context

  if (!env.COMMENTS_DB) {
    return json({ comments: [], total: 0, enabled: false, turnstileSiteKey: '' })
  }

  await ensureCommentsSchema(env.COMMENTS_DB)

  const url = new URL(request.url)
  const game = cleanGameId(url.searchParams.get('game'))
  if (!game) return json({ error: 'missing_game' }, 400)

  const limit = toPositiveInt(url.searchParams.get('limit'), 10, 50) || 10
  const offset = toPositiveInt(url.searchParams.get('offset'), 0, 100000)

  const [rows, count] = await Promise.all([
    env.COMMENTS_DB.prepare(
      `SELECT id, game_id, name, body, created_at, parent_id, is_admin, liked
       FROM comments
       WHERE game_id = ? AND status = 'approved' AND parent_id IS NULL
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
    )
      .bind(game, limit, offset)
      .all(),
    env.COMMENTS_DB.prepare(
      `SELECT COUNT(*) AS total FROM comments
       WHERE game_id = ? AND status = 'approved' AND parent_id IS NULL`,
    )
      .bind(game)
      .first(),
  ])

  const topLevel = rows.results || []
  const repliesByParent = new Map()

  if (topLevel.length > 0) {
    const placeholders = topLevel.map(() => '?').join(',')
    const replies = await env.COMMENTS_DB.prepare(
      `SELECT id, game_id, name, body, created_at, parent_id, is_admin, liked
       FROM comments
       WHERE game_id = ? AND status = 'approved' AND parent_id IN (${placeholders})
       ORDER BY created_at ASC`,
    )
      .bind(game, ...topLevel.map((row) => row.id))
      .all()

    for (const reply of replies.results || []) {
      const list = repliesByParent.get(reply.parent_id) || []
      list.push(commentToClient(reply))
      repliesByParent.set(reply.parent_id, list)
    }
  }

  return json({
    comments: topLevel.map((row) => ({
      ...commentToClient(row),
      replies: repliesByParent.get(row.id) || [],
    })),
    total: Number(count?.total || 0),
    enabled: true,
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || '',
  })
}

export async function onRequestPost(context) {
  const { request, env } = context

  if (!env.COMMENTS_DB) return json({ error: 'comments_unavailable' }, 503)

  await ensureCommentsSchema(env.COMMENTS_DB)

  const length = Number(request.headers.get('content-length') || 0)
  if (length > COMMENT_LIMITS.maxBodyBytes) return json({ error: 'payload_too_large' }, 413)

  let payload
  try {
    payload = await request.json()
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  // Honeypot: a real visitor never fills this hidden field.
  if (cleanCommentText(payload?.website, 200)) {
    return json({ ok: true, status: 'pending' }, 201)
  }

  const game = cleanGameId(payload?.game)
  if (!game) return json({ error: 'missing_game' }, 400)

  const name = cleanCommentText(payload?.name, COMMENT_LIMITS.name)
  if (!name) return json({ error: 'missing_name' }, 400)

  const body = cleanCommentText(payload?.body, COMMENT_LIMITS.body)
  if (body.length < 3) return json({ error: 'comment_too_short' }, 400)

  // Las respuestas solo pueden apuntar a un comentario principal aprobado.
  const parentId = cleanCommentText(payload?.parent, 64)
  if (parentId) {
    const parent = await env.COMMENTS_DB.prepare(
      `SELECT id, game_id, status, parent_id FROM comments WHERE id = ?`,
    )
      .bind(parentId)
      .first()
    if (
      !parent ||
      parent.game_id !== game ||
      parent.status !== 'approved' ||
      parent.parent_id
    ) {
      return json({ error: 'invalid_parent' }, 400)
    }
  }

  if (!(await verifyTurnstile(request, payload?.token, env))) {
    return json({ error: 'captcha_failed' }, 400)
  }

  const ipHash = await hashClientIp(request, env)
  const now = Date.now()
  if (await isRateLimited(env.COMMENTS_DB, ipHash, now)) {
    return json({ error: 'rate_limited' }, 429)
  }

  const id = crypto.randomUUID()
  const autoApprove = String(env.COMMENTS_AUTO_APPROVE || '').toLowerCase() === 'true'
  const status = autoApprove ? 'approved' : 'pending'

  await env.COMMENTS_DB.prepare(
    `INSERT INTO comments (id, game_id, name, body, status, created_at, ip_hash, parent_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, game, name, body, status, now, ipHash, parentId || null)
    .run()

  return json({ ok: true, status, parentId: parentId || null }, 201)
}
