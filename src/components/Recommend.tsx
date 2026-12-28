import { useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { useApi } from '../hooks/useApi'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { fetchStaticCatalog, STATIC_DATA_TTL_MS } from '../api/staticData'
import { isOfferActive, popularGames, recommendGames } from '../lib/recommend'
import type { Recommendation } from '../lib/recommend'
import type { CatalogGame, CatalogOffer } from '../types'

function inputStyle(): CSSProperties {
  return {
    backgroundColor: 'var(--input-bg)',
    borderColor: 'var(--border-mid)',
    color: 'var(--fg-primary)',
  }
}

function normalizeSearch(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}

function activeOffers(game: CatalogGame): CatalogOffer[] {
  return game.offers
    .filter(isOfferActive)
    .sort((a, b) => {
      const freeRank = Number(b.kind === 'free') - Number(a.kind === 'free')
      if (freeRank !== 0) return freeRank
      return (a.price ?? 0) - (b.price ?? 0)
    })
}

function offerLabel(offer: CatalogOffer): string {
  if (offer.kind === 'free') {
    return `FREE · ${(offer.storeName ?? offer.source ?? 'store').toUpperCase()}`
  }
  const price = `$${(offer.price ?? 0).toFixed(2)}`
  const savings = offer.savings && offer.savings > 0 ? `-${offer.savings}% ` : ''
  return `${savings}${price}${offer.storeName ? ` · ${offer.storeName.toUpperCase()}` : ''}`
}

function recommendationLink(game: CatalogGame, offer: CatalogOffer | undefined): string | null {
  if (offer?.url) return offer.url
  if (game.appid !== null) return `https://store.steampowered.com/app/${game.appid}/`
  return null
}

function GamePickButton({
  game,
  added,
  onToggle,
}: {
  game: CatalogGame
  added: boolean
  onToggle: (id: string) => void
}) {
  return (
    <button
      onClick={() => onToggle(game.id)}
      className="flex items-center gap-2 border px-2 py-1.5 text-left text-xs font-mono transition-colors cursor-pointer min-w-0"
      style={{
        borderColor: added ? 'var(--border-bright)' : 'var(--border-subtle)',
        backgroundColor: added ? 'var(--accent-bg-hover)' : 'var(--bg-card)',
        color: added ? 'var(--fg-primary)' : 'var(--fg-muted)',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--border-bright)' }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = added ? 'var(--border-bright)' : 'var(--border-subtle)'
      }}
      title={game.tags.slice(0, 5).join(', ') || game.name}
    >
      <span style={{ color: added ? 'var(--accent-green)' : 'var(--fg-faint)' }}>
        {added ? '✓' : '+'}
      </span>
      <span className="truncate flex-1">{game.name}</span>
      {game.steamRatingPercent !== null && game.steamRatingPercent > 0 && (
        <span className="shrink-0 text-[10px]" style={{ color: 'var(--fg-faint)' }}>
          {game.steamRatingPercent}%
        </span>
      )}
    </button>
  )
}

function RecCard({ rec, rank, onLike }: { rec: Recommendation; rank: number; onLike: (id: string) => void }) {
  const { game, matchPct, reasons } = rec
  const offers = activeOffers(game)
  const bestOffer = offers[0]
  const href = recommendationLink(game, bestOffer)
  const hasDeal = bestOffer?.kind === 'deal' && (bestOffer.savings ?? 0) > 0

  return (
    <article
      className="flex flex-col border p-3 transition-colors"
      style={{
        borderColor: bestOffer?.kind === 'free' ? 'var(--border-bright)' : 'var(--border-subtle)',
        backgroundColor: 'var(--bg-card)',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--border-bright)' }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = bestOffer?.kind === 'free' ? 'var(--border-bright)' : 'var(--border-subtle)'
      }}
    >
      <div className="flex gap-3">
        {game.thumb ? (
          <img
            src={game.thumb}
            alt={game.name}
            className="w-20 h-12 object-cover border shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
            loading="lazy"
          />
        ) : (
          <div
            className="w-20 h-12 border shrink-0 flex items-center justify-center text-[9px] font-mono"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--fg-faint)' }}
          >
            NO IMG
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2 text-sm font-mono">
            <span className="shrink-0 text-xs" style={{ color: 'var(--fg-faint)' }}>
              #{rank}
            </span>
            <span className="min-w-0 flex-1 leading-snug line-clamp-2" style={{ color: 'var(--fg-primary)' }}>
              {game.name}
            </span>
            <span
              className="shrink-0 px-1.5 py-0.5 text-[10px] font-mono"
              style={{ color: 'var(--accent-green)', backgroundColor: 'var(--accent-bg-hover)' }}
            >
              {matchPct}% MATCH
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-mono" style={{ color: 'var(--fg-faint)' }}>
            {game.steamRatingPercent !== null && game.steamRatingPercent > 0 && (
              <span>STEAM {game.steamRatingPercent}%</span>
            )}
            {game.metacritic !== null && game.metacritic > 0 && (
              <span style={{ color: 'var(--accent-yellow)' }}>MC {game.metacritic}</span>
            )}
            {game.releaseDate && <span>{game.releaseDate.slice(0, 4)}</span>}
            {game.genres.slice(0, 2).map((genre) => (
              <span key={genre} style={{ color: 'var(--fg-dim)' }}>{genre}</span>
            ))}
          </div>
        </div>
      </div>

      {reasons.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-mono">
          <span style={{ color: 'var(--fg-faint)' }}>BECAUSE:</span>
          {reasons.map((reason) => (
            <span
              key={reason}
              className="px-1.5 py-0.5"
              style={{ color: 'var(--fg-muted)', backgroundColor: 'var(--accent-bg)' }}
            >
              {reason.toUpperCase()}
            </span>
          ))}
        </div>
      )}

      <div className="mt-auto pt-3 flex flex-wrap items-center gap-2 text-xs font-mono">
        {bestOffer ? (
          <span style={{ color: bestOffer.kind === 'free' ? 'var(--accent-green)' : 'var(--accent-yellow)' }}>
            {offerLabel(bestOffer)}
          </span>
        ) : (
          <span style={{ color: 'var(--fg-faint)' }}>NO ACTIVE OFFER</span>
        )}
        {hasDeal && bestOffer?.normalPrice && bestOffer.normalPrice > (bestOffer.price ?? 0) && (
          <span style={{ color: 'var(--fg-faint)', textDecoration: 'line-through' }}>
            ${bestOffer.normalPrice.toFixed(2)}
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {href && (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2 py-1 border transition-colors"
              style={{ color: 'var(--fg-dim)', borderColor: 'var(--border-mid)' }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--fg-primary)'
                e.currentTarget.style.borderColor = 'var(--border-bright)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--fg-dim)'
                e.currentTarget.style.borderColor = 'var(--border-mid)'
              }}
            >
              {bestOffer?.kind === 'free' ? 'CLAIM ↗' : bestOffer?.kind === 'deal' ? 'GET DEAL ↗' : 'STEAM ↗'}
            </a>
          )}
          <button
            onClick={() => onLike(game.id)}
            className="px-2 py-1 border transition-colors cursor-pointer"
            style={{ color: 'var(--fg-dim)', borderColor: 'var(--border-mid)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--fg-primary)'
              e.currentTarget.style.borderColor = 'var(--border-bright)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'var(--fg-dim)'
              e.currentTarget.style.borderColor = 'var(--border-mid)'
            }}
            title="Add to your liked games to refine recommendations"
          >
            + LIKE
          </button>
        </span>
      </div>
    </article>
  )
}

export function Recommend() {
  const catalog = useApi(fetchStaticCatalog, [], 'static:catalog', STATIC_DATA_TTL_MS)
  const [likedIds, setLikedIds] = useLocalStorage<string[]>('loot-terminal-liked-games', [])
  const [search, setSearch] = useState('')
  const [offersOnly, setOffersOnly] = useState(false)
  const [limit, setLimit] = useState(24)

  const games = useMemo(() => catalog.data?.games ?? [], [catalog.data])
  const byId = useMemo(() => new Map(games.map((game) => [game.id, game])), [games])
  const likedSet = useMemo(() => new Set(likedIds), [likedIds])
  const likedGames = useMemo(
    () => likedIds.map((id) => byId.get(id)).filter((game): game is CatalogGame => Boolean(game)),
    [likedIds, byId],
  )

  const searchTokens = useMemo(() => normalizeSearch(search), [search])
  const searchResults = useMemo(() => {
    if (searchTokens.length === 0) return []
    const matched = games.filter((game) => {
      const haystack = `${game.name} ${game.tags.join(' ')} ${game.genres.join(' ')}`.toLowerCase()
      return searchTokens.every((token) => haystack.includes(token))
    })
    const nameMatches = matched.filter((game) => {
      const name = game.name.toLowerCase()
      return searchTokens.every((token) => name.includes(token))
    })
    const ordered = nameMatches.length > 0 ? nameMatches : matched
    return [...ordered]
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(searchTokens[0]) ? 0 : 1
        const bStarts = b.name.toLowerCase().startsWith(searchTokens[0]) ? 0 : 1
        return aStarts - bStarts || a.name.localeCompare(b.name)
      })
      .slice(0, 12)
  }, [games, searchTokens])

  const suggestions = useMemo(() => popularGames(games, 12), [games])

  const recommendations = useMemo(
    () => recommendGames(games, likedIds, { offersOnly }),
    [games, likedIds, offersOnly],
  )
  const visibleRecommendations = recommendations.slice(0, limit)

  const toggleLiked = (id: string) => {
    setLikedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }
  const removeLiked = (id: string) => {
    setLikedIds((prev) => prev.filter((item) => item !== id))
  }
  const clearLiked = () => {
    setLikedIds([])
    setLimit(24)
  }

  if (catalog.loading && !catalog.data) {
    return (
      <div className="p-4 font-mono text-sm" style={{ color: 'var(--fg-faint)' }}>
        <div className="mb-3 text-xs">$ ./recommend.sh --parse-catalog --match-profile</div>
        <div className="flex items-center gap-2 py-6" style={{ color: 'var(--fg-muted)' }}>
          <span className="inline-block w-2 h-4 animate-pulse" style={{ backgroundColor: 'var(--fg-muted)' }} />
          <span>PARSING GAME CATALOG</span>
        </div>
      </div>
    )
  }

  if (catalog.error && !catalog.data) {
    return (
      <div className="p-4 font-mono text-sm">
        <div className="mb-3 text-xs" style={{ color: 'var(--fg-faint)' }}>
          $ ./recommend.sh --parse-catalog --match-profile
        </div>
        <div style={{ color: 'var(--accent-red)' }}>! ERR: {catalog.error}</div>
      </div>
    )
  }

  return (
    <div className="p-4">
      <div className="mb-3 font-mono text-xs" style={{ color: 'var(--fg-faint)' }}>
        $ ./recommend.sh --parse-catalog {games.length > 0 ? `--games ${games.length}` : ''} --match-profile
      </div>

      <div
        className="p-3 border mb-3"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-bold shrink-0" style={{ color: 'var(--fg-primary)' }}>
            ▚ RECOMMENDATIONS
          </span>
          <span className="font-mono text-[10px] shrink-0" style={{ color: 'var(--fg-faint)' }}>
            {games.length} GAMES PARSED
          </span>
          {likedIds.length > 0 && (
            <button
              onClick={clearLiked}
              className="ml-auto text-xs font-mono border px-2 py-1 cursor-pointer transition-colors"
              style={{ color: 'var(--fg-dim)', borderColor: 'var(--border-mid)' }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--fg-primary)'
                e.currentTarget.style.borderColor = 'var(--border-bright)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--fg-dim)'
                e.currentTarget.style.borderColor = 'var(--border-mid)'
              }}
            >
              CLEAR PICKS
            </button>
          )}
        </div>

        <div className="mt-3 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          Pick games you&apos;ve played or liked — recommendations are matched from tags, genres, developers and ratings.
        </div>

        <label className="mt-2 flex items-center gap-2 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          <span className="shrink-0">SEARCH GAMES:</span>
          <input
            type="text"
            value={search}
            placeholder="e.g. Hades, Stardew Valley, DOOM..."
            onChange={(e) => setSearch(e.target.value)}
            className="px-2 py-1 w-full sm:max-w-md text-xs font-mono border focus:outline-none"
            style={inputStyle()}
            onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--border-bright)' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--border-mid)' }}
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="text-xs font-mono border px-2 py-1 cursor-pointer shrink-0"
              style={{ color: 'var(--fg-faint)', borderColor: 'var(--border-subtle)' }}
            >
              CLEAR
            </button>
          )}
        </label>

        {search.trim() ? (
          <div className="mt-3">
            <div className="text-[10px] font-mono mb-1.5" style={{ color: 'var(--fg-faint)' }}>
              MATCHING GAMES ({searchResults.length})
            </div>
            {searchResults.length === 0 ? (
              <div className="text-xs font-mono py-2" style={{ color: 'var(--fg-faint)' }}>
                No games match &quot;{search.trim()}&quot; in the scraped catalog.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                {searchResults.map((game) => (
                  <GamePickButton
                    key={game.id}
                    game={game}
                    added={likedSet.has(game.id)}
                    onToggle={toggleLiked}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3">
            <div className="text-[10px] font-mono mb-1.5" style={{ color: 'var(--fg-faint)' }}>
              POPULAR PICKS TO GET STARTED
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {suggestions.map((game) => (
                <GamePickButton
                  key={game.id}
                  game={game}
                  added={likedSet.has(game.id)}
                  onToggle={toggleLiked}
                />
              ))}
            </div>
          </div>
        )}

        {likedGames.length > 0 && (
          <div className="mt-3 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="text-[10px] font-mono mb-1.5" style={{ color: 'var(--fg-faint)' }}>
              YOUR PICKS ({likedGames.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {likedGames.map((game) => (
                <button
                  key={game.id}
                  onClick={() => removeLiked(game.id)}
                  className="flex items-center gap-1.5 px-2 py-1 text-xs font-mono border cursor-pointer"
                  style={{
                    color: 'var(--fg-primary)',
                    borderColor: 'var(--border-bright)',
                    backgroundColor: 'var(--accent-bg-hover)',
                  }}
                  title="Remove from your picks"
                >
                  {game.name}
                  <span style={{ color: 'var(--fg-faint)' }}>✕</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {likedIds.length === 0 ? (
        <div
          className="border p-6 text-center font-mono text-sm"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--fg-faint)' }}
        >
          <div className="mb-2" style={{ color: 'var(--fg-muted)' }}>
            NO PROFILE YET
          </div>
          <div>Select at least one game above to generate recommendations.</div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 mb-3 p-3 border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
            <span className="text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
              TOP MATCHES: {recommendations.length}
            </span>
            <button
              onClick={() => setOffersOnly((value) => !value)}
              className="text-xs font-mono border px-2 py-1 cursor-pointer transition-colors"
              style={{
                color: offersOnly ? 'var(--fg-primary)' : 'var(--fg-dim)',
                borderColor: offersOnly ? 'var(--border-bright)' : 'var(--border-mid)',
                backgroundColor: offersOnly ? 'var(--accent-bg-hover)' : 'transparent',
              }}
            >
              FREE / DEALS ONLY: {offersOnly ? 'ON' : 'OFF'}
            </button>
            <span className="ml-auto text-[10px] font-mono" style={{ color: 'var(--fg-faint)' }}>
              CLICK + LIKE ON A RESULT TO REFINE
            </span>
          </div>

          {visibleRecommendations.length === 0 ? (
            <div className="font-mono text-sm py-4" style={{ color: 'var(--fg-faint)' }}>
              No recommendations match — add more games or turn off the offer filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {visibleRecommendations.map((rec, index) => (
                <RecCard key={rec.game.id} rec={rec} rank={index + 1} onLike={toggleLiked} />
              ))}
            </div>
          )}

          {recommendations.length > visibleRecommendations.length && (
            <div className="flex justify-center mt-3">
              <button
                onClick={() => setLimit((value) => value + 24)}
                className="text-xs font-mono border px-3 py-1 cursor-pointer transition-colors"
                style={{ color: 'var(--fg-dim)', borderColor: 'var(--border-mid)' }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = 'var(--fg-primary)'
                  e.currentTarget.style.borderColor = 'var(--border-bright)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = 'var(--fg-dim)'
                  e.currentTarget.style.borderColor = 'var(--border-mid)'
                }}
              >
                SHOW MORE ({recommendations.length - visibleRecommendations.length} LEFT)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
