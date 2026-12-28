import { useMemo } from 'react'
import { useApi } from './useApi'
import { fetchStaticFreeGames, STATIC_DATA_TTL_MS } from '../api/staticData'
import type { EpicGame, FreeGame, ITADItem, SteamDBItem } from '../types'

export function useFreeSources() {
  const snapshot = useApi(fetchStaticFreeGames, [], 'static:free-games', STATIC_DATA_TTL_MS)

  return useMemo(() => {
    const data = snapshot.data
    const source = <T>(list: T[] | undefined) => ({
      data: data ? (list ?? []) : null,
      loading: snapshot.loading,
      error: snapshot.error,
      updatedAt: snapshot.updatedAt,
      refetch: snapshot.refetch,
    })
    return {
      snapshot,
      scrapedAt: data?.scrapedAt ?? null,
      gamerpower: source<FreeGame>(data?.sources.gamerpower),
      epic: source<EpicGame>(data?.sources.epic),
      steamdb: source<SteamDBItem>(data?.sources.steamdb),
      itad: source<ITADItem>(data?.sources.itad),
    }
  }, [snapshot])
}
