import { parentPort } from 'node:worker_threads'

const UA = 'LootTerminal/2.0 (+https://github.com/X1Vi/loot-games)'
const TIMEOUT_MS = 4500

async function fetchJson(url, retries = 0) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.ok) return res.json()
      lastError = new Error(`HTTP ${res.status}`)
      if (res.status !== 429 && res.status < 500) break
    } catch (err) {
      lastError = err
    }
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 400))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function handle(task) {
  if (task.type === 'json') {
    return fetchJson(task.url, task.retries ?? 0)
  }

  if (task.type === 'rss2json') {
    const url = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(task.feedUrl)}`
    const res = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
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
