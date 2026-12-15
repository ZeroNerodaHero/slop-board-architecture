const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])

function hrefOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function remote(href: string): boolean {
  return href.startsWith('/api') || href.startsWith('/ws') || href.includes('nodentity.xyz')
}

export function installGuard(): void {
  const orig = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const href = hrefOf(input)
    if (!SAFE.has(method) && remote(href)) {
      return Promise.resolve(new Response(JSON.stringify({ error: 'read only preview' }), { status: 403, headers: { 'content-type': 'application/json' } }))
    }
    return orig(input, init)
  }

  const beacon = navigator.sendBeacon?.bind(navigator)
  if (beacon) {
    navigator.sendBeacon = (url, data) => {
      if (remote(String(url))) return false
      return beacon(url, data)
    }
  }

  const Native = window.WebSocket
  const Guarded = function (url: string | URL, protocols?: string | string[]) {
    if (remote(String(url))) throw new Error('sockets stay off in this preview')
    return protocols === undefined ? new Native(url) : new Native(url, protocols)
  } as unknown as typeof WebSocket
  Guarded.prototype = Native.prototype
  window.WebSocket = Guarded

  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method: string, url: string | URL, async?: boolean, username?: string | null, password?: string | null) {
    const verb = String(method).toUpperCase()
    if (!SAFE.has(verb) && remote(String(url))) (this as XMLHttpRequest & { __blocked?: boolean }).__blocked = true
    return open.call(this, method, url, async ?? true, username, password)
  }
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    if ((this as XMLHttpRequest & { __blocked?: boolean }).__blocked) {
      queueMicrotask(() => {
        this.dispatchEvent(new ProgressEvent('error'))
        this.dispatchEvent(new ProgressEvent('loadend'))
      })
      return
    }
    return send.call(this, body)
  }
}
