import { parentPort } from 'node:worker_threads'

const UA = 'LootTerminal/2.0 (+https://github.com/X1Vi/loot-games)'
const STEAM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie: 'birthtime=0; lastagecheckage=1-January-1990; wants_mature_content=1',
}

async function fetchRetry(url, options = {}, retries = 5) {
  const { timeoutMs = 20000, retryBaseMs = 700, ...init } = options
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.ok) return res
      lastError = new Error(`HTTP ${res.status}`)
      if (res.status === 404 || res.status === 400 || res.status === 422 || res.status === 403) break
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : retryBaseMs * 2 ** attempt + Math.random() * 250
        if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, waitMs))
        continue
      }
      break
    } catch (err) {
      lastError = err
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, retryBaseMs * 2 ** attempt))
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function decodeHtml(value = '') {
  return String(value)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
}

function extractAll(html, re) {
  return [...html.matchAll(re)].map((m) => decodeHtml(m[1]).trim()).filter(Boolean)
}

async function steamGame(appid) {
  let tags = []
  let details = null

  try {
    const res = await fetchRetry(
      `https://store.steampowered.com/app/${appid}/?cc=us&l=english`,
      { headers: STEAM_HEADERS, timeoutMs: 25000, retryBaseMs: 900 },
      2,
    )
    const html = await res.text()

    tags = [
      ...new Set(
        [...html.matchAll(/class="app_tag"[^>]*>\s*([^<]+?)\s*</g)]
          .map((m) => decodeHtml(m[1]).trim())
          .filter(Boolean),
      ),
    ].slice(0, 20)

    let genres = []
    const genreBlock = html.match(/Genre:<\/b>([\s\S]{0,1200}?)(?:<br>|<\/div>)/i)
    if (genreBlock) {
      genres = [...new Set(extractAll(genreBlock[1], /<a[^>]*>([^<]+)<\/a>/gi))].slice(0, 6)
    }
    if (genres.length === 0) {
      genres = [
        ...new Set(
          extractAll(html, /href="https:\/\/store\.steampowered\.com\/genre\/[^"]+"[^>]*>([^<]+)<\/a>/gi),
        ),
      ].slice(0, 6)
    }

    const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)
    const description = descMatch ? decodeHtml(descMatch[1]).replace(/\s+/g, ' ').slice(0, 400) : ''

    const devBlock = html.match(/<div id="developers_list">([\s\S]{0,2000}?)<\/div>/i)?.[1] ?? ''
    const developers = [...new Set(extractAll(devBlock, /<a[^>]*>([^<]+)<\/a>/gi))].slice(0, 4)
    details = { genres, developers, description }
  } catch {
    // Steam storefront can be temporarily blocked — fall back to SteamSpy.
  }

  if (tags.length === 0) {
    const spy = await fetchSteamSpy(appid)
    if (spy) {
      tags = Object.entries(spy.tags ?? {})
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 20)
        .map(([name]) => String(name))
      const genres = String(spy.genre ?? '')
        .split(',')
        .map((genre) => genre.trim())
        .filter(Boolean)
      details = {
        genres,
        developers: spy.developer ? [String(spy.developer)] : [],
        publishers: spy.publisher ? [String(spy.publisher)] : [],
        description: details?.description ?? '',
      }
    }
  }

  return { appid: String(appid), tags, details }
}

async function fetchSteamSpy(appid) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(
        `https://steamspy.com/api.php?request=appdetails&appid=${appid}`,
        { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) },
      )
      if (res.status === 404) return null
      const text = await res.text()
      if (res.ok && text.trim().startsWith('{')) {
        const json = JSON.parse(text)
        if (json?.appid) return json
      }
    } catch {
      // retry below
    }
    await new Promise((resolve) => setTimeout(resolve, 600 * 2 ** attempt + Math.random() * 250))
  }
  return null
}

async function handle(task) {
  if (task.type === 'json') {
    const res = await fetchRetry(task.url, {
      headers: { 'User-Agent': UA, Accept: 'application/json', ...(task.headers ?? {}) },
    })
    return res.json()
  }

  if (task.type === 'steam-game') {
    return steamGame(task.appid)
  }

  if (task.type === 'steam-search') {
    const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(task.term)}&cc=US&l=en`
    const res = await fetchRetry(url, { headers: { 'User-Agent': UA } }, 3)
    const json = await res.json()
    return (json.items ?? []).slice(0, 3).map((item) => ({ id: item.id, name: item.name }))
  }

  if (task.type === 'rss2json') {
    const url = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(task.feedUrl)}`
    const res = await fetchRetry(url, { headers: { 'User-Agent': UA } }, 0)
    const json = await res.json()
    if (json.status !== 'ok') throw new Error(json.message || 'rss2json failed')
    return json.items ?? []
  }

  throw new Error(`Unknown task type: ${task.type}`)
}

parentPort.on('message', async (message) => {
  try {
    const data = await handle(message)
    parentPort.postMessage({ id: message.id, ok: true, data })
  } catch (err) {
    parentPort.postMessage({
      id: message.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
})
