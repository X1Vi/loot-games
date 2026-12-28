#!/usr/bin/env node
/**
 * Scrapes every upstream API into static JSON files under public/data/.
 * Uses a small worker_threads pool so network-bound sources run in parallel.
 *
 * Outputs:
 *   public/data/free-games.json  — GamerPower + Epic + RSS feeds
 *   public/data/deals.json       — CheapShark stores + deals
 *   public/data/compare.json     — CheapShark game details + search index
 *   public/data/catalog.json     — normalized game catalog for recommendations
 */
import { Worker } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = path.resolve(__dirname, '../public/data')
const EPIC_API =
  'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US'
const CHEAPSHARK = 'https://www.cheapshark.com/api/1.0'

const THREADS = Number(process.env.SCRAPE_THREADS) || Math.min(8, Math.max(4, availableParallelism()))
const DEAL_PAGES = clampInt(process.env.DEAL_PAGES, 5, 1, 20)
const COMPARE_LIMIT = clampInt(process.env.COMPARE_LIMIT, 120, 0, 5000)
const ENRICH_LIMIT = clampInt(process.env.ENRICH_LIMIT, 200, 0, 5000)
const SORTS = ['Deal Rating', 'Savings', 'Price', 'Metacritic', 'Reviews', 'Release', 'Recent']
const GROUP_LIMITS = {
  cheapshark: { concurrency: 3, minIntervalMs: 300 },
  steam: { concurrency: 2, minIntervalMs: 450 },
}

function clampInt(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

class WorkerPool {
  constructor(size) {
    this.workers = Array.from(
      { length: size },
      () => new Worker(new URL('./scrape-worker.mjs', import.meta.url)),
    )
    this.idle = [...this.workers]
    this.queue = []
    this.pending = new Map()
    this.nextId = 0
    this.activeByGroup = new Map()
    this.lastStartByGroup = new Map()
    this.drainTimer = null

    for (const worker of this.workers) {
      worker.on('message', (message) => {
        const entry = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (entry) {
          const active = (this.activeByGroup.get(entry.group) ?? 1) - 1
          this.activeByGroup.set(entry.group, Math.max(0, active))
        }
        this.idle.push(worker)
        this.drain()
        if (message.ok) entry?.resolve(message.data)
        else entry?.reject(new Error(message.error || 'worker failed'))
      })
      worker.on('error', (err) => {
        console.error('worker error:', err.message)
      })
    }
  }

  run(task) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject })
      this.drain()
    })
  }

  scheduleDrain(delay) {
    if (this.drainTimer !== null) return
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null
      this.drain()
    }, Math.max(10, delay))
  }

  drain() {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const now = Date.now()
      let chosenIndex = -1
      let nextWait = Infinity

      for (let i = 0; i < this.queue.length; i++) {
        const group = this.queue[i].task.group || 'default'
        const limit = GROUP_LIMITS[group] ?? { concurrency: this.workers.length, minIntervalMs: 0 }
        const active = this.activeByGroup.get(group) ?? 0
        if (active >= limit.concurrency) continue
        const elapsed = now - (this.lastStartByGroup.get(group) ?? 0)
        if (elapsed < limit.minIntervalMs) {
          nextWait = Math.min(nextWait, limit.minIntervalMs - elapsed)
          continue
        }
        chosenIndex = i
        break
      }

      if (chosenIndex === -1) {
        if (nextWait !== Infinity) this.scheduleDrain(nextWait)
        return
      }

      const worker = this.idle.pop()
      const { task, resolve, reject } = this.queue.splice(chosenIndex, 1)[0]
      const group = task.group || 'default'
      const id = ++this.nextId
      this.pending.set(id, { resolve, reject, group })
      this.activeByGroup.set(group, (this.activeByGroup.get(group) ?? 0) + 1)
      this.lastStartByGroup.set(group, Date.now())
      worker.postMessage({ ...task, id })
    }
  }

  async close() {
    if (this.drainTimer !== null) clearTimeout(this.drainTimer)
    await Promise.all(this.workers.map((worker) => worker.terminate()))
  }
}

async function runTasks(tasks, pool, label) {
  const results = new Map()
  const errors = []
  await Promise.all(
    tasks.map(async (task) => {
      try {
        results.set(task.key, await pool.run(task))
      } catch (err) {
        errors.push(`${task.key}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }),
  )
  if (errors.length > 0) {
    const counts = new Map()
    for (const error of errors) {
      const reason = error.split(': ').pop() ?? error
      counts.set(reason, (counts.get(reason) ?? 0) + 1)
    }
    const summary = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, count]) => `${reason} ×${count}`)
      .join('; ')
    console.warn(`  ! ${label}: ${errors.length} failed (${summary})`)
  }
  return results
}

async function readExisting(filename) {
  try {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(path.join(OUT_DIR, filename), 'utf8')
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function stripHtml(value = '') {
  return String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

const BRACKET_RE = /[[（【]([^\]）】]+)[\]）】]/g
const BOILERPLATE_RE =
  /\b(?:free\s*(?:to\s*keep|game|giveaway|now)|giveaway|get\s*it\s*free|claim\s*yours|limited\s*time|epic\s*games?\s*(?:store|giveaway)|prime\s*gaming|available\s*now)\b/gi
const PLATFORM_TAG_RE = /\((?:pc|mac|linux|steam|epic|gog|android|ios|web|nintendo|playstation|xbox)[^)]*\)/gi

function cleanTitle(title) {
  const cleaned = String(title ?? '')
    .replace(BRACKET_RE, ' ')
    .replace(PLATFORM_TAG_RE, ' ')
    .replace(BOILERPLATE_RE, ' ')
    .replace(/\s*[-–—|]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—.:;\s]+|[-–—.:;\s]+$/g, '')
    .trim()
  return cleaned || stripHtml(title)
}

function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function slugify(value) {
  return normalizeName(value).replace(/ /g, '-').slice(0, 80) || 'game'
}

function numOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function toIsoDate(value) {
  if (!value) return null
  const text = String(value).trim()
  if (!text || /^n\/?a$/i.test(text)) return null
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function transformEpic(json) {
  const elements = json?.data?.Catalog?.searchStore?.elements
  if (!Array.isArray(elements)) return []
  return elements
    .filter((game) => Array.isArray(game.promotions?.promotionalOffers) && game.promotions.promotionalOffers.length > 0)
    .map((game) => {
      const promo = game.promotions?.promotionalOffers?.[0]?.promotionalOffers?.[0]
      return {
        title: game.title,
        id: game.id,
        namespace: game.namespace,
        description: game.description,
        effectiveDate: game.effectiveDate,
        offerType: game.offerType,
        expiryDate: promo?.endDate ?? game.expiryDate ?? null,
        status: game.status,
        isCodeRedemptionOnly: game.isCodeRedemptionOnly,
        keyImages: game.keyImages ?? [],
        seller: game.seller ?? { id: '', name: '' },
        productSlug: game.productSlug ?? '',
        urlSlug: game.urlSlug ?? '',
        url: game.url ?? null,
        customAttributes: game.customAttributes ?? [],
        categories: game.categories ?? [],
        tags: game.tags ?? [],
        items: game.items ?? [],
      }
    })
}

function transformRssItems(items, mapper) {
  if (!Array.isArray(items)) return []
  return items.map((item) => mapper(item)).filter(Boolean)
}

function buildFreeItems(gamerpower, epic, steamdb, itad) {
  const items = []

  for (const game of gamerpower) {
    items.push({
      title: game.title,
      url: game.open_giveaway_url || game.open_giveaway || '',
      image: game.thumbnail || game.image || null,
      description: game.description || null,
      endDate: toIsoDate(game.end_date),
      source: 'gamerpower',
      worth: game.worth && !/^n\/?a$/i.test(game.worth) ? game.worth : null,
    })
  }

  for (const game of epic) {
    const image =
      game.keyImages?.find((img) => img.type === 'Thumbnail' || img.type === 'DieselStoreFrontWide')?.url ?? null
    items.push({
      title: game.title,
      url: `https://store.epicgames.com/en-US/p/${game.productSlug ?? game.urlSlug}`,
      image,
      description: game.description || null,
      endDate: game.expiryDate ?? null,
      source: 'epic',
      worth: null,
    })
  }

  for (const game of steamdb) {
    items.push({
      title: game.title,
      url: game.link,
      image: null,
      description: null,
      endDate: null,
      source: 'steamdb',
      worth: null,
    })
  }

  for (const game of itad) {
    items.push({
      title: game.title,
      url: game.link,
      image: null,
      description: null,
      endDate: null,
      source: 'itad',
      worth: null,
    })
  }

  return items.map((item) => ({ ...item, cleanTitle: cleanTitle(item.title) }))
}

function isActiveFreeOffer(offer) {
  if (offer.kind !== 'free') return false
  return !offer.endDate || new Date(offer.endDate).getTime() > Date.now()
}

async function main() {
  const startedAt = Date.now()
  const scrapedAt = new Date().toISOString()
  await mkdir(OUT_DIR, { recursive: true })
  const pool = new WorkerPool(THREADS)
  console.log(`[scrape] threads=${THREADS} pages=${DEAL_PAGES}/sort compare=${COMPARE_LIMIT} enrich=${ENRICH_LIMIT}`)

  try {
    const existingCatalog = await readExisting('catalog.json')
    const existingCompare = await readExisting('compare.json')
    const existingFree = await readExisting('free-games.json')
    const existingDeals = await readExisting('deals.json')
    const reuseDeals = process.env.REUSE_DEALS === '1'
    const cachedByAppid = new Map()
    for (const game of existingCatalog?.games ?? []) {
      if (
        game?.appid !== null &&
        game?.appid !== undefined &&
        (game.tags?.length > 0 || game.genres?.length > 0)
      ) {
        cachedByAppid.set(Number(game.appid), game)
      }
    }

    // ── Phase 1: source snapshots + CheapShark deal pages ──────────
    const phase1 = [
      { key: 'gamerpower', type: 'json', url: 'https://www.gamerpower.com/api/giveaways' },
      { key: 'epic', type: 'json', url: EPIC_API },
      { key: 'steamdb', type: 'rss2json', feedUrl: 'https://steamdb.info/upcoming/free/rss/' },
      { key: 'itad', type: 'rss2json', feedUrl: 'https://isthereanydeal.com/rss/free/' },
    ]

    if (!reuseDeals) {
      phase1.push({ key: 'stores', type: 'json', url: `${CHEAPSHARK}/stores`, group: 'cheapshark' })
      for (const sort of SORTS) {
        for (let page = 0; page < DEAL_PAGES; page++) {
          const url = new URL(`${CHEAPSHARK}/deals`)
          url.searchParams.set('pageNumber', String(page))
          url.searchParams.set('pageSize', '60')
          url.searchParams.set('onSale', '1')
          url.searchParams.set('sortBy', sort)
          phase1.push({
            key: `deals:${sort}:${page}`,
            type: 'json',
            url: url.toString(),
            group: 'cheapshark',
          })
        }
      }
    }

    const t1 = Date.now()
    const results1 = await runTasks(phase1, pool, 'phase1')
    console.log(`[scrape] phase1 ${Date.now() - t1}ms`)

    let gamerpower = Array.isArray(results1.get('gamerpower'))
      ? results1.get('gamerpower').map((item) => ({ ...item, source: 'gamerpower' }))
      : []
    let epic = transformEpic(results1.get('epic'))
    let stores = Array.isArray(results1.get('stores')) ? results1.get('stores') : []
    const steamdb = transformRssItems(results1.get('steamdb'), (item) => ({
      title: stripHtml(item.title),
      link: item.link,
      appId: item.link?.match(/\/app\/(\d+)/)?.[1] ?? null,
      publishedDate: item.pubDate ?? '',
    }))
    const itad = transformRssItems(results1.get('itad'), (item) => ({
      title: stripHtml(item.title),
      link: item.link,
      store: item.link?.match(/\/\/(?:www\.)?([^.]+)\./)?.[1] ?? 'unknown',
      publishedDate: item.pubDate ?? '',
    }))

    const dealMap = new Map()
    for (const [key, value] of results1) {
      if (!key.startsWith('deals:') || !Array.isArray(value)) continue
      for (const deal of value) {
        if (deal?.dealID && !dealMap.has(deal.dealID)) dealMap.set(deal.dealID, deal)
      }
    }
    let deals = [...dealMap.values()].sort(
      (a, b) => Number(b.dealRating || 0) - Number(a.dealRating || 0) || a.title.localeCompare(b.title),
    )

    if ((reuseDeals || deals.length === 0) && Array.isArray(existingDeals?.deals)) {
      deals = existingDeals.deals
      if (stores.length === 0 && Array.isArray(existingDeals.stores)) stores = existingDeals.stores
      console.log(`[scrape] reusing existing deals (${deals.length})`)
    }
    if (gamerpower.length === 0 && epic.length === 0 && existingFree?.sources) {
      gamerpower = existingFree.sources.gamerpower ?? []
      epic = existingFree.sources.epic ?? []
    }
    const storeNameMap = new Map(stores.map((s) => [String(s.storeID), s.storeName]))

    const freeGames = {
      scrapedAt,
      sources: { gamerpower, epic, steamdb, itad },
    }
    const dealsData = { scrapedAt, stores, deals }

    console.log(
      `[scrape] free: gamerpower=${gamerpower.length} epic=${epic.length} steamdb=${steamdb.length} itad=${itad.length}`,
    )
    console.log(`[scrape] deals: ${deals.length} unique, stores: ${stores.length}`)

    // ── Phase 2: free-title Steam lookups + CheapShark game details ─
    const freeItems = buildFreeItems(gamerpower, epic, steamdb, itad)
    const nowMs = Date.now()
    const catalogFreeItems = freeItems.filter(
      (item) => !item.endDate || new Date(item.endDate).getTime() > nowMs,
    )
    const freeSearchKeys = new Map()
    for (const item of catalogFreeItems) {
      const norm = normalizeName(item.cleanTitle)
      if (!norm) continue
      freeSearchKeys.set(norm, item.cleanTitle)
    }

    const gameStats = new Map()
    for (const deal of deals) {
      const id = String(deal.gameID || '')
      if (!id || id === '0') continue
      const current = gameStats.get(id) ?? { count: 0, score: 0 }
      current.count++
      current.score = Math.max(
        current.score,
        Number(deal.dealRating || 0) * 10 + Math.log10(Number(deal.steamRatingCount || 0) + 1) * 3,
      )
      gameStats.set(id, current)
    }
    const compareIds = [...gameStats.entries()]
      .sort((a, b) => b[1].score - a[1].score || b[1].count - a[1].count)
      .slice(0, COMPARE_LIMIT)
      .map(([id]) => id)

    const phase2 = [
      ...(reuseDeals
        ? []
        : compareIds.map((id) => ({
            key: `game:${id}`,
            type: 'json',
            url: `${CHEAPSHARK}/games?id=${encodeURIComponent(id)}`,
            group: 'cheapshark',
          }))),
      ...[...freeSearchKeys.entries()].map(([norm, term]) => ({
        key: `search:${norm}`,
        type: 'steam-search',
        term,
        group: 'steam',
      })),
    ]

    const t2 = Date.now()
    const results2 = await runTasks(phase2, pool, 'phase2')
    console.log(`[scrape] phase2 ${Date.now() - t2}ms`)

    const compareGames = {}
    for (const id of compareIds) {
      const details = results2.get(`game:${id}`)
      if (!details?.info || !Array.isArray(details.deals) || details.deals.length === 0) continue
      compareGames[id] = details
    }
    const fetchedCompare = Object.keys(compareGames).length
    for (const [id, details] of Object.entries(existingCompare?.games ?? {})) {
      if (
        !compareGames[id] &&
        details?.info &&
        Array.isArray(details.deals) &&
        details.deals.length > 0 &&
        Number(details.cheapestPriceEver?.date) > 0
      ) {
        compareGames[id] = details
      }
    }

    // Every scraped deal also gives us a usable store-comparison row, so
    // compare stays populated even when the detail endpoint rate-limits us.
    const dealsByGame = new Map()
    for (const deal of deals) {
      const id = String(deal.gameID || '')
      if (!id || id === '0') continue
      const list = dealsByGame.get(id) ?? []
      list.push(deal)
      dealsByGame.set(id, list)
    }
    let syntheticCompare = 0
    for (const [id, list] of dealsByGame) {
      if (compareGames[id]) continue
      const byStore = new Map()
      for (const deal of list) {
        const price = Number(deal.salePrice)
        if (!Number.isFinite(price)) continue
        const current = byStore.get(String(deal.storeID))
        if (!current || price < Number(current.salePrice)) byStore.set(String(deal.storeID), deal)
      }
      if (byStore.size === 0) continue
      const sorted = [...list].sort((a, b) => Number(b.dealRating) - Number(a.dealRating))
      const base = sorted[0]
      const minPrice = Math.min(...list.map((deal) => Number(deal.salePrice)).filter(Number.isFinite))
      compareGames[id] = {
        info: {
          title: base.title,
          steamAppID: base.steamAppID ?? null,
          thumb: base.thumb ?? '',
        },
        cheapestPriceEver: { price: String(minPrice), date: 0 },
        deals: [...byStore.values()].map((deal) => ({
          storeID: String(deal.storeID),
          dealID: deal.dealID,
          price: deal.salePrice,
          retailPrice: deal.normalPrice,
          savings: String(Math.round(Number(deal.savings) || 0)),
        })),
      }
      syntheticCompare++
    }
    console.log(`[scrape] compare synthesized from deals: ${syntheticCompare}`)

    const compareSearch = Object.entries(compareGames).map(([id, details]) => {
      const cheapest = [...details.deals].sort((a, b) => Number(a.price) - Number(b.price))[0]
      return {
        gameID: id,
        steamAppID: details.info.steamAppID ?? null,
        cheapest: cheapest?.price ?? '0',
        cheapestDealID: cheapest?.dealID ?? '',
        external: details.info.title,
        internalName: String(details.info.title || '').replace(/[^a-z0-9]+/gi, '').toUpperCase(),
        thumb: details.info.thumb ?? '',
        cheapestStoreID: cheapest?.storeID ?? null,
      }
    })
    compareSearch.sort((a, b) => a.external.localeCompare(b.external))
    const compareData = { scrapedAt, stores, games: compareGames, search: compareSearch }
    console.log(
      `[scrape] compare: ${Object.keys(compareGames).length} games (${fetchedCompare} fetched, ${Object.keys(compareGames).length - fetchedCompare} cached)`,
    )

    const freeAppid = new Map()
    for (const norm of freeSearchKeys.keys()) {
      const found = results2.get(`search:${norm}`)
      if (!Array.isArray(found)) continue
      const match = found.find((item) => normalizeName(item.name) === norm)
      if (match && Number.isFinite(Number(match.id))) freeAppid.set(norm, Number(match.id))
    }
    console.log(`[scrape] free games resolved to Steam: ${freeAppid.size}/${freeSearchKeys.size}`)

    // ── Phase 3: build recommendation catalog ───────────────────────
    const catalog = new Map()
    const appidIndex = new Map()

    function createEntry({ id, appid = null, name, thumb = null, releaseDate = null }) {
      const entry = {
        id,
        appid,
        name,
        tags: [],
        genres: [],
        categories: [],
        developers: [],
        publishers: [],
        description: '',
        metacritic: null,
        steamRatingPercent: null,
        steamRatingCount: null,
        thumb,
        releaseDate,
        offers: [],
        _score: 0,
      }
      catalog.set(id, entry)
      if (appid !== null) appidIndex.set(appid, id)
      return entry
    }

    for (const deal of deals) {
      const appid = deal.steamAppID && /^\d+$/.test(String(deal.steamAppID)) ? Number(deal.steamAppID) : null
      let entry = appid !== null ? catalog.get(`steam:${appid}`) : undefined
      if (!entry) {
        const id = appid !== null ? `steam:${appid}` : `cs:${deal.gameID || slugify(deal.title)}`
        entry = catalog.get(id) ?? createEntry({
          id,
          appid,
          name: deal.title,
          thumb: deal.thumb || null,
          releaseDate: deal.releaseDate ? new Date(Number(deal.releaseDate) * 1000).toISOString() : null,
        })
      }

      entry._score = Math.max(
        entry._score,
        Math.log10(Number(deal.steamRatingCount || 0) + 1) * 10 +
          Number(deal.dealRating || 0) * 3 +
          Math.min(20, Number(deal.savings || 0) / 10),
      )
      entry.metacritic = Math.max(entry.metacritic ?? 0, numOrNull(deal.metacriticScore) ?? 0) || null
      entry.steamRatingPercent = Math.max(
        entry.steamRatingPercent ?? 0,
        numOrNull(deal.steamRatingPercent) ?? 0,
      ) || null
      entry.steamRatingCount = Math.max(
        entry.steamRatingCount ?? 0,
        numOrNull(deal.steamRatingCount) ?? 0,
      ) || null
      if (!entry.thumb && deal.thumb) entry.thumb = deal.thumb

      const price = Number(deal.salePrice)
      const normalPrice = Number(deal.normalPrice)
      if (Number.isFinite(price)) {
        entry.offers.push({
          kind: 'deal',
          dealID: deal.dealID,
          storeID: String(deal.storeID),
          storeName: storeNameMap.get(String(deal.storeID)) ?? `Store ${deal.storeID}`,
          price,
          normalPrice: Number.isFinite(normalPrice) ? normalPrice : price,
          savings: Math.round(Number(deal.savings || 0)),
          url: `https://www.cheapshark.com/redirect?dealID=${deal.dealID}`,
        })
      }
    }

    const nameIndex = new Map()
    for (const entry of catalog.values()) {
      const norm = normalizeName(entry.name)
      if (norm && !nameIndex.has(norm)) nameIndex.set(norm, entry.id)
    }

    for (const item of catalogFreeItems) {
      const norm = normalizeName(item.cleanTitle)
      if (!norm) continue
      const appid = freeAppid.get(norm) ?? null
      let entry =
        (appid !== null && appidIndex.has(appid) ? catalog.get(appidIndex.get(appid)) : undefined) ??
        (nameIndex.has(norm) ? catalog.get(nameIndex.get(norm)) : undefined)

      if (!entry) {
        const id = appid !== null ? `steam:${appid}` : `free:${slugify(item.cleanTitle)}`
        entry =
          catalog.get(id) ??
          createEntry({
            id,
            appid,
            name: item.cleanTitle || item.title,
            thumb: item.image,
          })
        if (appid !== null && entry.appid === null) {
          entry.appid = appid
          appidIndex.set(appid, entry.id)
        }
        if (!nameIndex.has(norm)) nameIndex.set(norm, entry.id)
      }

      if (!entry.description && item.description) {
        entry.description = stripHtml(item.description).slice(0, 400)
      }
      if (!entry.thumb && item.image) entry.thumb = item.image
      if (appid !== null && entry.appid === null) {
        entry.appid = appid
        appidIndex.set(appid, entry.id)
      }

      const duplicate = entry.offers.some(
        (offer) => offer.kind === 'free' && offer.url === item.url && offer.source === item.source,
      )
      if (!duplicate && item.url) {
        entry.offers.push({
          kind: 'free',
          source: item.source,
          storeName: item.source === 'epic' ? 'Epic Games' : item.source,
          url: item.url,
          endDate: item.endDate,
          worth: item.worth,
        })
      }
    }

    const enrichCandidates = [...catalog.values()]
      .filter((entry) => entry.appid !== null)
      .sort(
        (a, b) =>
          Number(b.offers.some(isActiveFreeOffer)) - Number(a.offers.some(isActiveFreeOffer)) ||
          b._score - a._score,
      )
      .slice(0, ENRICH_LIMIT)

    const phase3 = enrichCandidates.map((entry) => ({
      key: `steam:${entry.appid}`,
      type: 'steam-game',
      appid: entry.appid,
      group: 'steam',
    }))

    const t3 = Date.now()
    const results3 = await runTasks(phase3, pool, 'steam')
    console.log(`[scrape] phase3 ${Date.now() - t3}ms`)

    let enriched = 0
    let cachedApplied = 0
    for (const entry of enrichCandidates) {
      const data = results3.get(`steam:${entry.appid}`)
      if (!data) continue
      const details = data.details
      const tags = Array.isArray(data.tags) ? data.tags : []
      if (details) {
        if (details.genres?.length) entry.genres = details.genres
        if (details.categories?.length) entry.categories = details.categories
        if (details.developers?.length) entry.developers = details.developers
        if (details.publishers?.length) entry.publishers = details.publishers
        if (details.description) entry.description = details.description
        if (details.metacritic) entry.metacritic = Math.max(entry.metacritic ?? 0, details.metacritic)
        if (details.recommendations) {
          entry.steamRatingCount = Math.max(entry.steamRatingCount ?? 0, details.recommendations)
        }
        if (details.releaseDate) entry.releaseDate = details.releaseDate
      }
      if (tags.length > 0) entry.tags = tags
    }

    for (const entry of catalog.values()) {
      if (entry.appid !== null) {
        const cached = cachedByAppid.get(Number(entry.appid))
        if (cached) {
          if (entry.tags.length === 0 && cached.tags?.length) entry.tags = cached.tags
          if (entry.genres.length === 0 && cached.genres?.length) entry.genres = cached.genres
          if (entry.categories.length === 0 && cached.categories?.length) entry.categories = cached.categories
          if (entry.developers.length === 0 && cached.developers?.length) entry.developers = cached.developers
          if (entry.publishers.length === 0 && cached.publishers?.length) entry.publishers = cached.publishers
          if (!entry.description && cached.description) entry.description = cached.description
          if (cached.metacritic) entry.metacritic = Math.max(entry.metacritic ?? 0, cached.metacritic)
          if (cached.steamRatingPercent) {
            entry.steamRatingPercent = Math.max(entry.steamRatingPercent ?? 0, cached.steamRatingPercent)
          }
          if (cached.steamRatingCount) {
            entry.steamRatingCount = Math.max(entry.steamRatingCount ?? 0, cached.steamRatingCount)
          }
          if (!entry.thumb && cached.thumb) entry.thumb = cached.thumb
          if (!entry.releaseDate && cached.releaseDate) entry.releaseDate = cached.releaseDate
        }
      }
      if (!entry.thumb && entry.appid !== null) {
        entry.thumb = `https://cdn.cloudflare.steamstatic.com/steam/apps/${entry.appid}/header.jpg`
      }
      if (entry.tags.length > 0 || entry.genres.length > 0) {
        enriched++
        if (cachedByAppid.has(Number(entry.appid))) cachedApplied++
      }
    }
    console.log(
      `[scrape] catalog enriched: ${enriched}/${catalog.size} (${cachedApplied} from cache, ${enrichCandidates.length} attempted)`,
    )

    const games = [...catalog.values()]
      .map((entry) => {
        const seen = new Set()
        const offers = entry.offers
          .filter((offer) => {
            const key = `${offer.kind}:${offer.dealID ?? offer.url ?? offer.source}`
            if (seen.has(key)) return false
            seen.add(key)
            return true
          })
          .sort((a, b) => {
            const freeRank = Number(isActiveFreeOffer(b)) - Number(isActiveFreeOffer(a))
            if (freeRank !== 0) return freeRank
            return (a.price ?? 0) - (b.price ?? 0)
          })
          .slice(0, 8)

        return {
          id: entry.id,
          appid: entry.appid,
          name: entry.name,
          tags: entry.tags,
          genres: entry.genres,
          categories: entry.categories,
          developers: entry.developers,
          publishers: entry.publishers,
          description: entry.description,
          metacritic: entry.metacritic,
          steamRatingPercent: entry.steamRatingPercent,
          steamRatingCount: entry.steamRatingCount,
          thumb: entry.thumb,
          releaseDate: entry.releaseDate,
          offers,
        }
      })
      .filter((entry) => entry.offers.length > 0 || entry.description || entry.tags.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name))

    const catalogData = { scrapedAt, games }
    const metaData = {
      scrapedAt,
      counts: {
        freeGames: gamerpower.length + epic.length + steamdb.length + itad.length,
        deals: deals.length,
        compare: Object.keys(compareGames).length,
        catalog: games.length,
      },
    }

    await Promise.all([
      writeJson('free-games.json', freeGames),
      writeJson('deals.json', dealsData),
      writeJson('compare.json', compareData),
      writeJson('catalog.json', catalogData),
      writeJson('meta.json', metaData),
    ])

    console.log(`[scrape] catalog: ${games.length} games (${enriched} enriched)`)
    console.log(`[scrape] done in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`)
  } finally {
    await pool.close()
  }
}

async function writeJson(filename, data) {
  const target = path.join(OUT_DIR, filename)
  const body = JSON.stringify(data)
  await writeFile(target, `${body}\n`)
  console.log(`[scrape] wrote ${filename} (${(Buffer.byteLength(body) / 1024).toFixed(0)} KB)`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
