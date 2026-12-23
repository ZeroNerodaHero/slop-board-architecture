import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { COUNT_CH, fit, floor, grouped, label, PHONE, PHONE_GAP, PHONE_TILE_GAP, phoneTile, TAP, wide } = await import('../src/app/home/treemap.ts')

const board = (slug: string, threads: number) => ({ slug, title: slug, hue: 0, slots: 0, threads, posts: 0, images: 0, archived: 0 })

const groups = [
  { name: 'japanese culture', boards: [board('anime', 72)] },
  { name: 'video games', boards: [board('games', 48)] },
  { name: 'interests', boards: [board('tech', 41), board('auto', 14), board('music', 26)] },
  { name: 'other', boards: [board('soc', 6)] },
  { name: 'misc', boards: [board('meta', 4), board('random', 68)] }
]

test('the board map fits its column and every block stays tappable', () => {
  for (const w of [296, 328, 358, 400, 480, 672]) {
    const laid = fit(groups, w)
    assert.ok(laid.h >= floor(w))
    for (const group of laid.groups) {
      assert.ok(group.x >= 0 && group.x + group.w <= w + 0.5)
      assert.ok(group.y >= 0 && group.y + group.h <= laid.h + 0.5)
      for (const box of group.boards) {
        assert.ok(box.h >= TAP, `${box.item.slug} at ${w}px is ${box.h}px tall`)
        assert.ok(box.w >= wide(box.item), `${box.item.slug} at ${w}px is ${box.w}px wide`)
      }
    }
  }
})

test('every block label fits inside its block', () => {
  for (const w of [296, 328, 358, 400, 480, 672]) {
    for (const group of fit(groups, w).groups) {
      for (const box of group.boards) {
        const tag = label(box.w, box.h, box.item.slug, box.item.threads)
        const slug = (box.item.slug.length + 2) * COUNT_CH * tag.slug
        assert.ok(tag.pad >= 6 && tag.pad <= 12)
        assert.ok(tag.pad + slug <= box.w, `${box.item.slug} at ${w}px`)
        assert.ok(tag.number > 0, `${box.item.slug} at ${w}px has no count`)
        if (!tag.short) assert.ok(10 + tag.number + (tag.unit ? 14 : 0) + 6 + tag.slug + 11 <= box.h, `${box.item.slug} at ${w}px`)
      }
    }
  }
})

test('the count is the big number top right, short blocks go one line', () => {
  assert.deepEqual(label(185, 96, 'tech', 1), { short: false, pad: 12, slug: 13, number: 30, count: '1', unit: 'thread' })
  assert.equal(label(185, 148, 'music', 27).number, 40)
  assert.equal(label(120, 80, 'soc', 9).number, 22)
  assert.equal(label(90, 182, 'random', 64).unit, null)
  assert.equal(label(90, 182, 'random', 64).number, 24)
  const short = label(178, 47, 'auto', 0)
  assert.equal(short.short, true)
  assert.equal(short.unit, 'threads')
  assert.equal(label(185, 148, 'tech', 12345).count, '12.3k')
})

test('the board map keeps the height it had before the boards loaded', () => {
  for (let w = 280; w <= 800; w += 2) assert.equal(fit(groups, w).h, floor(w), `${w}px`)
})

test('the board map is 5:3 on wide columns and taller on narrow ones', () => {
  assert.equal(floor(400), 240)
  assert.equal(floor(800), 480)
  assert.ok(floor(330) / 330 > 0.8)
})

const live = [
  { ...board('meta', 0), category: 'misc' },
  { ...board('random', 2), category: 'misc' },
  { ...board('tech', 0), category: 'interests' },
  { ...board('games', 0), category: 'video games' },
  { ...board('auto', 0), category: 'interests' },
  { ...board('anime', 0), category: 'japanese culture' },
  { ...board('music', 0), category: 'interests' },
  { ...board('soc', 0), category: 'other' }
]

const placed = (boards: typeof live, w: number) =>
  new Map(fit(grouped(boards), w).groups.flatMap((group) => group.boards.map((box) => [box.item.slug, { group: group.name, box }] as const)))

test('a new board with no category shows on the map under other', () => {
  const boards = [...live, board('ai', 0)]
  assert.deepEqual(grouped(boards).find((group) => group.name === 'other')?.boards.map((b) => b.slug), ['soc', 'ai'])
  for (let w = 280; w <= 800; w += 2) {
    const where = placed(boards, w)
    assert.equal(where.size, boards.length, `${w}px`)
    assert.equal(where.get('ai')?.group, 'other', `${w}px`)
    const box = where.get('ai')!.box
    assert.ok(box.w > 0 && box.h > 0, `${w}px`)
  }
  assert.equal(grouped([{ ...board('ai', 0), category: '  ' }])[0]?.name, 'other')
})

test('a board given a category shows in that group', () => {
  for (const [category, mates] of [['interests', ['tech', 'auto', 'music', 'ai']], ['ai shit', ['ai']]] as const) {
    const boards = [...live, { ...board('ai', 3), category }]
    assert.deepEqual(grouped(boards).find((group) => group.name === category)?.boards.map((b) => b.slug), mates)
    for (const w of [296, 358, 390, 480, 672]) {
      const where = placed(boards, w)
      assert.equal(where.size, boards.length, `${w}px`)
      assert.equal(where.get('ai')?.group, category, `${w}px`)
    }
  }
})

test('the map groups boards by their category, not a list in code', () => {
  assert.deepEqual(
    grouped(live).map((group) => group.name),
    ['misc', 'interests', 'video games', 'japanese culture', 'other']
  )
  const side = readFileSync(new URL('../src/app/home/side.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(side, /GROUPS|slugs: \[/)
})

test('the home boards have no old list and no category chips', () => {
  const side = readFileSync(new URL('../src/app/home/side.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(side, /BoardList|<dl className="divide-y|setCat|340px/)
})

test('the stats sit under the map as a fixed-height ledger whose numbers never cut', () => {
  const side = readFileSync(new URL('../src/app/home/side.tsx', import.meta.url), 'utf8')
  const home = readFileSync(new URL('../src/app/home/HomePage.tsx', import.meta.url), 'utf8')
  assert.match(home, /<BoardCats \/>\s*<BoardLedger \/>\s*<\/Part>/)
  assert.doesNotMatch(home, /HomeStats|heading="stats"/)
  assert.match(side, /h-\[122px\]/)
  assert.match(side, /whitespace-nowrap text-right font-code text-\[13px\] tabular-nums/)
  assert.doesNotMatch(side, /HERO|truncate font-code text-xl/)
})

const names = ['random', 'pol', 'meta', 'tech', 'music', 'fit', 'ai', 'anime', 'games', 'auto', 'soc', 'diy', 'lit', 'photography', 'mechanical-keys', 'x']
const kinds = ['misc', 'interests', 'japanese culture', 'video games', '']

test('every phone tile is a tap wide and tall at every phone width, whatever the counts', () => {
  let seed = 11
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let round = 0; round < 60; round++) {
    const boards = names.slice(0, 1 + Math.floor(next() * names.length)).map((slug) => ({ ...board(slug, Math.floor(next() ** 4 * [10, 200, 20000][round % 3]!)), category: kinds[Math.floor(next() * kinds.length)] }))
    for (const w of [300, 340, 370, 410, 747]) {
      const laid = fit(grouped(boards), w + PHONE_GAP, PHONE)
      const boxes = laid.groups.flatMap((group) => group.boards)
      assert.equal(boxes.length, boards.length)
      for (const box of boxes) {
        const wh = `${box.item.slug} ${box.item.threads} at ${w}px is ${box.w}x${box.h} of ${boards.length}`
        assert.ok(box.w - PHONE_TILE_GAP >= TAP && box.h - PHONE_TILE_GAP >= TAP, wh)
        assert.ok(box.w >= PHONE.wide(box.item) && box.h >= PHONE.tap, wh)
      }
    }
  }
})

test('a phone tile says threads and its latest words only when there is room', () => {
  assert.deepEqual(phoneTile(200, 160, 'random', 42), { big: true, slug: 13 })
  assert.equal(phoneTile(84, 95, 'music', 7).big, false)
  assert.equal(phoneTile(90, 120, 'random', 12345).big, false)
  assert.equal(phoneTile(80, 60, 'random-x', 1).slug, 11)
})
