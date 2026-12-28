import { describe, expect, it } from 'vitest'
import { hasActiveOffer, popularGames, recommendGames } from './recommend'
import type { CatalogGame } from '../types'

function game(
  id: string,
  name: string,
  tags: string[],
  genres: string[] = [],
  offer = true,
): CatalogGame {
  return {
    id,
    appid: null,
    name,
    tags,
    genres,
    categories: [],
    developers: [],
    publishers: [],
    description: '',
    metacritic: 80,
    steamRatingPercent: 90,
    steamRatingCount: 1000,
    thumb: null,
    releaseDate: null,
    offers: offer
      ? [
          {
            kind: 'deal',
            dealID: `deal-${id}`,
            storeID: '1',
            storeName: 'Steam',
            price: 4.99,
            normalPrice: 19.99,
            savings: 75,
            url: `https://example.com/${id}`,
          },
        ]
      : [],
  }
}

const CATALOG: CatalogGame[] = [
  game('roguelike', 'Hades', ['Roguelike', 'Action', 'Hack and Slash'], ['Action', 'Indie']),
  game('roguelike2', 'Dead Cells', ['Roguelike', 'Action', 'Metroidvania'], ['Action', 'Indie']),
  game('farming', 'Stardew Valley', ['Farming Sim', 'Relaxing', 'Pixel Graphics'], ['Simulation', 'Indie']),
  game('fps', 'DOOM', ['FPS', 'Action', 'Fast-Paced'], ['Action']),
  game('nofoffer', 'Rogue Legacy 2', ['Roguelike', 'Action'], ['Action'], false),
]

describe('recommendGames', () => {
  it('returns nothing when no liked games are selected', () => {
    expect(recommendGames(CATALOG, [])).toEqual([])
  })

  it('ranks games sharing tags and genres above unrelated ones', () => {
    const results = recommendGames(CATALOG, ['roguelike'])
    expect(results.length).toBeGreaterThan(0)
    expect(results[0].game.id).toBe('roguelike2')
    const ids = results.map((result) => result.game.id)
    expect(ids.indexOf('roguelike2')).toBeLessThan(ids.indexOf('farming'))
  })

  it('excludes games already liked', () => {
    const results = recommendGames(CATALOG, ['roguelike'])
    expect(results.some((result) => result.game.id === 'roguelike')).toBe(false)
  })

  it('reports shared reasons and a bounded match percentage', () => {
    const results = recommendGames(CATALOG, ['roguelike'])
    const top = results[0]
    expect(top.matchPct).toBeGreaterThanOrEqual(1)
    expect(top.matchPct).toBeLessThanOrEqual(99)
    expect(top.reasons.map((reason) => reason.toLowerCase())).toContain('roguelike')
    expect(top.reasons.map((reason) => reason.toLowerCase())).toContain('action')
  })

  it('can restrict recommendations to games with active offers', () => {
    const results = recommendGames(CATALOG, ['roguelike'], { offersOnly: true })
    expect(results.some((result) => result.game.id === 'nofoffer')).toBe(false)
  })

  it('handles liked ids that are not in the catalog', () => {
    expect(recommendGames(CATALOG, ['missing-id'])).toEqual([])
  })
})

describe('hasActiveOffer', () => {
  it('rejects expired free offers', () => {
    const expired = game('expired', 'Old Freebie', ['Action'], [], false)
    expired.offers = [
      {
        kind: 'free',
        source: 'gamerpower',
        url: 'https://example.com/free',
        endDate: '2020-01-01T00:00:00.000Z',
      },
    ]
    expect(hasActiveOffer(expired)).toBe(false)
  })

  it('accepts free offers with a future end date', () => {
    const active = game('active', 'New Freebie', ['Action'], [], false)
    active.offers = [
      {
        kind: 'free',
        source: 'epic',
        url: 'https://example.com/free',
        endDate: '2999-01-01T00:00:00.000Z',
      },
    ]
    expect(hasActiveOffer(active)).toBe(true)
  })
})

describe('popularGames', () => {
  it('returns a limited list of suggested games', () => {
    const popular = popularGames(CATALOG, 3)
    expect(popular).toHaveLength(3)
  })
})
