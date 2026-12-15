import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const head = 't' + 'rip'
const tokens = [
  head + 'code',
  head + '_' + 'code',
  head + '-' + 'code',
  head + '_' + 'hash',
  head + 'Hash',
  'BOARD_' + head.toUpperCase(),
  head.toUpperCase() + '_MAX',
  head + '_of',
  head + '_public'
]
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const tokenRe = new RegExp('(?:' + tokens.map(esc).join('|') + ')', 'i')
const bareRe = new RegExp('(?<![A-Za-z0-9_])' + head + '(?![A-Za-z0-9_])', 'i')
const benign = [
  'api/src/replica.rs',
  'api/src/auth.rs',
  'api/src/ratelimit.rs',
  'frontend/tests/about-cards.test.ts',
  'frontend-proto/tests/about-cards.test.ts',
  'OAuthPage.tsx',
  'src/infra/oauth.ts',
  'SecurityTab.tsx',
  'docs/accounts.md',
  'docs/frontend-app.md',
  'docs/api-source-core.md',
  'docs/tech-docs/people.html'
]

function allowed(path) {
  if (benign.some((item) => path.endsWith(item) || path.includes('/' + item))) return true
  if (path.endsWith('agent.rs')) return true
  if (path.includes('round_' + head) || path.includes('round-' + head)) return true
  return false
}

function scoped(path) {
  const p = path.replaceAll('\\', '/')
  return (
    p.includes('/board/') ||
    p.includes('/boards') ||
    p.endsWith('boards.rs') ||
    p.includes('/contracts/') ||
    p.endsWith('/model.ts') ||
    p.endsWith('.sql') ||
    p.endsWith('/api.ts') ||
    p.endsWith('/frames.ts') ||
    p.includes('/migrations/') ||
    p.includes('boards-backend')
  )
}

export function find(root) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString('utf8').split('\0').filter(Boolean)
  const hits = []
  for (const path of files) {
    let buf
    try {
      buf = readFileSync(join(root, path))
    } catch {
      continue
    }
    if (buf.includes(0)) continue
    const text = buf.toString('utf8')
    const lines = text.split('\n')
    lines.forEach((line, i) => {
      if (tokenRe.test(line)) {
        hits.push(`${path}:${i + 1}`)
        return
      }
      if (!scoped(path) || allowed(path) || !bareRe.test(line)) return
      hits.push(`${path}:${i + 1}`)
    })
  }
  return hits
}

const here = dirname(fileURLToPath(import.meta.url))
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invoked) {
  const root = dirname(here)
  const hits = find(root)
  if (hits.length) {
    console.error(hits.join('\n'))
    process.exit(1)
  }
}
