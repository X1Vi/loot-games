import type {
  CatalogSnapshot,
  CompareSnapshot,
  DealsSnapshot,
  FreeGamesSnapshot,
  MetaSnapshot,
} from '../types'

export const STATIC_DATA_TTL_MS = 12 * 60 * 60_000

function dataUrl(file: string): string {
  const base = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`
  return `${base}data/${file}`
}

async function fetchJson<T>(file: string): Promise<T> {
  const res = await fetch(dataUrl(file), { cache: 'no-store' })
  if (!res.ok) throw new Error(`Static data error (${file}): ${res.status}`)
  return res.json() as Promise<T>
}

export function fetchStaticFreeGames(): Promise<FreeGamesSnapshot> {
  return fetchJson<FreeGamesSnapshot>('free-games.json')
}

export function fetchStaticDeals(): Promise<DealsSnapshot> {
  return fetchJson<DealsSnapshot>('deals.json')
}

export function fetchStaticCompare(): Promise<CompareSnapshot> {
  return fetchJson<CompareSnapshot>('compare.json')
}

export function fetchStaticCatalog(): Promise<CatalogSnapshot> {
  return fetchJson<CatalogSnapshot>('catalog.json')
}

export function fetchStaticMeta(): Promise<MetaSnapshot> {
  return fetchJson<MetaSnapshot>('meta.json')
}
