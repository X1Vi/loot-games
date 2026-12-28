import { useState, useMemo, Fragment } from 'react'
import { useApi } from '../hooks/useApi'
import { fetchStaticDeals, STATIC_DATA_TTL_MS } from '../api/staticData'
import { cheapsharkDealUrl } from '../api/cheapshark'
import type { CheapSharkDeal } from '../types'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { useStoreHealth } from '../hooks/useStoreHealth'
import { buildGameLink, buildGameSearchLink } from '../lib/deeplink'
import { STORE_DISCLOSURE, storeDealUrl } from '../lib/store'
import { AdSlot } from './AdSlot'
import { ShareButton } from './ShareButton'

function DealCard({
  deal,
  storeName,
  storeHealthy,
}: {
  deal: CheapSharkDeal
  storeName: string
  storeHealthy: boolean
}) {
  const savings = Math.round(Number(deal.savings))
  const salePrice = Number(deal.salePrice)
  const normalPrice = Number(deal.normalPrice)
  const href =
    storeDealUrl({ dealID: deal.dealID, storeID: deal.storeID }, 'deal-card', storeHealthy) ??
    cheapsharkDealUrl(deal.dealID)
  const shareUrl =
    deal.gameID && deal.gameID !== '0'
      ? buildGameLink(deal.gameID)
      : buildGameSearchLink(deal.title)

  return (
    <div
      className="border transition-colors"
      style={{
        borderColor: 'var(--border-subtle)',
        backgroundColor: 'var(--bg-card)',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = 'var(--border-bright)'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = 'var(--border-subtle)'
      }}
    >
      <a href={href} target="_blank" rel="noopener noreferrer" className="block p-3 group">
        <div className="flex gap-3">
          {deal.thumb && (
            <img
              src={deal.thumb}
              alt={deal.title}
              className="w-16 h-9 object-cover border flex-shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
              loading="lazy"
            />
          )}
          <div className="min-w-0 flex-1">
            <div
              className="text-sm font-mono truncate group-hover:underline"
              style={{ color: 'var(--fg-primary)' }}
            >
              {deal.title}
            </div>
            <div className="flex flex-wrap gap-2 mt-1 text-xs font-mono">
              <span
                className="px-1.5 py-0.5"
                style={{
                  color: 'var(--fg-muted)',
                  backgroundColor: 'var(--accent-bg)',
                }}
              >
                {storeName}
              </span>
              {deal.steamRatingPercent && Number(deal.steamRatingPercent) > 0 && (
                <span style={{ color: 'var(--fg-faint)' }}>
                  {deal.steamRatingPercent}% ✓
                </span>
              )}
              {deal.metacriticScore && Number(deal.metacriticScore) > 0 && (
                <span style={{ color: 'var(--accent-yellow)' }}>
                  MC {deal.metacriticScore}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs font-mono">
              <span style={{ color: 'var(--fg-primary)' }}>
                ${salePrice.toFixed(2)}
              </span>
              <span style={{ color: 'var(--fg-faint)', textDecoration: 'line-through' }}>
                ${normalPrice.toFixed(2)}
              </span>
              {savings > 0 && (
                <span style={{ color: 'var(--accent-green)' }}>
                  -{savings}%
                </span>
              )}
            </div>
          </div>
        </div>
      </a>
      <div className="px-3 pb-2 flex justify-end">
        <ShareButton
          payload={{
            title: `${deal.title} — Loot Terminal`,
            text: `${deal.title} — $${salePrice.toFixed(2)} (${savings}% off) at ${storeName}`,
            url: shareUrl,
            tags: ['gaming', 'deals', 'freegames'],
            source: 'loot-games',
          }}
        />
      </div>
    </div>
  )
}

function Spinner() {
  return (
    <div
      className="flex items-center gap-2 font-mono text-sm py-8"
      style={{ color: 'var(--fg-muted)' }}
    >
      <span
        className="inline-block w-2 h-4 animate-pulse"
        style={{ backgroundColor: 'var(--fg-muted)' }}
      />
      <span>FETCHING DEALS</span>
    </div>
  )
}

function inputClasses() {
  return {
    backgroundColor: 'var(--input-bg)',
    borderColor: 'var(--border-mid)',
    color: 'var(--fg-primary)',
  } as React.CSSProperties
}

export function Deals() {
  const storeHealthy = useStoreHealth()
  const [sortBy, setSortBy] = useState('Deal Rating')
  const [maxPrice, setMaxPrice] = useState('15')
  const [minRating, setMinRating] = useState('0')
  const [selectedStore, setSelectedStore] = useState('')
  const [searchTitle, setSearchTitle] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [page, setPage] = useLocalStorage<number>('loot-terminal-deals-page', 0)

  const snapshot = useApi(fetchStaticDeals, [], 'static:deals', STATIC_DATA_TTL_MS)
  const storesData = snapshot.data?.stores
  const allDeals = useMemo(() => snapshot.data?.deals ?? [], [snapshot.data])

  const storeList = useMemo(() => {
    if (!storesData) return []
    return [...storesData]
      .filter((s) => s.isActive)
      .sort((a, b) => a.storeName.localeCompare(b.storeName))
  }, [storesData])

  const storeMap = useMemo(() => {
    if (!storesData) return {} as Record<string, string>
    const map: Record<string, string> = {}
    for (const s of storesData) {
      map[s.storeID] = s.storeName
    }
    return map
  }, [storesData])

  const filteredDeals = useMemo(() => {
    const query = searchTitle.trim().toLowerCase()
    const maxPriceNum = maxPrice === '' ? null : Number(maxPrice)
    const minRatingNum = minRating === '' ? null : Number(minRating)
    const list = allDeals.filter((deal) => {
      if (selectedStore && deal.storeID !== selectedStore) return false
      if (query && !deal.title.toLowerCase().includes(query)) return false
      const price = Number(deal.salePrice)
      if (maxPriceNum !== null && Number.isFinite(maxPriceNum) && price > maxPriceNum) return false
      const rating = Number(deal.steamRatingPercent)
      if (minRatingNum !== null && Number.isFinite(minRatingNum) && rating < minRatingNum) return false
      return true
    })

    const sorters: Record<string, (a: CheapSharkDeal, b: CheapSharkDeal) => number> = {
      'Deal Rating': (a, b) => Number(b.dealRating) - Number(a.dealRating) || a.title.localeCompare(b.title),
      Title: (a, b) => a.title.localeCompare(b.title),
      Savings: (a, b) => Number(b.savings) - Number(a.savings),
      Price: (a, b) => Number(a.salePrice) - Number(b.salePrice),
      Metacritic: (a, b) => Number(b.metacriticScore) - Number(a.metacriticScore),
      Reviews: (a, b) => Number(b.steamRatingCount) - Number(a.steamRatingCount),
      Release: (a, b) => Number(b.releaseDate) - Number(a.releaseDate),
      Store: (a, b) =>
        (storeMap[a.storeID] ?? '').localeCompare(storeMap[b.storeID] ?? ''),
      recent: (a, b) => Number(b.lastChange) - Number(a.lastChange),
    }
    const sorter = sorters[sortBy] ?? sorters['Deal Rating']
    return [...list].sort(sorter)
  }, [allDeals, selectedStore, searchTitle, maxPrice, minRating, sortBy, storeMap])

  const pageSize = 30
  const totalPages = Math.max(1, Math.ceil(filteredDeals.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const pageDeals = filteredDeals.slice(safePage * pageSize, (safePage + 1) * pageSize)

  return (
    <div className="p-4">
      <div className="mb-4 font-mono text-xs" style={{ color: 'var(--fg-faint)' }}>
        $ ./fetch_deals.sh --on-sale
      </div>

      <div
        className="flex flex-wrap gap-3 mb-4 p-3 border"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-card)',
        }}
      >
        <label className="flex items-center gap-1 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          SORT:
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value)
              setPage(0)
            }}
            className="px-2 py-1 text-xs font-mono border focus:outline-none cursor-pointer"
            style={{
              ...inputClasses(),
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-bright)'
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-mid)'
            }}
          >
            <option value="Deal Rating">Rating</option>
            <option value="Title">Title</option>
            <option value="Savings">Savings</option>
            <option value="Price">Price</option>
            <option value="Metacritic">Metacritic</option>
            <option value="Reviews">Reviews</option>
            <option value="Release">Release</option>
            <option value="Store">Store</option>
            <option value="recent">Recent</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          MAX $:
          <input
            type="number"
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(e.target.value)
              setPage(0)
            }}
            className="px-2 py-1 w-20 text-xs font-mono border focus:outline-none"
            style={inputClasses()}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-bright)'
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-mid)'
            }}
          />
        </label>
        <label className="flex items-center gap-1 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          RATING %:
          <input
            type="number"
            value={minRating}
            onChange={(e) => {
              setMinRating(e.target.value)
              setPage(0)
            }}
            className="px-2 py-1 w-16 text-xs font-mono border focus:outline-none"
            style={inputClasses()}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-bright)'
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-mid)'
            }}
          />
        </label>
        <label className="flex items-center gap-1 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          STORE:
          <select
            value={selectedStore}
            onChange={(e) => {
              setSelectedStore(e.target.value)
              setPage(0)
            }}
            className="px-2 py-1 text-xs font-mono border focus:outline-none cursor-pointer max-w-[140px]"
            style={inputClasses()}
            onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--border-bright)' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--border-mid)' }}
          >
            <option value="">All Stores</option>
            {storeList.map((s) => (
              <option key={s.storeID} value={s.storeID}>{s.storeName}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
          SEARCH:
          <input
            type="text"
            value={searchInput}
            placeholder="game name..."
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setSearchTitle(searchInput)
                setPage(0)
              }
            }}
            className="px-2 py-1 w-28 text-xs font-mono border focus:outline-none"
            style={inputClasses()}
            onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--border-bright)' }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-mid)'
              if (searchInput !== searchTitle) {
                setSearchTitle(searchInput)
                setPage(0)
              }
            }}
          />
        </label>
        <button
          onClick={() => {
            setSortBy('Deal Rating')
            setMaxPrice('15')
            setMinRating('0')
            setSelectedStore('')
            setPage(0)
          }}
          className="text-xs font-mono border px-2 py-1 transition-colors cursor-pointer"
          style={{
            color: 'var(--fg-dim)',
            borderColor: 'var(--border-mid)',
            backgroundColor: 'transparent',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = 'var(--fg-primary)'
            e.currentTarget.style.borderColor = 'var(--border-bright)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = 'var(--fg-dim)'
            e.currentTarget.style.borderColor = 'var(--border-mid)'
          }}
        >
          RESET
        </button>
      </div>

      {snapshot.loading ? (
        <Spinner />
      ) : snapshot.error ? (
        <div className="font-mono text-sm py-4" style={{ color: 'var(--accent-red)' }}>
          ! ERR: {snapshot.error}
        </div>
      ) : pageDeals.length === 0 ? (
        <div className="font-mono text-sm py-4" style={{ color: 'var(--fg-faint)' }}>
          No deals found matching filters
        </div>
      ) : (
        <>
          <div className="font-mono text-xs mb-2" style={{ color: 'var(--fg-faint)' }}>
            {filteredDeals.length} deals found · showing {pageDeals.length} (page {safePage})
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
            {pageDeals.map((deal, i) => (
              <Fragment key={deal.dealID}>
                <DealCard
                  deal={deal}
                  storeName={storeMap[deal.storeID] || `Store ${deal.storeID}`}
                  storeHealthy={storeHealthy}
                />
                {i === 7 && (
                  <div className="lg:col-span-2 flex justify-center">
                    <AdSlot format="responsive-banner" />
                  </div>
                )}
              </Fragment>
            ))}
          </div>
          <div className="mt-3 text-[10px] font-mono" style={{ color: 'var(--fg-faint)' }}>
            Deals open through the X1VI Store when available. {STORE_DISCLOSURE}
          </div>
          <div className="flex items-center justify-center gap-3 mt-4 font-mono text-xs">
            <button
              onClick={() => setPage(Math.max(0, safePage - 1))}
              disabled={safePage === 0}
              className="px-3 py-1 border transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              style={{
                color: 'var(--fg-dim)',
                borderColor: 'var(--border-mid)',
                backgroundColor: 'transparent',
              }}
              onMouseEnter={(e) => {
                if (safePage > 0) {
                  e.currentTarget.style.color = 'var(--fg-primary)'
                  e.currentTarget.style.borderColor = 'var(--border-bright)'
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--fg-dim)'
                e.currentTarget.style.borderColor = 'var(--border-mid)'
              }}
            >
              &lt; PREV
            </button>
            <span style={{ color: 'var(--fg-faint)' }}>PAGE {safePage} / {totalPages - 1}</span>
            <button
              onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
              disabled={safePage >= totalPages - 1}
              className="px-3 py-1 border transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              style={{
                color: 'var(--fg-dim)',
                borderColor: 'var(--border-mid)',
                backgroundColor: 'transparent',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--fg-primary)'
                e.currentTarget.style.borderColor = 'var(--border-bright)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--fg-dim)'
                e.currentTarget.style.borderColor = 'var(--border-mid)'
              }}
            >
              NEXT &gt;
            </button>
          </div>
        </>
      )}
    </div>
  )
}
