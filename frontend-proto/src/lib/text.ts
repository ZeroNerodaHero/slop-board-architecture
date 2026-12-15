export function mdPlain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/[#>*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tripCode(secret: string): string {
  let h = 2166136261
  for (let i = 0; i < secret.length; i++) {
    h ^= secret.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let n = h >>> 0
  let out = ''
  for (let i = 0; i < 8; i++) {
    out += alphabet[n % alphabet.length]!
    n = Math.floor(n / alphabet.length) || (h >>> (i + 1))
  }
  return out
}

export function svgImage(label: string, hue: number): { src: string; alt: string } {
  const safe = label.replace(/[<>&"]/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560"><rect width="800" height="560" fill="hsl(${hue} 42% 28%)"/><text x="400" y="300" fill="white" font-size="36" font-family="sans-serif" text-anchor="middle">${safe}</text></svg>`
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt: safe.toLowerCase() }
}

export async function shrinkImage(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/')) return null
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('image'))
      el.src = url
    })
    const scale = Math.min(1, 960 / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.72)
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
