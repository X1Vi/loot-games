import type { CatalogGame } from '../types'

export interface Recommendation {
  game: CatalogGame
  score: number
  similarity: number
  matchPct: number
  reasons: string[]
}

export interface RecommendOptions {
  limit?: number
  offersOnly?: boolean
  excludeIds?: readonly string[]
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'you', 'into', 'game', 'games',
  'edition', 'deluxe', 'complete', 'definitive', 'ultimate', 'remastered', 'steam', 'pc',
  'windows', 'version', 'series', 'collection', 'bundle', 'pack', 'free', 'play', 'story',
])

const KIND_WEIGHTS: Record<string, number> = {
  tag: 4,
  genre: 3.5,
  cat: 0.8,
  dev: 1.8,
  pub: 1.2,
  title: 2,
  desc: 0.45,
}

const REASON_PREFIXES = ['tag:', 'genre:', 'dev:', 'pub:', 'title:']

function cleanTerm(value: string): string {
  return value
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenize(value: string): string[] {
  return cleanTerm(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .map((word) => word.trim())
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word) && !/^\d+$/.test(word))
}

function addTerm(vec: Map<string, number>, term: string, weight: number): void {
  if (!term) return
  vec.set(term, (vec.get(term) ?? 0) + weight)
}

function buildRawFeatures(game: CatalogGame): Map<string, number> {
  const vec = new Map<string, number>()

  for (const tag of game.tags ?? []) {
    const term = cleanTerm(tag)
    if (term) addTerm(vec, `tag:${term}`, KIND_WEIGHTS.tag)
  }
  for (const genre of game.genres ?? []) {
    const term = cleanTerm(genre)
    if (term) addTerm(vec, `genre:${term}`, KIND_WEIGHTS.genre)
  }
  for (const category of game.categories ?? []) {
    const term = cleanTerm(category)
    if (term) addTerm(vec, `cat:${term}`, KIND_WEIGHTS.cat)
  }
  for (const developer of game.developers ?? []) {
    const term = cleanTerm(developer)
    if (term) addTerm(vec, `dev:${term}`, KIND_WEIGHTS.dev)
  }
  for (const publisher of game.publishers ?? []) {
    const term = cleanTerm(publisher)
    if (term) addTerm(vec, `pub:${term}`, KIND_WEIGHTS.pub)
  }
  for (const token of tokenize(game.name)) {
    addTerm(vec, `title:${token}`, KIND_WEIGHTS.title)
  }
  if (game.description) {
    const counts = new Map<string, number>()
    for (const token of tokenize(game.description)) {
      if (counts.size >= 80) break
      counts.set(token, (counts.get(token) ?? 0) + 1)
    }
    for (const [token, count] of counts) {
      addTerm(vec, `desc:${token}`, KIND_WEIGHTS.desc * Math.min(3, count))
    }
  }
  return vec
}

interface Vector {
  weights: Map<string, number>
  norm: number
}

function buildVectors(games: readonly CatalogGame[]): Map<string, Vector> {
  const raw = new Map<string, Map<string, number>>()
  const df = new Map<string, number>()

  for (const game of games) {
    const features = buildRawFeatures(game)
    raw.set(game.id, features)
    for (const term of features.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1)
    }
  }

  const n = Math.max(1, games.length)
  const vectors = new Map<string, Vector>()
  for (const [id, features] of raw) {
    const weights = new Map<string, number>()
    let sumSq = 0
    for (const [term, value] of features) {
      const idf = Math.log((n + 1) / ((df.get(term) ?? 0) + 1)) + 1
      const weighted = value * idf
      weights.set(term, weighted)
      sumSq += weighted * weighted
    }
    vectors.set(id, { weights, norm: Math.sqrt(sumSq) })
  }
  return vectors
}

function dot(a: Map<string, number>, b: Map<string, number>): number {
  let total = 0
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  for (const [term, value] of small) {
    const other = large.get(term)
    if (other !== undefined) total += value * other
  }
  return total
}

export function isOfferActive(offer: CatalogGame['offers'][number]): boolean {
  if (offer.kind === 'free') {
    if (!offer.endDate) return true
    const end = new Date(offer.endDate).getTime()
    return Number.isFinite(end) && end > Date.now()
  }
  return true
}

export function hasActiveOffer(game: CatalogGame): boolean {
  return game.offers.some(isOfferActive)
}

function qualityScore(game: CatalogGame): number {
  const steam = game.steamRatingPercent
  const meta = game.metacritic
  const steamScore = steam !== null && steam > 0 ? Math.min(1, steam / 100) : null
  const metaScore = meta !== null && meta > 0 ? Math.min(1, meta / 100) : null
  if (steamScore !== null && metaScore !== null) return steamScore * 0.65 + metaScore * 0.35
  if (steamScore !== null) return steamScore
  if (metaScore !== null) return metaScore
  return 0.5
}

function formatReason(term: string): string {
  const index = term.indexOf(':')
  const value = index === -1 ? term : term.slice(index + 1)
  if (value.includes(' ')) return value
  return value
}

function formatReasonLabel(term: string): string {
  return formatReason(term)
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
}

export function recommendGames(
  games: readonly CatalogGame[],
  likedIds: readonly string[],
  options: RecommendOptions = {},
): Recommendation[] {
  const likedSet = new Set(likedIds)
  if (likedIds.length === 0 || games.length === 0) return []

  const exclude = new Set(options.excludeIds ?? [])
  const vectors = buildVectors(games)
  const byId = new Map(games.map((game) => [game.id, game]))

  const profile = new Map<string, number>()
  let likedFound = 0
  for (const id of likedIds) {
    const game = byId.get(id)
    if (!game) continue
    const vector = vectors.get(id)
    if (!vector) continue
    likedFound++
    for (const [term, value] of vector.weights) {
      profile.set(term, (profile.get(term) ?? 0) + value)
    }
  }
  if (likedFound === 0) return []

  let profileNormSq = 0
  for (const value of profile.values()) profileNormSq += value * value
  const profileNorm = Math.sqrt(profileNormSq)
  if (profileNorm === 0) return []

  const recommendations: Recommendation[] = []

  for (const game of games) {
    if (likedSet.has(game.id) || exclude.has(game.id)) continue
    if (options.offersOnly && !hasActiveOffer(game)) continue

    const vector = vectors.get(game.id)
    if (!vector || vector.norm === 0) continue

    const similarity = Math.max(0, Math.min(1, dot(profile, vector.weights) / (profileNorm * vector.norm)))
    if (similarity <= 0.001) continue

    const quality = qualityScore(game)
    const offerBoost = hasActiveOffer(game) ? 0.06 : 0
    const score = similarity * 0.82 + quality * 0.12 + offerBoost
    const matchPct = Math.max(1, Math.min(99, Math.round(score * 100)))

    const reasonTerms: Array<[string, number]> = []
    for (const [term, candidateWeight] of vector.weights) {
      if (!REASON_PREFIXES.some((prefix) => term.startsWith(prefix))) continue
      const profileWeight = profile.get(term)
      if (!profileWeight) continue
      reasonTerms.push([term, profileWeight * candidateWeight])
    }
    reasonTerms.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const reasons: string[] = []
    const seenReasons = new Set<string>()
    for (const [term] of reasonTerms) {
      const label = formatReasonLabel(term)
      const key = label.toLowerCase()
      if (seenReasons.has(key)) continue
      seenReasons.add(key)
      reasons.push(label)
      if (reasons.length >= 4) break
    }

    recommendations.push({ game, score, similarity, matchPct, reasons })
  }

  recommendations.sort(
    (a, b) =>
      b.score - a.score ||
      (b.game.steamRatingCount ?? 0) - (a.game.steamRatingCount ?? 0) ||
      a.game.name.localeCompare(b.game.name),
  )

  return options.limit !== undefined ? recommendations.slice(0, options.limit) : recommendations
}

export function popularGames(games: readonly CatalogGame[], limit = 8): CatalogGame[] {
  return [...games]
    .filter((game) => game.name.length > 0)
    .sort((a, b) => {
      const countScore = (game: CatalogGame) =>
        Math.min(1, Math.log10((game.steamRatingCount ?? 0) + 1) / 5)
      const score = (game: CatalogGame) =>
        qualityScore(game) * 0.45 +
        countScore(game) * 0.25 +
        (hasActiveOffer(game) ? 0.1 : 0) +
        (game.tags.length > 0 ? 0.2 : 0) +
        (game.genres.length > 0 ? 0.05 : 0)
      return score(b) - score(a) || a.name.localeCompare(b.name)
    })
    .slice(0, limit)
}
