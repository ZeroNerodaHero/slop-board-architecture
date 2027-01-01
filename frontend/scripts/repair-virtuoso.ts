import type { Plugin } from 'vite';

const REPAIRS = [
  ['return _o(a, [p, ...R]);', 'return _o(et(c), [p, ...R]);'],
  [
    '(a -= yn(-a, R)), N(i, a);',
    `(a -= yn(-a, R));
          const lands = et(e);
          lands ? (moved += a, late = shifted(late, a)) : (late = [], N(e, !0)), N(i, a), lands || N(e, !1);`
  ],
  [
    'const n = j(), o = j(), r = pt(o, 0), s = j(), i = j(), l = y(0), u = y([]),',
    `let late = [], moved = 0, moving = !1;
    const shifted = (ranges, by) => ranges.filter((a) => a.endIndex + by >= 0).map((a) => ({ ...a, endIndex: a.endIndex + by, startIndex: Math.max(0, a.startIndex + by) }));
    X(e, (a) => {
      a || late.length === 0 || queueMicrotask(() => N(n, late.splice(0)));
    });
    const n = j(), o = j(), r = pt(o, 0), s = j(), i = j(), l = y(0), u = y([]),`
  ],
  [
    'Re(n, x),',
    `Re(v(n, M((a) => {
          if (moving || !et(e)) return !0;
          return late.push(...shifted(a, moved)), !1;
        })), x),`
  ],
  ['N(e, !0), N(s, a + yn(a, p));', 'moved = (et(e) ? moved : 0) + a + yn(a, p), N(e, !0), moving = !0, N(s, a + yn(a, p)), moving = !1;'],
  [
    '        k((S) => ({ top: -S }))\n',
    `        D(t, i),
        M(([S, w, L]) => {
          const touch = navigator.maxTouchPoints > 0, waits = cr() && (L || !touch && turning());
          waits && touch && (cutWaits = !0);
          if (!busy) return !waits || (N(t, w + S), !1);
          owed -= S;
          if (waits) return kept += S, !1;
          const page = c;
          return page && (page.by -= S, page.offset = kept + owed), N(t, kept + owed), page === null;
        }),
        k(([S]) => ({ top: -S, cut: !0 }))
`
  ],
  ['v(Re(v(n, vt(!0)), v(n, vt(!1), xn(200))), ot()),', 'v(Re(v(n, M((c) => !c.cut), vt(!0)), v(n, M((c) => !c.cut), vt(!1), xn(200))), ot()),'],
  ['  const g = y(re);\n', '  const g = y(re);\n  const glide = y(!1);\n  z(v(glide, M((c) => c), calm(100, (still) => cutWaits && (fingers > 0 || still < 400))), glide);\n  let away = 0, own = 0, seat = 0, onlyCut = !1, lands = !1;\n  X(n, (c) => {\n    c.cut ? away += c.top : own = Math.max(own + c.top, -seat - away), lands ||= !!c.page;\n  });\n'],
  [
    '(c, C) => et(m) ? { direction: c.direction, prevScrollTop: C } : { direction: C < c.prevScrollTop ? de : re, prevScrollTop: C },',
    `(c, C) => {
          const by = C - c.prevScrollTop - away - own, mine = Math.abs(by) < 1.01, creeps = cutWaits && by !== 0 && !away && !own;
          C === c.prevScrollTop && away === 0 && own === 0 || (onlyCut = away !== 0 && own === 0 && mine), away = own = 0, seat = C, mine && !creeps || N(glide, !0);
          const page = lands;
          lands = !1;
          return { direction: page ? de : onlyCut ? et(g) : et(m) || mine ? c.direction : by < 0 ? de : re, prevScrollTop: C };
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
    `let fingers = 0, cutWaits = !1, wasAt = 0, rises = !1, wheeled = !1, turned = -1e3;
function turning() {
  return cr() && performance.now() - turned < 800;
}
function nearsCut(at, waits) {
  const rose = at < wasAt;
  return wasAt = at, rose && cutWaits && fingers === 0 && at - waits < 3000;
}
if (typeof window < "u" && window.addEventListener) {
  for (const type of ["touchstart", "touchend", "touchcancel"]) window.addEventListener(type, (e) => fingers = e.touches.length, { capture: !0, passive: !0 });
  window.addEventListener("wheel", (e) => (wheeled = e.deltaY < 0, turned = performance.now()), { capture: !0, passive: !0 });
  for (const type of ["pointerdown", "touchstart"]) window.addEventListener(type, () => wheeled = !1, { capture: !0, passive: !0 });
}
function told(el) {
  el.dispatchEvent(Object.assign(new Event("scroll"), { suppressFlushSync: !0 }));
}
function firmly(el, by) {
  const { overflowY } = el.style;
  el.style.overflowY = "hidden", el.scrollTop += by, void el.offsetHeight, el.style.overflowY = overflowY;
  told(el);
}
function lifted(el, by) {
  const { style } = el.querySelector("[data-testid=virtuoso-item-list]");
  by < 0 && el.scrollBy(0, by), style.marginTop = "0px", by > 0 && el.scrollBy(0, by);
  told(el);
}
function calm(t, held = () => !1) {
  return (e) => {
    let since = 0, left = 0, frame = 0;
    const look = () => {
      left -= 1, frame = left > 0 || performance.now() - since < t || held(performance.now() - since) ? requestAnimationFrame(look) : 0, frame || e(!1);
    };
    return () => {
      since = performance.now(), left = 4, frame ||= requestAnimationFrame(look);
    };
  };
}
function hold(el, items, lift, size) {
  if (el === null || cr() && navigator.maxTouchPoints) return;
  if (el.style.translate) el.style.translate = "";
  if (!rises || !wheeled || el.children.length !== items.length) return;
  const box = el.closest("[data-virtuoso-scroller]"), high = box.clientHeight, edge = box.scrollTop - lift + high;
  if (box.scrollHeight - box.scrollTop < high * 2) return;
  let off = 0;
  for (let i = 0; i + 1 < items.length && items[i + 1].offset < edge; i++) off += size(el.children[i], "offsetHeight") - items[i].size;
  if (off !== 0) el.style.translate = \`0 \${-off}px\`;
}
function xn(t) {`
  ],
  ['/iP(ad|od|hone)/i.test(navigator.userAgent) && /WebKit/i.test(navigator.userAgent)', '/WebKit/i.test(navigator.userAgent) && !/Chrom|Android/i.test(navigator.userAgent)'],
  ['g = _("horizontalDirection"), { callbackRef: x } = $n(\n    o,\n    m,', 'g = _("horizontalDirection"), { callbackRef: x, ref: drawn } = $n(\n    o,\n    m,'],
  ['  he(() => {\n    S(c);\n  }, [c, S]);\n  const w = _("EmptyPlaceholder")', '  he(() => {\n    S(c);\n  }, [c, S]), he(() => {\n    e || hold(drawn.current, n.items, c, m);\n  }, [n, c]);\n  const w = _("EmptyPlaceholder")'],
  ['    let c = null;\n    function C() {', '    let c = null, kept = 0, owed = 0, busy = !1, turn = 0;\n    cutWaits = rises = !1;\n    X(dt(u, o, b), ([S, w, L]) => {\n      rises = S === de && !w && !L;\n    });\n    function C() {'],
  ['const { offset: S } = c;', 'const { by: S } = c, end = ++turn;'],
  ['c = null, N(n, { top: S }), requestAnimationFrame(() => {\n        N(t, 0), N(b, !1);', 'c = null, wheeled ||= turning(), N(n, { top: S, page: !0 }), N(i, !1), requestAnimationFrame(() => {\n        c !== null || end !== turn || (busy = !1, N(t, kept), N(b, !1));'],
  [
    'c = { acknowledgeable: et(t) !== S, offset: S }, N(t, S), requestAnimationFrame(C);',
    `busy || (kept = et(t), owed = 0), busy = !0, owed += S;
        const page = c = { acknowledgeable: et(t) !== kept + owed, offset: kept + owed, by: S + (c === null ? 0 : c.by) };
        N(t, kept + owed), requestAnimationFrame(() => page === c && C());`
  ],
  ['L && cr() ? N(t, w - S) : x(-S);', '(L || turning()) && cr() ? N(t, w - S) : x(w - S);'],
  [
    'dt(pt(i, !1), t, b),\n        M(([S, w, L]) => !S && !L && w !== 0),',
    'dt(pt(i, !1), t, b, V(r)),\n        M(([S, w, L, W]) => (!S || !/iP(ad|od|hone)/i.test(navigator.userAgent) && Math.min(W, W - w) < 300 || nearsCut(W, w)) && !L && w !== 0),'
  ],
  [
    'S > 0 ? (N(n, { behavior: "auto", top: -S }), N(t, 0)) : (N(t, 0), N(n, { behavior: "auto", top: -S }));',
    'S > 0 ? (N(n, { behavior: "auto", top: -S, firm: cutWaits, lifts: et(t) !== 0 }), N(t, 0)) : (N(n, { behavior: "auto", top: -S, lifts: et(t) !== 0 }), N(t, 0));'
  ],
  ['      }), i.current.scrollBy(h);', '      });\n      i.current.steps?.();\n      const from = i.current.scrollTop;\n      h.firm ? firmly(i.current, h.top) : h.lifts ? lifted(i.current, h.top) : i.current.scrollBy(h), i.current.corrected = (i.current.corrected ?? 0) + i.current.scrollTop - from, (h.cut || h.page) && told(i.current);'],
  ['      const m = h.lastElementChild?.dataset.viewportType === "window";\n', '      h.steps?.();\n      const m = h.lastElementChild?.dataset.viewportType === "window";\n'],
  ['        Mt(1)\n      ),\n      x\n', `        Mt(1)
      ),
      () => {
        const settle = () => {
          if (et(t) === 0 || et(b)) return;
          const top = et(at);
          if (!cutWaits && Math.min(top, top - et(t)) >= 300 && (et(i) || turning())) return void (et(i) || requestAnimationFrame(settle));
          x(et(t)), cutWaits = !1;
        };
        cutWaits && et(i) ? requestAnimationFrame(settle) : settle();
      }
`],
  ['    const b = y([]), g = y(0), x = pt(', '    let drawn = [];\n    const b = y([]), g = y(0), x = pt('],
  [
    '            return be(zt, Rt, R, P, ct, q);',
    `            const stands = [Z, R, ct];
            if (zt.length > 0) drawn = stands;
            else if (stands.every((part, i) => part === drawn[i])) return null;
            return be(zt, Rt, R, P, ct, q);`
  ]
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
