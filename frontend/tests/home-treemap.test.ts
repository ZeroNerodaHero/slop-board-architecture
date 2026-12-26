import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { bigTiles, COUNT_CH, fit, fitUnder, floor, grouped, keptTiles, label, NAME_WHOLE, PHONE, PHONE_GAP, PHONE_HEIGHT, PHONE_ROOMY, PHONE_TILE_GAP, slugSize, TAP, wide } = await import('../src/app/home/treemap.ts')

const { compactCount } = await import('../src/utils/count.ts')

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

const today = [
  { ...board('meta', 0), category: 'misc' },
  { ...board('random', 6), category: 'misc' },
  { ...board('tech', 2), category: 'interests' },
  { ...board('games', 0), category: 'video games' },
  { ...board('auto', 0), category: 'interests' },
  { ...board('anime', 0), category: 'japanese culture' },
  { ...board('music', 0), category: 'interests' },
  { ...board('soc', 0), category: 'other' },
  { ...board('ai', 1), category: '' }
]
const picked = [['random', 'misc', 42], ['pol', 'misc', 11], ['meta', 'misc', 2], ['tech', 'interests', 18], ['music', 'interests', 7], ['fit', 'interests', 3], ['ai', 'other', 14], ['anime', 'japanese culture', 12], ['games', 'video games', 9]].map(
  ([slug, category, threads]) => ({ ...board(String(slug), Number(threads)), category: String(category) })
)

test('a busier board in a category has the bigger phone tile, and only boards with threads show a picture', () => {
  for (const boards of [today, picked]) {
    for (let w = 300; w <= 747; w += 3) {
      const laid = fit(grouped(boards), w + PHONE_GAP, PHONE)
      const big = bigTiles(laid.groups)
      for (const group of laid.groups) {
        for (const a of group.boards) for (const b of group.boards) if (a.item.threads > b.item.threads) assert.ok(a.w * a.h > b.w * b.h, `${a.item.slug} and ${b.item.slug} at ${w}px`)
      }
      assert.ok(big.has(boards === today ? 'random' : 'tech'), `${w}px`)
      for (const one of boards) if (!one.threads) assert.ok(!big.has(one.slug), `${one.slug} at ${w}px`)
    }
  }
})

const count = (threads: Record<string, number>) => today.map((one) => ({ ...one, threads: threads[one.slug] ?? 0 }))

const TEXTS = [100, 110, 125]

function phoneFaults(boards: typeof today, screen: number, text = 100): string[] {
  const { groups } = fit(grouped(boards), screen - text / 5 + PHONE_GAP, PHONE)
  const boxes = groups.flatMap((group) => group.boards)
  const big = bigTiles(groups)
  const area = (box: { w: number; h: number }) => (box.w - PHONE_TILE_GAP) * (box.h - PHONE_TILE_GAP)
  const most = Math.max(...boards.map((one) => one.threads))
  const told = () => `at ${screen}px and text ${text} of ${boards.map((one) => `${one.slug} ${one.threads}`).join(', ')}`
  const faults = boxes.length === boards.length ? [] : [`a board is missing ${told()}`]
  for (const box of boxes) {
    const { slug, threads } = box.item
    if (threads && boxes.some((other) => other.item.threads * 2 <= threads && area(other) > area(box))) faults.push(`${slug} is too small ${told()}`)
    if (threads && threads === most && !big.has(slug)) faults.push(`${slug} has no big number ${told()}`)
    if (box.w < PHONE.wide(box.item) || box.h < PHONE.tap) faults.push(`${slug} is cramped ${told()}`)
    const w = box.w - PHONE_TILE_GAP
    if ((slug.length + 2) * COUNT_CH * slugSize(w, slug) > w - (slugSize(w, slug) === 10 ? 7 : 15)) faults.push(`${slug} is cut ${told()}`)
    if (compactCount(threads).length * COUNT_CH * (big.has(slug) ? 20 : 16) > w - 16) faults.push(`${slug} has no room for its number ${told()}`)
  }
  for (const group of groups) if (group.w - 17 < (boards.length > PHONE_ROOMY ? Math.min(group.name.length, NAME_WHOLE) : group.name.length) * COUNT_CH * 10) faults.push(`${group.name} is cut ${told()}`)
  return faults
}

const SCREENS = [320, 360, 375, 390, 414, 430]

test('the busiest boards have the biggest phone tiles and the big number, over 1000 random counts a width, range and text size', () => {
  let seed = 23
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const upTo = (top: number) => Math.floor(next() * (top + 1))
  const ranges = [
    () => today.map((one) => ({ ...one, threads: one.threads + upTo(3) })),
    () => today.map((one) => ({ ...one, threads: one.threads + upTo(7) })),
    () => today.map((one) => ({ ...one, threads: upTo(40) })),
    () => {
      const loud = upTo(today.length - 1)
      return today.map((one, at) => ({ ...one, threads: at === loud ? 500 : upTo(3) }))
    }
  ]
  for (const text of [100, 125]) for (const screen of SCREENS) for (const range of ranges) for (let round = 0; round < 1000; round++) assert.deepEqual(phoneFaults(range(), screen, text), [])
})

test('the same holds for 1 to 30 boards and at every width between', () => {
  let seed = 31
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let round = 0; round < 111; round++) {
    const boards = Array.from({ length: 1 + (round % 30) }, (_, at) => ({ ...board(`${'boards'.slice(0, 1 + (at % 6))}${at}`, Math.floor(next() ** 4 * [10, 200, 20000][round % 3]!)), category: kinds[Math.floor(next() * kinds.length)]! }))
    assert.deepEqual(phoneFaults(boards, 320 + round, TEXTS[Math.floor(round / 30) % 3]), [])
  }
})

test('two busiest boards alone in their categories are big, tied or not', () => {
  for (const screen of SCREENS) {
    assert.deepEqual(phoneFaults(count({ meta: 20, random: 20, tech: 13, games: 33, auto: 4, anime: 33, music: 30, ai: 26 }), screen), [])
    assert.deepEqual(phoneFaults(count({ random: 7, games: 7, tech: 2, ai: 1 }), screen), [])
  }
})

test('no name is cut at any width or larger text', () => {
  const live = count({ random: 6, tech: 2, ai: 1 })
  for (const text of TEXTS) for (let screen = 320; screen <= 430; screen++) for (const boards of [live, picked]) assert.deepEqual(phoneFaults(boards, screen, text), [])
})

test('the phone tiles keep the side space the layout counts on at every text size', () => {
  const page = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(page, /size === 10 \? 'left-\[4px\] right-px' : 'left-\[7px\] right-\[6px\]'/)
  assert.match(page, /px-\[2px\] pb-\[2px\]/)
  assert.match(page, /shrink-0 truncate pl-\[5px\] pr-\[2px\]/)
})

test('the phone map shows every category name of nine boards in full', () => {
  for (const boards of [today, picked]) {
    for (let w = 300; w <= 410; w++) {
      for (const group of fit(grouped(boards), w + PHONE_GAP, PHONE).groups) assert.ok(group.w - 17 >= group.name.length * COUNT_CH * 10, `${group.name} at ${w}px`)
    }
  }
})

test('nine boards take the map the pick drew, and twenty make it grow', () => {
  const nine = count({ tech: 5, random: 6, ai: 2 })
  assert.equal(fit(grouped(nine), 370 + PHONE_GAP, PHONE).h, PHONE_HEIGHT + PHONE_GAP)
  const more = Array.from({ length: 11 }, (_, at) => ({ ...board(`more${at}`, at % 4), category: kinds[at % 5]! }))
  assert.ok(fit(grouped([...nine, ...more]), 370 + PHONE_GAP, PHONE).h > PHONE_HEIGHT + PHONE_GAP)
})

test('a long address is written smaller on a narrow phone tile', () => {
  assert.equal(slugSize(200, 'random'), 13)
  assert.equal(slugSize(86, 'random-x'), 11)
  assert.equal(slugSize(70, 'random-x'), 10)
})

test('the desktop map draws the same rectangles as before the phone frame changed', () => {
  let seed = 7
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const hash = createHash('sha256')
  for (let round = 0; round < 100; round++) {
    const boards = names.slice(0, Math.floor(next() * (names.length + 1))).map((slug) => ({ ...board(slug, Math.floor(next() ** 4 * [10, 200, 20000][round % 3]!)), category: kinds[Math.floor(next() * kinds.length)] }))
    for (const w of [240, 296, 358, 400, 672]) {
      const laid = fit(grouped(boards), w)
      const box = (r: { x: number; y: number; w: number; h: number }) => [r.x, r.y, r.w, r.h].map((side) => side.toFixed(3)).join()
      hash.update(`${laid.h}|${laid.groups.map((group) => `${group.name}:${box(group)}:${group.boards.map((tile) => `${tile.item.slug}:${box(tile)}`).join(';')}`).join('|')}\n`)
    }
  }
  assert.equal(hash.digest('hex'), '6a62bafacf60600048821fc094a37ea0244855ef025c96b71350e1292484e154')
})

test('new thread counts keep every tile in place, a changed set of boards does not', () => {
  const held = names.map((slug, at) => ({ ...board(slug, at), category: kinds[at % 5] }))
  const counted = held.map((item) => ({ ...item, threads: item.threads + 40 }))
  assert.equal(keptTiles(held, counted), held)
  assert.equal(keptTiles(held, [...counted].reverse()), held)
  const more = [...counted, board('new', 1)]
  assert.equal(keptTiles(held, more), more)
  const fewer = counted.slice(1)
  assert.equal(keptTiles(held, fewer), fewer)
  const swapped = [...fewer, board('new', 1)]
  assert.equal(keptTiles(held, swapped), swapped)
})

test('the phone map goes lower when the screen has less room, with every tile a tap big and a picture left', () => {
  const nine = count({ tech: 5, random: 7, ai: 2 })
  for (const w of [300, 340, 355, 370, 410]) {
    for (let room = 290; room <= 560; room += 9) {
      const laid = fitUnder(grouped(nine), w + PHONE_GAP, room + PHONE_GAP)
      const told = `${w}px wide with ${room}px`
      assert.ok(laid && laid.h <= room + PHONE_GAP, told)
      const boxes = laid.groups.flatMap((group) => group.boards)
      assert.equal(boxes.length, nine.length, told)
      assert.ok(bigTiles(laid.groups).has('random'), told)
      for (const box of boxes) assert.ok(box.w >= PHONE.wide(box.item) && box.h >= PHONE.tap, `${box.item.slug} ${told}`)
      for (const group of laid.groups) assert.ok(group.w - 17 >= group.name.length * COUNT_CH * 10 && group.y + group.h <= laid.h + 0.5, `${group.name} ${told}`)
    }
  }
})

test('a phone map with room enough is the one drawn before, and one with far too little is none', () => {
  const nine = count({ tech: 5, random: 7, ai: 2 })
  assert.deepEqual(fitUnder(grouped(nine), 370 + PHONE_GAP, 621 + PHONE_GAP), fit(grouped(nine), 370 + PHONE_GAP, PHONE))
  assert.equal(fitUnder(grouped(nine), 548 + PHONE_GAP, 97 + PHONE_GAP), null)
})
