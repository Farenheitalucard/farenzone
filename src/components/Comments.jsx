import { useEffect, useRef, useState } from 'react'
import { useLanguage } from '../language-context'
import { useTheme } from '../theme-context'

const PAGE_SIZE = 10
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

let turnstilePromise = null

function loadTurnstile() {
  if (typeof window === 'undefined') return Promise.reject(new Error('no_window'))
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (turnstilePromise) return turnstilePromise

  turnstilePromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-farenzone-turnstile]')
    const script = existing || document.createElement('script')

    const onLoad = () => resolve(window.turnstile)
    const onError = () => {
      turnstilePromise = null
      reject(new Error('turnstile_load_failed'))
    }

    script.addEventListener('load', onLoad, { once: true })
    script.addEventListener('error', onError, { once: true })

    if (!existing) {
      script.src = TURNSTILE_SRC
      script.async = true
      script.defer = true
      script.dataset.farenzoneTurnstile = 'true'
      document.head.appendChild(script)
    }
  })

  return turnstilePromise
}

function errorMessage(code, t) {
  if (code === 'rate_limited') return t.comments.wait
  if (code === 'captcha_failed') return t.comments.captcha
  if (code === 'comment_too_short') return t.comments.tooShort
  if (code === 'missing_name') return t.comments.nameRequired
  if (code === 'invalid_parent') return t.comments.replyUnavailable
  return t.comments.error
}

function CreatorLike({ label }) {
  return (
    <div className="comment-creator-like" role="img" aria-label={label} title={label}>
      <span className="comment-creator-avatar">
        <img
          src="/farenzone-avatar.png"
          alt=""
          width="32"
          height="32"
          loading="lazy"
          decoding="async"
        />
        <svg
          className="comment-creator-heart"
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
        </svg>
      </span>
      <span className="comment-creator-name">FarenZone</span>
    </div>
  )
}

export function Comments({ gameId }) {
  const { lang, t } = useLanguage()
  const { theme } = useTheme()
  const [comments, setComments] = useState([])
  const [total, setTotal] = useState(0)
  const [enabled, setEnabled] = useState(null)
  const [siteKey, setSiteKey] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [website, setWebsite] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [replyTo, setReplyTo] = useState(null)
  const turnstileRef = useRef(null)
  const widgetRef = useRef(null)
  const formRef = useRef(null)
  const bodyFieldRef = useRef(null)

  const dateFormat = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

  useEffect(() => {
    let cancelled = false

    async function loadInitial() {
      setLoading(true)
      setError('')
      try {
        const res = await fetch(
          `/api/comments?game=${encodeURIComponent(gameId)}&limit=${PAGE_SIZE}&offset=0`,
        )
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok) throw new Error(data.error || 'load_failed')
        setComments(data.comments || [])
        setTotal(Number(data.total || 0))
        setSiteKey(data.turnstileSiteKey || '')
        setEnabled(data.enabled !== false)
      } catch {
        if (!cancelled) setEnabled(false)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadInitial()
    return () => {
      cancelled = true
    }
  }, [gameId])

  useEffect(() => {
    if (!enabled || !siteKey) return undefined

    let cancelled = false
    loadTurnstile()
      .then(() => {
        if (cancelled || !turnstileRef.current || !window.turnstile) return
        if (widgetRef.current != null) {
          try {
            window.turnstile.remove(widgetRef.current)
          } catch {
            /* ignore */
          }
        }
        turnstileRef.current.innerHTML = ''
        widgetRef.current = window.turnstile.render(turnstileRef.current, {
          sitekey: siteKey,
          theme: theme === 'light' ? 'light' : 'dark',
          language: lang === 'en' ? 'en' : 'es',
          appearance: 'interaction-only',
          callback: (token) => setTurnstileToken(token),
          'expired-callback': () => setTurnstileToken(''),
          'error-callback': () => setTurnstileToken(''),
        })
      })
      .catch(() => {
        if (!cancelled) setSiteKey('')
      })

    return () => {
      cancelled = true
      if (widgetRef.current != null && window.turnstile) {
        try {
          window.turnstile.remove(widgetRef.current)
        } catch {
          /* ignore */
        }
      }
      widgetRef.current = null
    }
  }, [enabled, siteKey, theme, lang])

  async function loadMore() {
    setLoadingMore(true)
    setError('')
    try {
      const res = await fetch(
        `/api/comments?game=${encodeURIComponent(gameId)}&limit=${PAGE_SIZE}&offset=${comments.length}`,
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'load_failed')
      setComments((current) => [...current, ...(data.comments || [])])
      setTotal(Number(data.total || 0))
    } catch {
      setError(t.comments.loadError)
    } finally {
      setLoadingMore(false)
    }
  }

  function startReply(comment) {
    setReplyTo({ id: comment.id, name: comment.name })
    setNotice('')
    setError('')
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        bodyFieldRef.current?.focus()
      })
    }
  }

  function cancelReply() {
    setReplyTo(null)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setNotice('')
    setError('')

    const text = body.trim()
    const displayName = name.trim()
    const parent = replyTo?.id || null
    if (!displayName) {
      setError(t.comments.nameRequired)
      return
    }
    if (text.length < 3) {
      setError(t.comments.tooShort)
      return
    }
    if (siteKey && !turnstileToken) {
      setError(t.comments.captcha)
      return
    }

    setSending(true)
    try {
      const res = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game: gameId,
          name: displayName,
          body: text,
          website,
          token: turnstileToken,
          parent,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(errorMessage(data.error, t))
        return
      }

      const wasReply = !!parent
      setBody('')
      setWebsite('')
      setTurnstileToken('')
      setReplyTo(null)
      if (widgetRef.current != null && window.turnstile) {
        try {
          window.turnstile.reset(widgetRef.current)
        } catch {
          /* ignore */
        }
      }

      if (data.status === 'approved') {
        setNotice(wasReply ? t.comments.replyPublished : t.comments.published)
        const refresh = await fetch(
          `/api/comments?game=${encodeURIComponent(gameId)}&limit=${PAGE_SIZE}&offset=0`,
        )
        const refreshed = await refresh.json().catch(() => ({}))
        if (refresh.ok) {
          setComments(refreshed.comments || [])
          setTotal(Number(refreshed.total || 0))
        }
      } else {
        setNotice(wasReply ? t.comments.replyPending : t.comments.pending)
      }
    } catch {
      setError(t.comments.error)
    } finally {
      setSending(false)
    }
  }

  if (enabled !== true) return null

  return (
    <section className="comments" aria-labelledby="comments-title">
      <h2 className="details-title" id="comments-title">
        {t.comments.title} {total > 0 && <span className="comments-count">({total})</span>}
      </h2>

      {loading ? (
        <p className="comments-empty">{t.comments.loading}</p>
      ) : comments.length === 0 ? (
        <p className="comments-empty">{t.comments.empty}</p>
      ) : (
        <ul className="comments-list">
          {comments.map((comment) => (
            <li className="comment" key={comment.id}>
              <div className="comment-avatar" aria-hidden="true">
                {(comment.name || '?').charAt(0).toUpperCase()}
              </div>
              <div className="comment-content">
                <div className="comment-head">
                  <strong>{comment.name}</strong>
                  {comment.isAdmin && (
                    <span className="comment-badge-admin">{t.comments.adminBadge}</span>
                  )}
                  <time dateTime={new Date(comment.createdAt).toISOString()}>
                    {dateFormat.format(comment.createdAt)}
                  </time>
                </div>
                <p className="comment-body">{comment.body}</p>
                {comment.liked && <CreatorLike label={t.comments.likedByAdmin} />}
                <div className="comment-actions">
                  <button
                    type="button"
                    className="comment-reply-btn"
                    onClick={() => startReply(comment)}
                  >
                    {t.comments.reply}
                  </button>
                </div>

                {comment.replies?.length > 0 && (
                  <ul className="comment-replies">
                    {comment.replies.map((reply) => (
                      <li className="comment comment-reply" key={reply.id}>
                        <div className="comment-avatar" aria-hidden="true">
                          {(reply.name || '?').charAt(0).toUpperCase()}
                        </div>
                        <div className="comment-content">
                          <div className="comment-head">
                            <strong>{reply.name}</strong>
                            {reply.isAdmin && (
                              <span className="comment-badge-admin">
                                {t.comments.adminBadge}
                              </span>
                            )}
                            <time dateTime={new Date(reply.createdAt).toISOString()}>
                              {dateFormat.format(reply.createdAt)}
                            </time>
                          </div>
                          <p className="comment-body">{reply.body}</p>
                          {reply.liked && <CreatorLike label={t.comments.likedByAdmin} />}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {comments.length > 0 && comments.length < total && (
        <button
          type="button"
          className="comments-more"
          onClick={loadMore}
          disabled={loadingMore}
        >
          {loadingMore ? t.comments.loading : t.comments.loadMore}
        </button>
      )}

      <form className="comment-form" onSubmit={handleSubmit} ref={formRef}>
        <h3>{replyTo ? t.comments.leaveReply : t.comments.leaveOne}</h3>

        {replyTo && (
          <div className="comment-reply-target">
            <span>
              {t.comments.replyingTo} <strong>{replyTo.name}</strong>
            </span>
            <button type="button" onClick={cancelReply}>
              {t.comments.cancelReply}
            </button>
          </div>
        )}

        <div className="comment-form-row">
          <label>
            {t.comments.name}
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.comments.namePlaceholder}
              maxLength={40}
              autoComplete="nickname"
              required
            />
          </label>
        </div>

        <label>
          {t.comments.message}
          <textarea
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={replyTo ? t.comments.replyPlaceholder : t.comments.placeholder}
            maxLength={800}
            required
            ref={bodyFieldRef}
          />
        </label>

        <div className="comments-hp" aria-hidden="true">
          <label>
            Website
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </label>
        </div>

        {siteKey && <div className="comments-turnstile" ref={turnstileRef} />}

        {error && (
          <p className="comment-alert comment-alert-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="comment-alert comment-alert-ok" role="status">
            {notice}
          </p>
        )}

        <div className="comment-form-actions">
          <button type="submit" className="comment-submit" disabled={sending}>
            {sending
              ? t.comments.sending
              : replyTo
                ? t.comments.sendReply
                : t.comments.send}
          </button>
          <span className="comment-form-note">{t.comments.moderationNote}</span>
        </div>
      </form>
    </section>
  )
}
