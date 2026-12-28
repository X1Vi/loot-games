export interface FreeGame {
  id: number
  title: string
  worth: string
  thumbnail: string
  image: string
  description: string
  instructions: string
  open_giveaway_url: string
  published_date: string
  type: string
  platforms: string
  end_date: string
  users: number
  status: string
  source: 'gamerpower' | 'epic' | 'steamdb' | 'itad' | 'cheapshark'
}

export interface EpicGame {
  title: string
  id: string
  namespace: string
  description: string
  effectiveDate: string
  offerType: string
  expiryDate: string | null
  status: string
  isCodeRedemptionOnly: boolean
  keyImages: Array<{
    type: string
    url: string
  }>
  seller: { id: string; name: string }
  productSlug: string
  urlSlug: string
  url: string | null
  customAttributes: Array<{ key: string; value: string }>
  categories: Array<{ path: string }>
  tags: Array<{ id: string }>
  items: Array<{ id: string; namespace: string }>
}

export interface CheapSharkDeal {
  internalName: string
  title: string
  metacriticLink: string | null
  dealID: string
  storeID: string
  gameID: string
  salePrice: string
  normalPrice: string
  isOnSale: string
  savings: string
  metacriticScore: string
  steamRatingText: string | null
  steamRatingPercent: string
  steamRatingCount: string
  steamAppID: string | null
  releaseDate: number
  lastChange: number
  dealRating: string
  thumb: string
}

export interface CheapSharkGameSearchResult {
  gameID: string
  steamAppID: string | null
  cheapest: string
  cheapestDealID: string
  external: string
  internalName: string
  thumb: string
}

export interface CheapSharkSearchResultWithStore extends CheapSharkGameSearchResult {
  cheapestStoreID: string | null
}

export interface CheapSharkStoreDeal {
  storeID: string
  dealID: string
  price: string
  retailPrice: string
  savings: string
}

export interface CheapSharkGameDetails {
  info: {
    title: string
    steamAppID: string | null
    thumb: string
  }
  cheapestPriceEver: {
    price: string
    date: number
  }
  deals: CheapSharkStoreDeal[]
}

export interface SteamDBItem {
  title: string
  link: string
  appId: string | null
  publishedDate: string
}

export interface ITADItem {
  title: string
  link: string
  store: string
  publishedDate: string
}

export interface CatalogOffer {
  kind: 'deal' | 'free'
  dealID?: string
  storeID?: string
  storeName?: string
  source?: string
  price?: number
  normalPrice?: number
  savings?: number
  url: string
  endDate?: string | null
  worth?: string | null
}

export interface CatalogGame {
  id: string
  appid: number | null
  name: string
  tags: string[]
  genres: string[]
  categories: string[]
  developers: string[]
  publishers: string[]
  description: string
  metacritic: number | null
  steamRatingPercent: number | null
  steamRatingCount: number | null
  thumb: string | null
  releaseDate: string | null
  offers: CatalogOffer[]
}

export interface FreeGamesSnapshot {
  scrapedAt: string
  sources: {
    gamerpower: FreeGame[]
    epic: EpicGame[]
    steamdb: SteamDBItem[]
    itad: ITADItem[]
  }
}

export interface DealsSnapshot {
  scrapedAt: string
  stores: Array<{ storeID: string; storeName: string; isActive: number }>
  deals: CheapSharkDeal[]
}

export interface CompareSnapshot {
  scrapedAt: string
  stores: Array<{ storeID: string; storeName: string; isActive: number }>
  games: Record<string, CheapSharkGameDetails>
  search: CheapSharkSearchResultWithStore[]
}

export interface CatalogSnapshot {
  scrapedAt: string
  games: CatalogGame[]
}

export interface MetaSnapshot {
  scrapedAt: string
  counts?: {
    freeGames?: number
    deals?: number
    compare?: number
    catalog?: number
  }
}

export type TabId = 'free' | 'showcase' | 'deals' | 'compare' | 'recommend' | 'stats' | 'about'

export type ThemeId = 'matrix' | 'amber' | 'cyber' | 'mono' | 'retro'

export const THEMES: { id: ThemeId; label: string; swatch: string }[] = [
  { id: 'matrix', label: 'Matrix', swatch: '#6fcf8a' },
  { id: 'amber', label: 'Amber', swatch: '#d4a040' },
  { id: 'cyber', label: 'Cyber', swatch: '#67e8f9' },
  { id: 'mono', label: 'Mono', swatch: '#c8c8c8' },
  { id: 'retro', label: 'Retro', swatch: '#7bc87b' },
]
