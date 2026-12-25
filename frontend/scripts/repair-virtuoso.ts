const REPAIRS = [
  ['return _o(a, [p, ...R]);', 'return _o(et(c), [p, ...R]);'],
  ['(a -= yn(-a, R)), N(i, a);', '(a -= yn(-a, R)), N(e, !0), N(i, a), N(e, !1);'],
  ['        k((S) => ({ top: -S }))\n', '        k((S) => ({ top: -S, cut: !0 }))\n'],
  ['v(Re(v(n, vt(!0)), v(n, vt(!1), xn(200))), ot()),', 'v(Re(v(n, M((c) => !c.cut), vt(!0)), v(n, M((c) => !c.cut), vt(!1), xn(200))), ot()),'],
  ['  const g = y(re);\n', '  const g = y(re);\n  let away = 0, onlyCut = !1;\n  X(n, (c) => {\n    c.cut && (away += c.top);\n  });\n'],
  [
    '(c, C) => et(m) ? { direction: c.direction, prevScrollTop: C } : { direction: C < c.prevScrollTop ? de : re, prevScrollTop: C },',
    `(c, C) => {
          const by = C - c.prevScrollTop - away;
          onlyCut = away !== 0 && Math.abs(by) < 1.01, away = 0;
          return { direction: onlyCut ? et(g) : et(m) ? c.direction : by < 0 ? de : re, prevScrollTop: C };
        },`
  ],
  ['z(v(o, Mt(50), vt(Yo)), g);', 'z(v(o, M(() => !onlyCut), Mt(50), vt(Yo)), g);']
] as const;

export const repairVirtuoso = (source: string): string =>
  REPAIRS.reduce((text, [was, now]) => {
    if (text.split(was).length !== 2) throw new Error(`react-virtuoso changed: this line is not there exactly once: ${was.trim()}`);
    return text.replace(was, () => now);
  }, source);
