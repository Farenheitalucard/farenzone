import { games as seedGames } from './games'

let current = []
let loaded = false
const listeners = new Set()

export function getGames() {
  return current
}

export function getLoaded() {
  return loaded
}

export function setGames(next) {
  current = next
  loaded = true
  listeners.forEach((l) => l())
}

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getGame(id) {
  return current.find((g) => g.id === id)
}

export function getGamesByConsole(consoleId) {
  return current.filter((g) => g.console === consoleId)
}

export function sortByTitle(list) {
  return [...list].sort((a, b) =>
    (a.title || '').localeCompare(b.title || '', undefined, {
      sensitivity: 'base',
      numeric: true,
    }),
  )
}

export function searchGames(list, query) {
  const q = query.trim().toLowerCase()
  if (!q) return []
  return list.filter((g) =>
    [g.title, g.genre, g.developer, g.publisher, String(g.year)]
      .join(' ')
      .toLowerCase()
      .includes(q),
  )
}

function mergeSeedGames(apiGames) {
  const byId = new Set(apiGames.map((g) => g && g.id))
  const missing = seedGames.filter((g) => g && g.id && !byId.has(g.id))
  return missing.length ? [...apiGames, ...missing] : apiGames
}

export async function loadGamesFromApi() {
  try {
    const res = await fetch('/api/games')
    if (!res.ok) {
      current = seedGames
      loaded = true
      listeners.forEach((l) => l())
      return
    }
    const data = await res.json()
    if (Array.isArray(data.games) && data.games.length) {
      setGames(mergeSeedGames(data.games))
    } else {
      current = seedGames
      loaded = true
      listeners.forEach((l) => l())
    }
  } catch {
    current = seedGames
    loaded = true
    listeners.forEach((l) => l())
  }
}

export function resetGames() {
  setGames(seedGames)
}
