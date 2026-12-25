class FetchXhr {
  status = 0
  responseText = ''
  onprogress: (() => void) | null = null
  readonly upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  private method = ''
  private path = ''
  private readonly headers: Record<string, string> = {}
  private answered: Headers | null = null
  private readonly cut = new AbortController()

  open(method: string, path: string) {
    Object.assign(this, { method, path })
  }

  getResponseHeader(name: string): string | null {
    return this.answered?.get(name) ?? null
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }

  abort() {
    this.cut.abort()
  }

  send(body: Blob) {
    const { signal } = this.cut
    const heard = async () => {
      const answer = globalThis.fetch(this.path, { method: this.method, headers: this.headers, body, signal })
      this.upload.onprogress?.({ lengthComputable: true, loaded: body.size, total: body.size })
      const res = await answer
      const responseText = await res.text()
      return () => {
        Object.assign(this, { status: res.status, responseText, answered: res.headers })
        this.onload?.()
      }
    }
    void heard()
      .catch(() => () => this.onerror?.())
      .then((tell) => {
        if (!signal.aborted) tell()
      })
  }
}

Object.assign(globalThis, { XMLHttpRequest: FetchXhr })
