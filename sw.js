// Service worker: network-first for page loads with a short timeout
// (bad gym reception falls back to cache fast), cache-first for assets.
const CACHE = 'mylift-v6'
const NETWORK_TIMEOUT_MS = 2500

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./'])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

function cachePut(request, response) {
  const copy = response.clone()
  caches.open(CACHE).then(c => c.put(request, copy))
}

// After caching fresh HTML, immediately fetch+cache the hashed assets it
// references, so a later offline launch never gets HTML pointing at
// assets we don't have.
function warmAssets(response) {
  response.clone().text().then(html => {
    const assets = html.match(/assets\/[^"']+\.(?:js|css)/g) || []
    for (const path of assets) {
      const url = new URL(path, self.registration.scope).href
      caches.match(url).then(hit => {
        if (hit) return
        fetch(url).then(res => { if (res.ok) cachePut(url, res) }).catch(() => {})
      })
    }
  }).catch(() => {})
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return

  // Page loads: network-first, but don't hang on slow connections
  if (e.request.mode === 'navigate') {
    const network = fetch(e.request).then(res => {
      if (res.ok) { cachePut(e.request, res); warmAssets(res) }
      return res
    })
    network.catch(() => {}) // avoid unhandled rejection when the race loses
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('sw-timeout')), NETWORK_TIMEOUT_MS))
    e.respondWith(
      Promise.race([network, timeout]).catch(() =>
        caches.match(e.request)
          .then(hit => hit || caches.match('./'))
          .then(hit => hit || network), // nothing cached yet: wait for network after all
      ),
    )
    return
  }

  // Assets (hashed filenames): cache-first
  e.respondWith(
    caches.match(e.request).then(hit => {
      if (hit) return hit
      return fetch(e.request).then(res => {
        if (res.ok) cachePut(e.request, res)
        return res
      })
    }),
  )
})
