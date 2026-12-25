import type { Plugin } from 'vite';

const REPAIRS = [
  ['return _o(a, [p, ...R]);', 'return _o(et(c), [p, ...R]);'],
  ['(a -= yn(-a, R)), N(i, a);', '(a -= yn(-a, R)), N(e, !0), late = [], N(i, a), N(e, !1);'],
  [
    'const n = j(), o = j(), r = pt(o, 0), s = j(), i = j(), l = y(0), u = y([]),',
    `let late = [], moved = 0, moving = !1;
    X(e, (a) => {
      a || late.length === 0 || queueMicrotask(() => N(n, late.splice(0)));
    });
    const n = j(), o = j(), r = pt(o, 0), s = j(), i = j(), l = y(0), u = y([]),`
  ],
  [
    'Re(n, x),',
    `Re(v(n, M((a) => {
          if (moving || !et(e)) return !0;
          return late.push(...a.map((p) => ({ ...p, endIndex: p.endIndex + moved, startIndex: p.startIndex + moved }))), !1;
        })), x),`
  ],
  ['N(e, !0), N(s, a + yn(a, p));', 'moved = (et(e) ? moved : 0) + a + yn(a, p), N(e, !0), moving = !0, N(s, a + yn(a, p)), moving = !1;'],
  ['        k((S) => ({ top: -S }))\n', '        k((S) => ({ top: -S, cut: !0 }))\n'],
  ['v(Re(v(n, vt(!0)), v(n, vt(!1), xn(200))), ot()),', 'v(Re(v(n, M((c) => !c.cut), vt(!0)), v(n, M((c) => !c.cut), vt(!1), xn(200))), ot()),'],
  ['  const g = y(re);\n', '  const g = y(re);\n  const glide = y(!1);\n  z(v(glide, M((c) => c), calm(100)), glide);\n  let away = 0, own = 0, seat = 0, onlyCut = !1;\n  X(n, (c) => {\n    c.cut ? away += c.top : own = Math.max(own + c.top, -seat - away);\n  });\n'],
  [
    '(c, C) => et(m) ? { direction: c.direction, prevScrollTop: C } : { direction: C < c.prevScrollTop ? de : re, prevScrollTop: C },',
    `(c, C) => {
          const by = C - c.prevScrollTop - away - own, mine = Math.abs(by) < 1.01;
          onlyCut = away !== 0 && own === 0 && mine, away = own = 0, seat = C, mine || N(glide, !0);
          return { direction: onlyCut ? et(g) : et(m) || mine ? c.direction : by < 0 ? de : re, prevScrollTop: C };
        },`
  ],
  [
    '{ deviation: t, deviationCommitted: e, scrollBy: n, scrollingInProgress: o, scrollTop: r },\n    { isAtBottom: s, isScrolling: i,',
    '{ deviation: t, deviationCommitted: e, scrollBy: n, scrollingInProgress: o, scrollTop: r, statefulScrollTop: at, viewportHeight: high },\n    { isAtBottom: s, glides: i,'
  ],
  ['    const g = Ct(\n      v(\n        f,\n        D(l),', '    const tall = pt(high, 0), g = Ct(\n      v(\n        f,\n        D(l),'],
  [
    '(p[0].originalIndex === 0 && S[0].originalIndex === 0 || (G = F - L, G !== 0 && B !== q && (G += B.jump, q = B)))',
    `(() => {
              const edge = et(at) - et(t) + et(tall), low = S.filter((c) => c.offset < edge).pop(), now = low && p.find((c) => c.originalIndex === low.originalIndex);
              G = now ? now.offset - low.offset : F - L, G !== 0 && B !== q && (G += B.jump, q = B);
            })()`
  ],
  ['z(v(o, Mt(50), vt(Yo)), g);', 'z(v(o, M(() => !onlyCut), calm(50), vt(Yo)), g);'],
  ['    isScrolling: h,\n', '    isScrolling: h,\n    glides: glide,\n'],
  [
    'function xn(t) {',
    `function calm(t) {
  return (e) => {
    let since = 0, left = 0, frame = 0;
    const look = () => {
      left -= 1, frame = left > 0 || performance.now() - since < t ? requestAnimationFrame(look) : 0, frame || e(!1);
    };
    return () => {
      since = performance.now(), left = 4, frame ||= requestAnimationFrame(look);
    };
  };
}
function xn(t) {`
  ],
  ['/iP(ad|od|hone)/i.test(navigator.userAgent) && /WebKit/i.test(navigator.userAgent)', '/WebKit/i.test(navigator.userAgent) && !/Chrom|Android/i.test(navigator.userAgent)'],
  ['    let c = null;\n    function C() {', '    let c = null, kept = 0, owed = 0, busy = !1, turn = 0;\n    function C() {'],
  ['const { offset: S } = c;', 'const { by: S } = c, end = ++turn;'],
  ['c = null, N(n, { top: S }), requestAnimationFrame(() => {\n        N(t, 0), N(b, !1);', 'c = null, N(n, { top: S }), N(i, !1), requestAnimationFrame(() => {\n        c !== null || end !== turn || (busy = !1, N(t, kept), N(b, !1));'],
  [
    'c = { acknowledgeable: et(t) !== S, offset: S }, N(t, S), requestAnimationFrame(C);',
    `busy || (kept = et(t), owed = 0), busy = !0, owed += S;
        const page = c = { acknowledgeable: et(t) !== kept + owed, offset: kept + owed, by: S + (c === null ? 0 : c.by) };
        N(t, kept + owed), requestAnimationFrame(() => page === c && C());`
  ],
  ['L && cr() ? N(t, w - S) : x(-S);', 'L && cr() ? N(t, w - S) : x(w - S);'],
  [
    'dt(pt(i, !1), t, b),\n        M(([S, w, L]) => !S && !L && w !== 0),',
    'dt(pt(i, !1), t, b, V(r)),\n        M(([S, w, L, W]) => (!S || !/iP(ad|od|hone)/i.test(navigator.userAgent) && Math.min(W, W - w) < 300) && !L && w !== 0),'
  ],
  ['        Mt(1)\n      ),\n      x\n', '        Mt(1)\n      ),\n      () => et(t) === 0 || et(b) || x(et(t))\n']
] as const;

export const repairVirtuoso = (source: string): string =>
  REPAIRS.reduce((text, [was, now]) => {
    if (text.split(was).length !== 2) throw new Error(`react-virtuoso changed: this line is not there exactly once: ${was.trim()}`);
    return text.replace(was, () => now);
  }, source);

export const repairedVirtuoso = () => {
  const repaired = new Set<string>();
  return {
    name: 'repaired-virtuoso',
    transform(code, id) {
      if (!/\/react-virtuoso\/dist\/index\.mjs(?:\?|$)/.test(id)) return null;
      repaired.add(id);
      return { code: repairVirtuoso(code), map: null };
    },
    generateBundle(_options, bundle) {
      const files = Object.values(bundle).flatMap((file) => (file.type === 'chunk' ? file.moduleIds : []));
      if (!files.some((id) => repaired.has(id))) throw new Error('react-virtuoso moved: the chat list repair reached no file in this build');
    }
  } satisfies Plugin;
};
