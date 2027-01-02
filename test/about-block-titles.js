const playwright = process.env.LIST ? null : require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const [PART, PARTS] = (process.env.PART || '1/1').split('/').map(Number);
if (!Number.isInteger(PART) || !(PART >= 1 && PART <= PARTS)) throw new Error(`no part "${process.env.PART}", the first of two is 1/2`);
const VIEWS = {
  phone: { width: 390, height: 844, touch: true, size: 100 },
  'turned phone': { width: 740, height: 360, touch: true, size: 100 },
  'turned phone at 125': { width: 740, height: 360, touch: true, size: 125 },
  tablet: { width: 1024, height: 768, touch: true, size: 100 },
  'tablet at 80': { width: 1024, height: 768, touch: true, size: 80 },
  'narrow tablet at 80': { width: 768, height: 1024, touch: true, size: 80 },
  'tablet at 125': { width: 1024, height: 768, touch: true, size: 125 },
  'computer at 80': { width: 1280, height: 800, touch: false, size: 80 },
  'small tablet': { width: 800, height: 1000, touch: true, size: 100 },
  'small tablet at 125': { width: 800, height: 1000, touch: true, size: 125 },
  'small tablet at 80': { width: 800, height: 1000, touch: true, size: 80 },
  'small computer': { width: 1060, height: 900, touch: false, size: 100 },
  computer: { width: 1280, height: 800, touch: false, size: 100, theme: 'light' },
  'computer at 125': { width: 1280, height: 800, touch: false, size: 125 },
  'computer at 110': { width: 1188, height: 800, touch: false, size: 110 },
  'wide computer': { width: 1920, height: 1000, touch: false, size: 100 }
};
const SMALLEST = 'small tablet at 125';
const ALL = Object.keys(VIEWS).filter((view) => ![SMALLEST, 'small tablet', 'small tablet at 80', 'computer at 125', 'computer at 110', 'wide computer'].includes(view));
const WORD = 'extraordinarilylongottersong';
const SHORT = 'a song of otters';
const LINK = 'https://example.com/';
const SONG = 'the moss by the river in may';
const ODD = ['otter'.repeat(8), `${LINK}otters-and-moss`, 'moss-covered-riverbank', 'かわうそが川で泳いでいる', '🦦🌿🦦🌿🦦🌿'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
};
const block = (id, more) => ({
  id: id.padEnd(11, '0'), kind: 'text', col: 1, row: 1, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', file: 0, bg: 0, ...more
});
const kindsOf = (title) => ({
  socials: { kind: 'socials', title },
  sound: { kind: 'sound', title, file: 8 },
  painted: { kind: 'sound', title, file: 8, fill: 'accent', accent: '#ff8800' },
  bare: { kind: 'sound', title, file: 8, fill: 'none', font: 'display' },
  clip: { kind: 'clip', title, file: 9 },
  panel: { kind: 'panel', title, md: 'moss' },
  header: { kind: 'panel', title, md: 'moss', fill: 'accent' },
  divider: { kind: 'divider', title },
  quote: { kind: 'quote', md: 'moss', sub: title }
});
const buttonsOf = (title) => ({
  label: { kind: 'panel', title: 'a', md: 'moss', label: title, link: LINK },
  address: { kind: 'panel', title: 'a', md: 'moss', href: `${LINK}${title}` }
});
const labelledOf = (title) => ({
  rows: { kind: 'buttons', items: [{ file: 0, label: title, href: LINK }, { file: 0, label: SONG, href: '' }, { file: 0, label: 'elm', href: LINK }] }
});
const laid = (kinds, widths) =>
  Object.entries(kinds).flatMap(([name, more], i) => widths.map((w, j) => block(`${name}${w}`, { ...more, w, row: 1 + Math.floor(i / 2) * 5, col: 1 + (i % 2) * 8 + widths.slice(0, j).reduce((a, b) => a + b, 0) })));
const TITLED = laid(kindsOf(WORD), [1, 2, 3]);
const BUTTONS = laid(buttonsOf(WORD), [1, 2, 3]);
const STRANGE = ODD.flatMap((title, i) => laid({ [`odd${i}x`]: { kind: 'sound', title, file: 8 } }, [1, 2, 3]).map((b) => ({ ...b, row: 1 + i * 5 })));
const FITTING = laid(kindsOf(SHORT), [2, 6]);
const DAYS = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'];
const SCHEDULES = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => laid({ [`${font}days`]: { kind: 'schedule', font, fill: ['card', 'accent', 'none', 'card'][i], h: 8, days: DAYS.map((d) => `moss ${d}`) } }, [1, 2, 3, 4, 6]).map((b) => ({ ...b, row: 1 + i * 9 })));
const tilesFor = (n) => Array.from({ length: n }, (_, i) => ({ file: 0, label: [SHORT, 'moss', WORD][i % 3], href: i % 2 ? '' : LINK }));
const galleries = (counts, widths) => counts.flatMap((n, i) => laid({ [`tiles${n}x`]: { kind: 'gallery', items: tilesFor(n) } }, widths).map((b) => ({ ...b, row: 1 + i * 5 })));
const NARROW = galleries([1, 3, 12], [1, 2, 3]);
const BARE = laid({ bare: { kind: 'gallery', fill: 'none', items: ['otter', 'moss', SHORT, 'ann', WORD].map((label) => ({ file: 0, label, href: LINK })) } }, [1, 2, 3, 6]);
const ROOMY = galleries([12], [6, 9]);
const PAINTS = { plain: {}, orange: { fill: 'accent', accent: '#ff8800' }, blue: { fill: 'accent' }, picture: { fill: 'image', bg: 7 } };
const PAINTED = Object.entries(PAINTS).flatMap(([name, more], i) => laid({ [name]: { kind: 'schedule', days: DAYS, h: 8, ...more } }, [1, 2, 3, 4, 6]).map((b) => ({ ...b, row: 1 + i * 9 })));
const ROWS = laid(labelledOf(WORD), [1, 2, 3]);
const ICONS = [WORD, 'elm'].flatMap((label, i) => laid({ ...buttonsOf(label), ...labelledOf(label) }, [1, 2, 3]).map((b) => ({ ...b, id: `${i}${b.id.slice(0, 10)}`, row: b.row + i * 10 })));
const TAPPED = [...BUTTONS, ...ROWS.map((b) => ({ ...b, row: 6 }))];
const QUOTE = { kind: 'quote', md: WORD, sub: WORD };
const QUOTES = [...laid({ quote: QUOTE }, [1, 2, 3]), block('bare', { ...QUOTE, fill: 'none', w: 1, col: 9 })];
const EDGE = 'WWWWMMMMmmmm';
const TABLETS = [768, 800, 820, 834, 912, 1024, 1180, 1366];
const LARGER = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['{2xl|W} moss', '{xl|W} {2xl|il}', '{2xl|elm {xs|W} W}', '## W {2xl|W} il'].map((md, j) => block(`${font}lrg${j}`, { ...QUOTE, md, sub: 'elm', font, fill: ['card', 'accent', 'none', 'card'][i], accent: i === 1 ? '#ff8800' : '', w: 1, h: 14, col: 1 + i * 4 + j })));
const across = (mds, more = {}) => ['card', 'accent', 'none'].flatMap((fill, i) => mds.map((md, j) => block(`x${i}${j}${more.font ?? ''}`, { ...QUOTE, md, sub: 'elm', fill, accent: fill === 'accent' ? '#ff8800' : '', w: 1, h: 14, row: 1 + i * 14, col: 1 + j, ...more })));
const STEPPED = across(['{2xl|W} moss', '{xl|W} Wm {2xl|il}', 'Wm {lg|M} elm', 'elm\n\n{2xl|@} moss']);
const INSET = across(['- Wm moss\n- elm', '> Wm moss', '1. Wm\n2. elm', '- elm\n  - Wm', 'moss\n\n- {2xl|W} elm']);
const BROAD = 'mmmmwwwwmmmmwwww';
const BROAD_QUOTES = laid({ card: { ...QUOTE, md: BROAD, sub: BROAD }, painted: { ...QUOTE, md: BROAD, sub: BROAD, fill: 'accent', accent: '#ff8800' }, bare: { ...QUOTE, md: BROAD, sub: BROAD, fill: 'none' } }, [1, 2]);
const EDGED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => laid({ [`${font}card`]: { ...QUOTE, md: EDGE, sub: EDGE, font }, [`${font}paint`]: { ...QUOTE, md: EDGE, sub: EDGE, font, fill: 'accent', accent: '#ff8800' }, [`${font}bare`]: { ...QUOTE, md: EDGE, sub: EDGE, font, fill: 'none' } }, [1]).map((b, j) => ({ ...b, row: 1, col: 1 + i * 3 + j })));
const EDGED_WIDE = EDGED.map((b, j) => ({ ...b, col: 1 + (j % 8), row: 1 + Math.floor(j / 8) * b.h }));
const JOINT = 'otterpuffotterpuffotter';
const LOOSE_JOINTS = 'an otter off the mossy cliff';
const jointsOf = (md, more = {}) => laid({
  quote: { kind: 'quote', md, sub: md, ...more },
  bare: { kind: 'quote', md, sub: md, fill: 'none', ...more },
  text: { kind: 'text', md, fill: 'none', ...more },
  panel: { kind: 'panel', title: 'a', md, fill: 'none', ...more },
  day: { kind: 'schedule', md, fill: 'none', ...more }
}, [1, 2]).map((b) => ({ ...b, h: 8, row: 1 + (b.row - 1) * 2 }));
const JOINTS = jointsOf(JOINT);
const WHOLES = jointsOf(LOOSE_JOINTS).map((b) => ({ ...b, w: 6, col: b.col > 8 ? 9 : 1 })).filter((b, i, all) => all.findIndex((one) => one.col === b.col && one.row === b.row) === i);
const WIDE = 'Wow @mW moss';
const WARM = 'warm moss';
const PAIRS = ['figfinfigfinfigfinfig', 'flowflagflowflagflow', '-->-->-->-->-->-->', '<-<--<---<-><-<--<---'].flatMap((md, i) =>
  [{ kind: 'quote', md, sub: md }, { kind: 'quote', md, sub: md, font: 'serif' }, { kind: 'text', md, fill: 'none' }, { kind: 'text', md, fill: 'none', font: 'serif' }].map((b, j) => block(`pair${i}${j}`, { ...b, w: 1, h: 10, row: 1 + i * 10, col: 1 + j * 2 }))
);
const FITTED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['off', 'otter', 'fit fly', 'puff'].map((md, j) => block(`fitted${i}${j}`, { kind: 'quote', md, sub: md, font, fill: 'none', w: 1, h: 6, row: 1 + (i >> 1) * 6, col: 1 + (i % 2) * 5 + j })));
const LETTERED = ['geist', 'mono', 'serif'].flatMap((font, i) => laid({ [`${font}text`]: { kind: 'panel', title: 'a', md: 'moss', label: WORD, link: LINK, font } }, [2, 3, 4]).map((b) => ({ ...b, row: 1, col: b.col + i * 10 })));
const HEADINGS = laid({ plain: { kind: 'heading', title: WORD, sub: SONG }, middle: { kind: 'heading', title: SONG, sub: WORD, align: 'center' } }, [3, 5]).concat(
  ['geist', 'mono', 'serif', 'display'].flatMap((font, i) =>
    laid({ [`${font}a`]: { kind: 'heading', title: WIDE, sub: SONG, font, fill: ['card', 'none'][i % 2], align: ['left', 'right', 'center'][i % 3] }, [`${font}b`]: { kind: 'heading', title: WORD, sub: WIDE, font, fill: ['none', 'accent'][i % 2] } }, [1, 2, 3]).map((b) => ({ ...b, row: b.row + 5 + i * 5 }))
  )
);
const LABELS = laid({ label: { kind: 'panel', title: 'a', md: 'moss', label: WORD }, link: { kind: 'panel', title: 'a', md: 'moss', label: WORD, link: LINK } }, [1, 2, 3]);
const STEPS = [...['geist', 'mono', 'serif', 'display'].map((font) => ({ kind: 'panel', title: 'a', md: 'moss', label: WORD, link: LINK, font })), { kind: 'quote', md: SONG, sub: 'moss' }].flatMap((more, i) => [4, 5].map((w, j) => block(`step${i}${w}`, { ...more, w, h: 12, row: 1 + i * 12, col: 1 + j * 5 })));
const SHAPED = [...TAPPED, ...LABELS.map((b) => ({ ...b, id: `s${b.id.slice(0, 10)}`, row: 11 })), block('sroomy', { kind: 'panel', title: 'a', md: 'moss', label: 'elm', link: LINK, w: 6, row: 16 })];
const ROOMS = [
  ...laid(labelledOf(SONG), [2, 3]),
  ...laid({ label: { kind: 'panel', title: 'a', md: 'moss', label: SONG, link: LINK, href: LINK }, quote: { kind: 'quote', md: SONG, sub: 'moss' }, bare: { kind: 'quote', md: SONG, sub: 'moss', fill: 'none' } }, [1, 2, 3]).map((b) => ({ ...b, row: b.row + 6 })),
  ...laid(labelledOf(SONG), [1]).map((b) => ({ ...b, col: 9 }))
];
const SMALL = ROOMS.map((b) => ({ ...b, col: Math.min(b.col, b.col > 8 ? 5 + (b.col - 9) : b.col), w: 1 })).filter((b, i, all) => all.findIndex((one) => one.col === b.col && one.row === b.row) === i);
const HEADERS = [block('header', { kind: 'panel', title: 'OTTER SONGS', md: 'moss\n\nfern', fill: 'accent', w: 3, h: 2 })];
const SIGNS = ['', '#003300', '#ffee88'].flatMap((ink, i) => [{ kind: 'clip', title: 'moss', file: 9 }, { kind: 'image', title: 'moss', file: 9, video: true }].flatMap((one, j) => [{}, { fill: 'accent', accent: '#ff8800' }].map((paint, k) => block(`sign${i}${j}${k}`, { ...one, ...paint, ink, w: 4, h: 6, col: 1 + (j * 2 + k) * 4, row: 1 + i * 7 }))));
const CLIP = 22;
const LENGTHS = SIGNS.map((b) => ({ ...b, id: b.id.replace('sign', 'long'), file: CLIP }));
const TWELVE_SECONDS = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAPwEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggPa7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiEDHcAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYhQjgibMMu0p5yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhDuaygDgkLCBILqBEpqBAlWwhFW5gQESVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjIuMTIuMTAyc3PWY8CLY8WIUI4ImzDLtKdnyKFFo4dFTkNPREVSRIeUTGF2YzYyLjI4LjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjEyLjAwMDAwMDAwMAAfQ7Z1QRzngQCju4EAAIAQAwCdASogABIAAEcIhYWImYSIAgICdaoD+AP4AghZIaTQ/vnnA/9lXwmR/7Vf/3T0hA0f8lAAo6qBA+gA0QEAARAQABgAHlf0DAA1BwD++ecD/2VfCZH/tV//dPSEDR/yUACjqoEH0ADRAQABEBAAGAAeV/QMADUHAP755wP/ZV8Jkf+1X/909IQNH/JQAKOqgQu4ANEBAAEQEAAYAB5X9AwANQcA/vnnA/9lXwmR/7Vf/3T0hA0f8lAAo6qBD6AA0QEAARAQABgAHlf0DAA1BwD++ecD/2VfCZH/tV//dPSEDR/yUACjqoETiADRAQABEBAAGAAeV/QMADUHAP755wP/ZV8Jkf+1X/909IQNH/JQAB9DtnVBDOeCF3CjqoEAAADRAQABEBAAGAAeV/QMADUHAP755wP/ZV8Jkf+1X/909IQNH/JQAKOqgQPoANEBAAEQEBRgAHlf0DAA1BwA/vnnA/9lXwmR/7Vf/3T0hA0f8lAAo6qBB9AA0QEAARAQABgAHlf0DAA1BwD++ecD/2VfCZH/tV//dPSEDR/yUACjqoELuADRAQABEBAAGAAeV/QMADUHAP755wP/ZV8Jkf+1X/909IQNH/JQAKOqgQ+gANEBAAEQEAAYAB5X9AwANQcA/vnnA/9lXwmR/7Vf/3T0hA0f8lAAo6qBE4gA0QEAARAQABgAHlf0DAA1BwD++ecD/2VfCZH/tV//dPSEDR/yUAAcU7trkbuPs4EAt4r3gQHxggGm8IED', 'base64');
const TUNE = 21;
const CONTROLS = {
  buttons: { kind: 'buttons', items: [LINK, LINK, ''].map((href, i) => ({ file: 0, label: `otter ${i + 1}`, href })) },
  socials: { kind: 'socials', title: 'moss' },
  stats: { kind: 'stats', socials: true },
  song: { kind: 'sound', title: 'moss', file: TUNE },
  broken: { kind: 'sound', title: 'moss', file: 8 }
};
const WARES = Object.entries(PAINTS).flatMap(([name, more], i) => Object.entries(CONTROLS).map(([kind, one], j) => block(`${name}${kind}`, { ...one, ...more, w: 3, h: 5, col: 1 + j * 3, row: 1 + i * 6 })));
const EVERY = {
  heading: { kind: 'heading', title: 'moss', sub: 'elm' },
  text: { kind: 'text', md: `moss [elm](${LINK})` },
  panel: { kind: 'panel', title: 'moss', md: 'elm', href: LINK, label: 'fern', link: LINK },
  image: { kind: 'image', title: 'moss', file: 7 },
  gallery: { kind: 'gallery', items: tilesFor(2) },
  ...CONTROLS,
  schedule: { kind: 'schedule', days: DAYS },
  clip: { kind: 'clip', title: 'moss', file: 9 },
  quote: { kind: 'quote', md: 'moss', sub: 'elm' },
  divider: { kind: 'divider', title: 'moss' }
};
const TWINS = [{}, { ink: '#aa3300', tint: '#117755', paint: '#ffe9a8' }].flatMap((own, i) =>
  Object.entries(EVERY).flatMap(([name, one], j) =>
    [{ fill: name === 'image' ? 'none' : 'card' }, { fill: 'image' }].map((fill, k) => block(`${name}${i}${k}`, { ...one, ...own, ...fill, w: 2, h: 5, col: 1 + (j % 8) * 2, row: 1 + (i * 4 + Math.floor(j / 8) * 2 + k) * 6 }))
  )
);
const STORED = '#ffe9a8';
const KEPT = TWINS.filter(({ fill, paint }) => fill === 'image' && paint === STORED);
const WIDEST = 'Wow @mW moss';
const WORDY = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => laid({ [`${font}words`]: { kind: 'schedule', font, fill: ['card', 'accent', 'none', 'card'][i], h: 12, ...(i === 3 ? { md: WIDEST } : { days: Array(7).fill(WIDEST) }) } }, [1, 2, 3, 4]).map((b) => ({ ...b, row: 1 + i * 13 })));
const INDENTED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => [`- ${WIDEST}`, `9. ${WIDEST}\n10. ${WIDEST}`, `> ${WIDEST}`, '> {lg|W} moss'].map((md, j) => block(`${font}list${j}`, { kind: 'schedule', md, font, fill: ['card', 'accent', 'none', 'card'][i], w: 1, h: 30, col: 1 + i * 4 + j })));
const counted = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}. il`).join('\n');
const NUMBERED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => [counted(7, 9), counted(9, 11), counted(1, 11), counted(98, 100), `- moss\n${counted(98, 100).replace(/^/gm, '  ')}`, '- moss'].map((md, j) => block(`${font}mark${j}`, { kind: 'schedule', md, font, fill: ['card', 'accent', 'none', 'card'][i], w: j === 3 ? 6 : 2, h: 12, col: 1 + (j < 4 ? j * 2 : (j - 4) * 2 + 12), row: 1 + i * 13 })));
const TWO = INDENTED.map((b, i) => ({ ...b, w: 2, h: 60, col: 1 + i * 2 }));
const FLOORED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => [[counted(7, 9), 3], [counted(98, 100), 3], [`> ${counted(98, 100).replaceAll('\n', '\n> ')}`, 3], [`- moss\n${counted(98, 100).replace(/^/gm, '  ')}`, 3], [counted(9, 11), 1], [counted(98, 100), 1]].map(([md, w], j) => block(`${font}floor${j}`, { kind: 'schedule', md, font, fill: ['card', 'accent', 'card', 'none'][i], w, h: 12, col: 1 + (j < 5 ? j * 3 : 13 + (j - 4)), row: 1 + i * 13 })));
const LARGE = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['> {2xl|W} moss', '> {xl|W} {2xl|il}', '> > {2xl|elm {xs|W} W}', '> {2xl|Wm} moss'].map((md, j) => block(`${font}big${j}`, { kind: 'schedule', md, font, fill: ['card', 'accent', 'none', 'card'][i], w: 1, h: 30, col: 1 + i * 4 + j })));
const BIG_WORDS = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['{2xl|W} moss', '- {2xl|W} moss', '## W {2xl|W} il', '1. {xl|W}\n2. {2xl|il}'].map((md, j) => block(`${font}wrd${j}`, { kind: 'schedule', md, font, fill: ['card', 'accent', 'card', 'none'][i], w: 1, h: 30, col: 1 + i * 4 + j })));
const LARGE_FITS = laid({ large: { kind: 'schedule', md: '> {2xl|W} moss', h: 12 }, bold: { kind: 'schedule', md: '> {xl|W} {lg|elm}', h: 12 } }, [3, 4]);
const CITED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['> Wm moss', '> *Wm* elm', '> {2xl|W} moss', '> > Wm', '> elm\n> Wm', '- elm\n> Wm'].map((md, j) => block(`${font}cite${j}`, { kind: 'schedule', md, font, fill: ['card', 'none', 'accent', 'none'][i], w: 1, h: 30, col: 1 + i * 6 + j })));
const CITED_FITS = ['card', 'none'].flatMap((fill, i) => laid({ [`cite${i}`]: { kind: 'schedule', md: '> Wm moss', fill, h: 12 }, [`big${i}`]: { kind: 'schedule', md: '> {2xl|W} moss', fill, h: 12 } }, [4, 6]).map((b) => ({ ...b, row: b.row + i * 28 })));
const SHELLS = { text: { kind: 'text', fill: 'none' }, card: { kind: 'text' }, panel: { kind: 'panel', title: 'a', fill: 'none' }, filled: { kind: 'panel', title: 'a' } };
const HEADS = { filled: {}, painted: { fill: 'accent', accent: '#ff8800' }, blue: { fill: 'accent' }, bare: { fill: 'none' } };
const headsOf = (titles, widths, h) => Object.entries(HEADS).flatMap(([name, head], i) => ['geist', 'mono', 'serif', 'display'].flatMap((font, j) => titles.flatMap((title, k) => widths.map((w, l) => ({ name: `${name}${j}${k}${w}`, w, l, i, more: { kind: 'panel', md: 'il', title, font, ...head } })))))
  .map(({ name, w, more }, n) => block(name, { ...more, w, h, col: 1 + (n % Math.floor(32 / widths[0])) * widths[0], row: 1 + Math.floor(n / Math.floor(32 / widths[0])) * h }));
const HEADED = headsOf(['Wm @elm', 'fi office ff'], [1], 40);
const HEADED_FITS = headsOf(['Wm @elm', 'fi office ff'], [8], 6);
const SHELLED = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['> Wm moss', '- Wm\n- elm', '9. Wm\n10. elm', 'Wm *moss*', '{2xl|W} Wm', '> {2xl|W} moss', '- {2xl|W} elm'].flatMap((md, j) => Object.entries(SHELLS).map(([name, shell], k) => block(`${name}${i}${j}`, { ...shell, ...(k % 2 && i % 2 && { fill: 'accent', accent: '#ff8800' }), md, font, w: 1, h: 30, col: 1 + i * 7 + j, row: 1 + k * 30 }))));
const shelledOf = (widths) => Object.entries(SHELLS).flatMap(([name, shell], i) => ['> Wm moss', '- elm\n- moss', '9. Wm\n10. elm', '{2xl|W} moss'].map((md, j) => widths.map((w, k) => block(`${name}${j}${w}`, { ...shell, md, w, h: 12, col: 1 + widths.slice(0, k).reduce((a, b) => a + b, 0), row: 1 + (i * 4 + j) * 12 })))).flat();
const SHELLED_FITS = shelledOf([4, 6, 8, 11]);
const again = (words, n) => Array(n).fill(words).join('\n');
const WEEK = [
  block('week', { kind: 'schedule', w: 6, h: 12, md: again('## monday\n\n- morning stream with friends\n- evening games\n\n1. warm up\n2. ranked\n\n> no stream when it rains\n', 7) }),
  block('small', { kind: 'schedule', w: 1, h: 12, col: 8, font: 'mono', md: again('- a\n1. warm\n\n> rain\n', 7) }),
  block('below', { w: 10, h: 6, row: 14, md: 'moss and elm '.repeat(120) })
];
const LISTS = 1000;
const LISTED = [block('listed', { kind: 'schedule', md: Array.from({ length: LISTS }, (_, i) => ['- elm', '1. fern', '> moss'][i % 3]).join('\n\n') })];
const QUOTED_LISTS = [block('quoted', { kind: 'quote', w: 1, md: Array.from({ length: LISTS }, (_, i) => ['- {2xl|W}', '1. fern', '> moss'][i % 3]).join('\n\n') })];
const LOOSE = laid({ list: { kind: 'schedule', md: '- moss\n- elm', h: 12 }, quote: { kind: 'schedule', md: '> moss', h: 12 } }, [2, 3]);
const FIGURES = ['followers', 'dec', 'joined'];
const JOINED = '2026-12-10T12:00:00Z';
const COUNTS = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['card', 'accent', 'none'].map((fill, j) => block(`${font}${fill}`, { kind: 'stats', font, fill, w: 1, h: 2, col: 1 + i * 4 + j })));
const UNDER = COUNTS.map((b, i) => block(`under${i}`, { md: 'moss', w: 1, h: 2, col: b.col, row: 3 }));
const FEW = [...COUNTS, ...UNDER];
const ROOMY_COUNTS = laid({ counts: { kind: 'stats', h: 2 }, bare: { kind: 'stats', h: 2, fill: 'none' } }, [2, 6]);
const silence = () => {
  const file = Buffer.alloc(8044, 128);
  file.write('RIFF');
  file.write('WAVEfmt ', 8);
  file.write('data', 36);
  for (const [value, at] of [[8036, 4], [16, 16], [8000, 24], [8000, 28], [8000, 40]]) file.writeUInt32LE(value, at);
  for (const [value, at] of [[1, 20], [1, 22], [1, 32], [8, 34]]) file.writeUInt16LE(value, at);
  return file;
};
const BANNER = { kind: 'heading', title: SONG, sub: WORD, fill: 'accent' };
const FACES = [
  { kind: 'heading', title: SONG, sub: SHORT, href: LINK },
  { ...BANNER, accent: '#ff8800', align: 'right', href: LINK },
  { ...BANNER, align: 'right' },
  { ...BANNER, title: SHORT },
  { ...BANNER, title: SHORT, align: 'center' },
  { ...BANNER, fill: 'image', bg: 7, align: 'center' },
  { kind: 'heading', title: SONG, align: 'right' },
  { kind: 'heading', title: WARM, fill: 'none', align: 'center' }
].flatMap((more, i) => laid({ [`face${i}x`]: more }, [1, 2, 3, 6]).map((b) => ({ ...b, row: 1 + i * 5, phone: i % 2 ? 'half' : 'full' })));
const FACE_WORDS = [SONG, SHORT, WORD, WARM];
const wordsOf = ({ title, sub }) => [title, sub].filter((words) => FACE_WORDS.includes(words)).length;
const WORDED = FACES.reduce((sum, b) => sum + wordsOf(b), 0);
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="green"/></svg>';
const LINKS = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/example', label: '' }] };

const shownIn = (view, blocks) => (VIEWS[view].width < 768 ? blocks.filter((b) => b.kind !== 'socials') : blocks);

async function open(browser, view, { blocks, cols = 16, edit = false, shape, theme = VIEWS[view].theme || 'dark', avatar = null, joined = null, unmeasured = false }) {
  const { width, height, touch, size } = VIEWS[view];
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(([text, name, corners]) => {
    if (location.protocol === 'about:') return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.textSize', String(text));
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name }));
    if (corners) localStorage.setItem('settings.shape', JSON.stringify(corners));
  }, [size, theme, shape]);
  if (unmeasured) {
    await context.addInitScript(() => {
      const { observe } = window.ResizeObserver.prototype;
      window.ResizeObserver.prototype.observe = function (el, how) {
        if (!el.closest('[aria-live]') && !el.querySelector(':scope > [aria-live]')) observe.call(this, el, how);
      };
    });
  }
  const { host } = new URL(BASE);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const whole = { cols, pcols: 3, blocks, changed: false, cut: false, followers: 3, joined, avatar, socials: LINKS };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/users/ann/avatar') return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE });
    if (p === '/api/me') return json(edit ? { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true } : { id: null, name: null });
    if (p === '/api/users/ann') return json({ name: 'ann', bio: 'words', verified: true, avatar, presence: 'online', followers: 3 });
    if (p === '/api/users/ann/about-blocks' && req.method() === 'PUT') return json({ ...whole, ...req.postDataJSON(), changed: true });
    if (p === '/api/users/ann/about-blocks' || p === '/api/users/ann/about-blocks/draft') return json(whole);
    if (p === '/api/users/ann/about-blocks/presets') return json({ slots: [null, null, null] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/me/watches'].includes(p)) return json([]);
    if (p === `/api/users/ann/about-file/${CLIP}`) {
      const from = Number(/bytes=(\d+)/.exec(req.headers().range)?.[1] ?? 0);
      const to = Math.min(Number(/-(\d+)$/.exec(req.headers().range)?.[1] ?? Infinity), TWELVE_SECONDS.length - 1);
      return route.fulfill({ status: 206, contentType: 'video/webm', headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${TWELVE_SECONDS.length}` }, body: TWELVE_SECONDS.subarray(from, to + 1) }).catch(() => undefined);
    }
    if (p === `/api/users/ann/about-file/${TUNE}`) return route.fulfill({ contentType: 'audio/wav', body: silence() }).catch(() => undefined);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/profile/ann`, { waitUntil: 'domcontentloaded' });
  if (edit) {
    await page.locator('#about-edit').click();
    await page.locator('#about-undo').waitFor();
  }
  const drawn = edit ? blocks : shownIn(view, blocks);
  await page.locator(edit ? '#about-canvas [data-block]' : '[data-kind]').nth(drawn.length - 1).waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(edit ? 800 : 300);
  return { context, page };
}

const PAGE = '[data-kind]';
const GRID = '#about-canvas [data-block]';
const FACE = '#about-modal-face';
const linesOf = (page, where, wanted) =>
  page.evaluate(([spots, words]) =>
    [...document.querySelectorAll(spots)].flatMap((cell) => {
      const box = cell.getBoundingClientRect();
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const found = [];
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (!words.some((word) => node.data.includes(word))) continue;
        const range = document.createRange();
        const letters = [...node.data].reduce((all, letter) => {
          const from = all.at(-1)?.to ?? 0;
          return [...all, { letter, from, to: from + letter.length }];
        }, []);
        const lines = [];
        for (const { letter, from, to } of letters) {
          range.setStart(node, from);
          range.setEnd(node, to);
          const r = range.getBoundingClientRect();
          if (!r.width) continue;
          const line = lines.at(-1);
          if (line && Math.abs(r.top - line.top) < r.height / 3) Object.assign(line, { text: line.text + letter, left: Math.min(line.left, r.left), right: Math.max(line.right, r.right), ink: letter.trim() ? Math.max(line.ink, r.right) : line.ink });
          else lines.push({ text: letter, left: r.left, right: r.right, ink: letter.trim() ? r.right : r.left, top: r.top, bottom: r.bottom });
        }
        const el = node.parentElement;
        const css = getComputedStyle(el);
        const scale = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1;
        const room = (el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)) * scale;
        found.push({ kind: cell.dataset.kind, text: node.data, all: el.closest('h3, a, figcaption, span')?.textContent, box: { left: box.left, right: box.right, top: box.top }, room, lines });
      }
      return found;
    }), [where, wanted]);

const tilesOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].flatMap((cell) => {
      const list = cell.querySelector('ul');
      if (!list) return [];
      const edges = (el, by = 0) => {
        const r = el.getBoundingClientRect();
        return { left: r.left - by, right: r.right + by };
      };
      const face = list.parentElement;
      const scale = face.getBoundingClientRect().width / face.offsetWidth;
      const parts = [...list.children].flatMap((item, i) => {
        const label = [...item.querySelectorAll('span')].find((el) => el.textContent);
        const tile = label.parentElement;
        const link = item.querySelector('a');
        return [
          { what: `tile ${i}`, ...edges(tile) },
          { what: `label ${i}`, ...edges(label) },
          ...(link ? [{ what: `ring ${i}`, ...edges(link, 4 * scale) }, { what: `shade ${i}`, ...edges(link.lastElementChild) }] : [])
        ];
      });
      const tops = [...list.children].map((item) => Math.round(item.getBoundingClientRect().top));
      return [{ box: edges(face), cell: edges(cell), room: edges(list), parts, tiles: tops.length, row: tops.filter((top) => top === tops[0]).length, least: 136 * (parseFloat(getComputedStyle(document.documentElement).fontSize) / 16) * scale, gap: parseFloat(getComputedStyle(list).columnGap) * scale }];
    }), where);
const ringsOf = async (page, where, count) => {
  const cells = page.locator(where).filter({ has: page.locator('ul a') });
  same(await cells.count(), count, 'galleries with links');
  const out = [];
  await page.keyboard.press('Tab');
  for (let i = 0; i < count; i++) {
    for (const [name, at] of [['first', 0], ['middle', 2], ['last', 4]]) {
      const link = cells.nth(i).locator('a').nth(at);
      await link.focus();
      out.push(await link.evaluate((el, what) => {
        const drawn = [el, ...el.querySelectorAll('*')].filter((one) => getComputedStyle(one).outlineStyle === 'solid');
        if (drawn.length !== 1) return `${what}: ${drawn.length} rings`;
        const [ring] = drawn;
        const { outlineWidth, outlineOffset } = getComputedStyle(ring);
        const by = parseFloat(outlineWidth) + parseFloat(outlineOffset);
        const r = ring.getBoundingClientRect();
        const box = el.closest('ul').parentElement.getBoundingClientRect();
        const over = Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom) + by;
        if (over > 0.5) return `${what} in ${Math.round(box.width)} px: ${over.toFixed(1)} px over`;
        if (outlineWidth !== '2px') return `${what}: ${outlineWidth} wide`;
        return ring === el.lastElementChild ? '' : `${what}: under the shade`;
      }, name));
    }
  }
  return out.filter(Boolean);
};
const tilesInside = (found, count, what) => {
  same(found.length, count, `${what}: galleries found`);
  const past = (part, box) => Math.max(part.right - box.right, box.left - part.left);
  const out = found.flatMap(({ box, cell, room, parts, tiles }) =>
    parts.flatMap((part) => {
      const over = Math.max(past(part, box), past(part, cell), part.what.startsWith('ring') ? -1 : past(part, room));
      return over > 0.5 ? [`${part.what} of ${tiles} in ${Math.round(box.right - box.left)} px: ${over.toFixed(1)} px over`] : [];
    }));
  same(out, [], `${what}: over the border`);
};
const rounding = (page) =>
  page.evaluate(() => {
    const one = document.createElement('span');
    one.style.cssText = 'position:absolute;font-size:13px';
    document.body.append(one);
    const whole = [...'aenors'].every((letter) => {
      one.textContent = letter;
      return Math.abs(one.getBoundingClientRect().width % 1) < 0.01;
    });
    one.remove();
    return whole ? 1.05 : 0.5;
  });
const inside = (found, count, what, most = 0.5) => {
  same(found.length, count, `${what}: titles found`);
  const out = found.flatMap(({ text, box, lines }) => lines.filter((line) => line.ink > box.right + most || line.left < box.left - 0.5).map((line) => `${text.slice(0, 12)} in ${Math.round(box.right - box.left)} px: "${line.text}" is ${(line.ink - box.right).toFixed(1)} px over`));
  same(out, [], `${what}: lines over the border`);
};
const broken = (found) => found.filter(({ lines }) => lines.length > 1).length;
const wholeWords = (found, what) => {
  const torn = found.flatMap(({ text, room, lines }) => {
    const parts = lines.flatMap(({ text: line, left, right }) => (line.trim() && !line.trim().includes(' ') ? [{ part: line.trim(), width: right - left }] : []));
    return text.split(' ').flatMap((word) => {
      const i = parts.findIndex(({ part }) => part !== word && word.startsWith(part));
      const of = i < 0 ? [] : parts.slice(i, i + 1 + parts.slice(i + 1).findIndex(({ part }) => word.endsWith(part)) + 1);
      const width = of.reduce((sum, one) => sum + one.width, 0);
      return of.length > 1 && width <= room - 0.5 ? [`${word} of ${Math.round(width)} px in ${Math.round(room)} px`] : [];
    });
  });
  same(torn, [], `${what}: words broken that fit on a line`);
};
const rowsIn = (page, where) =>
  page.evaluate((spots) => {
    const out = [];
    for (const cell of document.querySelectorAll(spots)) {
      const box = cell.getBoundingClientRect();
      for (const row of cell.querySelectorAll('[data-link]')) {
        const r = row.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(row);
        const words = row.textContent.slice(0, 8);
        if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) out.push(`row ${words} in ${Math.round(box.width)} px stands over the block`);
        const lines = [...range.getClientRects()].filter((line) => line.width);
        if (lines.some((line) => line.left < r.left - 0.5 || line.right > r.right + 0.5 || line.top < r.top - 0.5 || line.bottom > r.bottom + 0.5)) out.push(`words ${words} in ${Math.round(box.width)} px stand over the row`);
      }
    }
    return out;
  }, where);
const shapesIn = (page, where) =>
  page.evaluate((spots) => {
    const root = getComputedStyle(document.documentElement);
    return [...document.querySelectorAll(spots)].flatMap((cell) => [...cell.querySelectorAll('[data-link]')]).map((button) => {
      const range = document.createRange();
      range.selectNodeContents(button.lastChild);
      const lines = [...range.getClientRects()].filter((r) => r.width);
      const words = button.lastChild.nodeType === 1 ? [button.lastChild.getBoundingClientRect()] : lines;
      const r = button.getBoundingClientRect();
      const css = getComputedStyle(button);
      const room = Math.min(...words.map((one) => one.top - r.top), ...words.map((one) => r.bottom - one.bottom)) / (r.height / button.offsetHeight) - 1;
      return { text: button.textContent.slice(0, 8), many: Math.max(...lines.map((one) => one.top)) - Math.min(...lines.map((one) => one.top)) > lines[0].height / 2, below: css.flexDirection === 'column', round: css.borderTopLeftRadius, card: root.getPropertyValue('--r-card').trim(), room: (room * 16) / parseFloat(root.fontSize) };
    });
  }, where);
const shaped = (found, what) => {
  const many = found.filter((one) => one.many);
  const single = found.filter((one) => !one.many && !one.below);
  same(many.length >= 3 && single.length >= 1, true, `${what}: buttons of one line and of more`);
  const names = (list) => list.map(({ text, round, room }) => `${text} ${round} ${room.toFixed(1)} px`).slice(0, 4);
  same(names(single.filter(({ round }) => round !== '999px')), [], `${what}: buttons of one line without round ends`);
  same(names(many.filter(({ round, card }) => round !== card)), [], `${what}: buttons of more lines without the corners of a card`);
  same(names(many.filter(({ room }) => room < 3.8)), [], `${what}: buttons of more lines without their padding`);
};
const formsIn = (page, where) =>
  page.evaluate((spots) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return [...document.querySelectorAll(spots)].map((cell) => {
      const links = [...cell.querySelectorAll('[data-link]')];
      const quote = cell.querySelector('blockquote');
      const width = cell.getBoundingClientRect().width;
      const most = 14 + 3.7 * rem;
      const face = cell.offsetWidth - (links.length || cell.querySelector('.p-3') ? 2 + rem * 1.5 : 0);
      const forms = links.length ? links.map((link) => getComputedStyle(link).flexDirection === 'column') : [parseFloat(getComputedStyle(quote).paddingLeft) < rem * 0.6];
      const over = links.filter((link) => {
        const r = link.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(link);
        return [...words.getClientRects()].some((one) => one.width && (one.right > r.right + 0.5 || one.left < r.left - 0.5));
      });
      return { width: Math.round(width), room: face > most, close: Math.abs(face - most) < 1, narrow: new Set(forms).size === 1 ? forms[0] : 'mixed', over: over.length };
    });
  }, where);
const formed = (found, what) => {
  const wrong = found.filter(({ room, close, narrow, over }) => (close ? narrow === 'mixed' : narrow !== !room) || over);
  same(wrong.map(({ width, room, narrow, over }) => `${width} px, room ${room}, narrow ${narrow}, ${over} over`), [], what);
};
const steppedForm = async (page, where, what) => {
  const forms = await formsIn(page, where);
  same(forms.map(({ narrow }) => narrow), STEPS.map(({ w }) => w === 4), `${what}: narrow`);
  formed(forms, what);
  const labels = (await linesOf(page, where, [WORD])).filter((_, i) => i % 2);
  same(labels.length, STEPS.length / 2 - 1, `${what}: labels beside an icon`);
  same(labels.flatMap(({ lines }) => lines.slice(0, -1).map(({ text }) => text).filter((text) => text.length < 4)), [], `${what}: short lines`);
};
const narrowed = async (page, where, what) => {
  const found = await formsIn(page, where);
  same(found.filter(({ narrow }) => narrow !== true).length, SMALL.filter(({ fill }) => fill === 'none').length, 'wide blocks');
  formed(found, what);
};
const gapsIn = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].flatMap((cell) => {
      const quote = cell.querySelector('blockquote');
      const range = document.createRange();
      range.selectNodeContents(quote);
      const box = cell.getBoundingClientRect();
      const bar = quote.getBoundingClientRect();
      const left = Math.min(...[...range.getClientRects()].filter((r) => r.width).map((r) => r.left));
      const gap = (((left - bar.left) / (bar.width / quote.offsetWidth) - 2) * 16) / parseFloat(getComputedStyle(document.documentElement).fontSize);
      const drawn = cell.querySelector('.p-3') ?? cell;
      const unit = bar.width / quote.offsetWidth;
      const rem = 1.1 * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const spare = (drawn.getBoundingClientRect().right - left) / unit - (drawn === cell ? 0 : 1) - rem;
      return [...(gap < 7 && spare > 1 ? [`${gap.toFixed(1)} px in ${Math.round(box.width)} px`] : []), ...(bar.left < box.left - 0.5 ? [`bar over the border in ${Math.round(box.width)} px`] : [])];
    }), where);
const edgesIn = (page, where, plain = false) =>
  page.evaluate(([spots, bare]) => {
    const given = [...document.querySelectorAll(spots)].map((cell) => Boolean(cell.querySelector('.about-md > [data-flush]')));
    const kept = bare ? [...document.querySelectorAll(spots)].flatMap((cell) => [...cell.querySelectorAll('blockquote *, figcaption')]).map((one) => [one, one.getAttribute('style'), one.hasAttribute('data-flush'), one.hasAttribute('data-mark')]) : [];
    for (const [one] of kept) {
      one.style.fontSize = '';
      one.removeAttribute('data-flush');
      one.removeAttribute('data-mark');
    }
    const inks = new Map();
    const inkOf = (letter, css) => {
      const font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const key = `${letter} ${font}`;
      if (inks.has(key)) return inks.get(key);
      const px = parseFloat(css.fontSize);
      const [side, unit] = [300, 100];
      const pen = Object.assign(document.createElement('canvas'), { width: side, height: 2 * unit }).getContext('2d', { willReadFrequently: true });
      pen.font = font;
      pen.scale(unit / px, unit / px);
      pen.fillText(letter, px, 1.5 * px);
      const { data } = pen.getImageData(0, 0, side, 2 * unit);
      let right = 0;
      for (let at = 3; at < data.length; at += 4) if (data[at] > 64) right = Math.max(right, (((at - 3) / 4) % side) + 1);
      inks.set(key, ((right - unit) * px) / unit);
      return inks.get(key);
    };
    const found = [...document.querySelectorAll(spots)].flatMap((cell, i) => {
      const quote = cell.querySelector('blockquote');
      const drawn = cell.querySelector('.p-3') ?? cell;
      const drawnAs = quote.getBoundingClientRect().width / quote.offsetWidth;
      const scale = Math.abs(drawnAs - 1) < 0.08 ? 1 : drawnAs;
      const edge = drawn === cell ? 0 : scale;
      const box = drawn.getBoundingClientRect();
      const [words, name] = [quote, cell.querySelector('figcaption')].map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = [...range.getClientRects()].filter((r) => r.width);
        const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const ink = [];
        let [widest, most] = [0, 0];
        for (let text = node.nextNode(); text; text = node.nextNode()) {
          const css = getComputedStyle(text.parentElement);
          [...text.data].forEach((letter, i) => {
            if (!letter.trim()) return;
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            const wide = inkOf(letter, css);
            ink.push(range.getBoundingClientRect().left + wide * scale);
            widest = Math.max(widest, wide / parseFloat(css.fontSize));
            most = Math.max(most, parseFloat(css.fontSize));
          });
        }
        return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), ink: Math.max(...ink), widest, most };
      });
      const bar = quote.getBoundingClientRect().left;
      const css = getComputedStyle(quote);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const counted = (css.fontFamily.startsWith('ui-serif') ? 1.2 : 1.1) * rem;
      const spare = (box.right - edge - words.left) / scale - counted;
      const gap = (((words.left - bar) / scale - 2) * 16) / rem;
      const at = `${css.fontFamily.slice(0, 12)} in ${(box.width / scale).toFixed(1)} px`;
      let clipped = '';
      for (let at = quote; at && at !== document.body; at = at.parentElement) if (getComputedStyle(at).overflowX !== 'visible' && at.getBoundingClientRect().right < words.ink) clipped = at.id || at.className.slice(0, 40);
      const beside = [...document.querySelectorAll(spots)].map((one) => one.getBoundingClientRect()).filter((one) => one.left >= box.right - 0.5 && Math.abs(one.top - box.top) < 5).map((one) => one.left - words.ink);
      const [pastWords, pastName] = [(edge ? words.ink : words.right) - box.right + edge, name.ink - box.right + edge];
      const nameFits = Math.min((12 * rem) / 16, words.most, (box.right - edge - name.left) / scale / name.widest);
      const nameWrong = name.most < nameFits - 0.15 || name.most > nameFits + 0.6 / name.widest || name.most > words.most + 0.05;
      return [{ given: given[i], spare, clipped, tip: words.ink - box.right, beside: Math.min(...beside), gap, at, words: pastWords, name: pastName, over: Math.max(pastWords, pastName), nameSize: (name.most * 16) / rem, nameWrong: nameWrong && `${at}: the name is ${name.most.toFixed(1)} px, its room gives ${nameFits.toFixed(1)}, the words are ${words.most.toFixed(1)}`, out: box.left + edge - bar, size: (parseFloat(getComputedStyle(cell.querySelector('.about-md')).fontSize) * 16) / rem }];
    });
    for (const [one, style, flush, mark] of kept) {
      if (style === null) one.removeAttribute('style');
      else one.setAttribute('style', style);
      one.toggleAttribute('data-flush', flush);
      one.toggleAttribute('data-mark', mark);
    }
    return found;
  }, [where, plain]);
const rested = async (read, wrong) => {
  for (let turn = 0; ; turn += 1) {
    const found = await read();
    if (turn === 15 || !found.some(wrong)) return found;
    await wait(200);
  }
};
const edgesFit = async (page, where, count, most) => {
  for (const width of TABLETS) {
    await page.setViewportSize({ width, height: 1000 });
    await wait(300);
    const found = await rested(() => edgesIn(page, where), (one) => one.over > most || one.out > 0.5 || one.nameWrong);
    same(found.length, count, `${width}: quotes`);
    same(found.filter((one) => one.over > most || one.out > 0.5).map((one) => `${one.at}: words ${one.words.toFixed(1)} px over, name ${one.name.toFixed(1)}, bar ${one.out.toFixed(1)} px out`), [], `${width} wide`);
    same(found.flatMap(({ nameWrong }) => nameWrong || []), [], `${width} wide: size of the name`);
    same(found.filter(({ gap, spare }) => gap < 7 && spare > 1).map(({ at, gap, spare }) => `${at}: gap ${gap.toFixed(1)} px with ${spare.toFixed(1)} px beside the letter`), [], `${width} wide`);
  }
};
const jointsIn = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].flatMap((cell) => {
      const box = cell.getBoundingClientRect();
      const spots = cell.querySelector('blockquote') ? [cell.querySelector('blockquote'), cell.querySelector('figcaption')] : [cell.querySelector('.about-md')];
      return spots.map((el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        const found = { over: -99, wrong: [], whole: 0 };
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) if (r.width) found.over = Math.max(found.over, r.right - box.right);
          for (const run of node.data.matchAll(/\p{L}*(?:tt|ff|fi|fl)\p{L}*|[-<>]*(?:->|<-)[-<>]*/gu)) {
            range.setStart(node, run.index);
            range.setEnd(node, run.index + run[0].length);
            const tops = [...range.getClientRects()].filter((r) => r.width).map((r) => r.top);
            const cut = Math.max(...tops) - Math.min(...tops) > 5;
            if (!cut) found.whole += 1;
            const { fontFamily, fontVariantLigatures } = getComputedStyle(node.parentElement);
            const apart = fontVariantLigatures === 'none';
            if (cut ? !apart && fontFamily.startsWith('"Geist') : apart) found.wrong.push(`${run[0]} ${cut ? 'cut' : 'whole'}`);
          }
        }
        return { ...found, at: `${el.tagName.toLowerCase()} in ${Math.round(box.width)} px`, words: el.textContent };
      });
    }), where);
const jointsFit = async (page, where, blocks, most) => {
  const found = await jointsIn(page, where);
  same(found.length, blocks.length + blocks.filter((b) => b.kind === 'quote').length, 'texts');
  same(found.filter(({ over, wrong }) => over > most || wrong.length).map(({ at, over, wrong }) => `${at}: ${over.toFixed(1)} px over, ${wrong.join(', ')}`), [], 'joined letters');
};
const quoteSizesOf = (page, where) =>
  page.evaluate((spots) => {
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const px = (el) => Math.round((parseFloat(getComputedStyle(el).fontSize) / root) * 10) / 10;
    return [...document.querySelectorAll(spots)].map((cell) => [px(cell.querySelector('.about-md')), ...[...cell.querySelectorAll('.about-md :is([data-size], h2)')].map(px)]);
  }, where);
const stepsIn = (page, where) =>
  page.evaluate((spots) => {
    const px = (el) => parseFloat(getComputedStyle(el).fontSize);
    return [...document.querySelectorAll(spots)].flatMap((cell) => {
      const walk = document.createTreeWalker(cell.querySelector('.about-md'), NodeFilter.SHOW_TEXT);
      const [plain, larger] = [[], []];
      for (let text = walk.nextNode(); text; text = walk.nextNode()) {
        const sized = text.parentElement.closest('[data-size]');
        if (!sized && text.data.trim()) plain.push(px(text.parentElement));
        else if (sized && !sized.parentElement.closest('[data-size]') && ['lg', 'xl', '2xl'].includes(sized.dataset.size)) larger.push([text.data, px(sized)]);
      }
      const most = Math.max(0, ...plain);
      return larger.filter(([, size]) => size < most - 0.05).map(([words, size]) => `${cell.dataset.block || cell.id}: ${words} at ${size.toFixed(1)} px beside ${most.toFixed(1)}`);
    });
  }, where);
const steppedFit = async (page, where, count) => {
  const most = await rounding(page);
  for (const width of TABLETS) {
    await page.setViewportSize({ width, height: 1000 });
    await wait(200);
    const found = await rested(() => edgesIn(page, where), ({ over }) => over > most);
    same(found.length, count, `${width}: quotes`);
    same(found.filter(({ over }) => over > most).map(({ at, over }) => `${at}: ${over.toFixed(1)} px over`), [], `${width} wide`);
    same(await stepsIn(page, where), [], `${width} wide: larger letters under the words`);
  }
};
const insetFit = async (page, where, count) => {
  const most = await rounding(page);
  for (const width of [...TABLETS, 1900]) {
    await page.setViewportSize({ width, height: 1000 });
    await wait(200);
    const found = await rested(() => edgesIn(page, where), ({ over }) => over > most);
    same(found.length, count, `${width}: quotes`);
    same(found.filter(({ over }) => over > most).map(({ at, over }) => `${at}: ${over.toFixed(1)} px over`), [], `${width} wide`);
    const wrong = ({ words, given }) => Math.abs(words - 0.5) > most && given !== words > 0.5;
    const plain = await rested(() => edgesIn(page, where, true), wrong);
    same(plain.filter(wrong).map(({ at, words, given }) => `${at}: ${words.toFixed(1)} px over with its indent, ${given ? 'given up' : 'kept'}`), [], `${width} wide: indents`);
  }
};
const LARGER_SIZES = [[16, 32], [16, 24, 32], [16, 32, 24], [16, 16, 32]];
const largerFit = async (page, where) => {
  const most = await rounding(page);
  const found = await rested(() => edgesIn(page, where), ({ over, nameWrong }) => over > most || nameWrong);
  same(found.length, LARGER.length, 'quotes');
  same(found.flatMap(({ at, over }, i) => (over > most ? [`${LARGER[i].id}: ${at}, ${over.toFixed(1)} px over`] : [])).slice(0, 6), [], 'larger letters over the border');
  same(found.flatMap(({ nameWrong }) => nameWrong || []), [], 'size of the name');
};
const facesOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].map((cell) => {
      const face = cell.querySelector('canvas, img');
      const row = [face.parentElement, face.parentElement.parentElement].find((el) => parseFloat(getComputedStyle(el).minHeight) > 0);
      const [box, line, at] = [cell, row, face].map((el) => el.getBoundingClientRect());
      const scale = line.width / parseFloat(getComputedStyle(row).width);
      const side = parseFloat(getComputedStyle(row).paddingLeft) * scale;
      const most = 3.5 * parseFloat(getComputedStyle(document.documentElement).fontSize) * scale;
      const circle = cell.querySelector('svg circle');
      const drawn = circle?.getBoundingClientRect();
      const banner = row.closest('a')?.parentElement ?? row.parentElement;
      const spare = circle ? (banner.clientWidth * scale - (most * 10.25) / 3.5) / scale : null;
      const words = cell.querySelector('h2').parentElement.getBoundingClientRect();
      const taken = circle ? { row: words.width, full: line.width - 2 * side, under: words.top >= at.bottom - 0.5, left: words.left - line.left - side, kept: line.right - at.right, free: (6 * most) / 3.5 } : null;
      return { spare, taken, circle: drawn?.width ? { left: drawn.left, right: drawn.right, top: drawn.top, bottom: drawn.bottom } : null, face: { left: at.left, right: at.right, top: at.top, bottom: at.bottom }, cell: box.width, left: at.left - line.left - side, right: line.right - side - at.right, top: at.top - box.top, bottom: box.bottom - at.bottom, wide: at.width, high: at.height, want: Math.min(most, line.width - 2 * side), out: Math.max(box.left - line.left, line.right - box.right) };
    }), where);
const facesFit = (found, count, what) => {
  same(found.length, count, `${what}: headings`);
  const wrong = found.flatMap(({ spare, taken, circle, face, cell, left, right, top, bottom, wide, high, want, out }, i) => {
    const at = `${i + 1}. of ${Math.round(cell)} px`;
    return [
      ...(Math.min(left, right, top, bottom, -out) < -0.5 ? [`${at}: passes the room by ${(-Math.min(left, right, top, bottom, -out)).toFixed(1)} px`] : []),
      ...(circle && circle.left < face.right && circle.right > face.left && circle.top < face.bottom && circle.bottom > face.top ? [`${at}: lies over the circle`] : []),
      ...(spare !== null && Math.abs(spare) >= 1 && spare > 0 !== Boolean(circle) ? [`${at}: ${circle ? 'a' : 'no'} circle with ${spare.toFixed(1)} px to spare`] : []),
      ...(spare !== null && spare <= -1 && !(taken.under && Math.abs(taken.row - taken.full) < 0.5 && Math.abs(taken.left) < 0.5) ? [`${at}: words ${taken.row.toFixed(1)} px wide, not ${taken.full.toFixed(1)}`] : []),
      ...(spare !== null && spare >= 1 && taken.kept < taken.free - 0.5 ? [`${at}: ${taken.kept.toFixed(1)} px kept for the circle, not ${taken.free.toFixed(1)}`] : []),
      ...(Math.abs(wide - high) > 0.5 ? [`${at}: ${wide.toFixed(1)} by ${high.toFixed(1)} px`] : []),
      ...(Math.abs(wide - want) > 0.5 ? [`${at}: ${wide.toFixed(1)} px wide, not ${want.toFixed(1)}`] : [])
    ];
  });
  same(wrong, [], `${what}: pictures`);
};
const countsIn = async (page, where, what) => {
  const most = await rounding(page);
  const drawn = (await linesOf(page, where, FIGURES)).filter(({ kind }) => kind === 'stats');
  inside(drawn, COUNTS.length * 3, what, most);
  same(drawn.filter(({ text }) => text.startsWith('dec')).map(({ lines }) => lines.map((line) => line.text).join('').replace(/\s/g, '')), COUNTS.map(() => 'dec2026'), `${what}: dates`);
  const wrong = await page.evaluate((spots) => {
    const cells = [...document.querySelectorAll(spots)];
    return cells.filter((cell) => cell.dataset.kind === 'stats').flatMap((cell) => {
      const box = cell.getBoundingClientRect();
      const next = cells.find((one) => one.dataset.kind === 'text' && Math.abs(one.getBoundingClientRect().left - box.left) < 1).getBoundingClientRect();
      const low = Math.max(...[...cell.querySelectorAll('dt, dd')].map((el) => el.getBoundingClientRect().bottom));
      const size = Math.min(...[...cell.querySelectorAll('dt')].map((el) => parseFloat(getComputedStyle(el).fontSize)));
      return [...(low > box.bottom + 0.5 || low > next.top + 0.5 ? [`words end at ${low}, the block at ${box.bottom}, the next begins at ${next.top}`] : []), ...(size < 9 ? [`letters of ${size} px`] : [])];
    });
  }, where);
  same(wrong, [], what);
  return { drawn, most };
};
const openWindow = async (page, id) => {
  await page.locator(`[data-block="${id}"] > [role=button]`).focus();
  await page.keyboard.press('Enter');
  await page.locator(FACE).waitFor();
  await wait(350);
};
const closeWindow = async (page) => {
  await page.locator('#about-modal-close').click();
  await page.locator(FACE).waitFor({ state: 'detached' });
};

const rowsOf = (page, where) =>
  page.evaluate((spots) => {
    const rect = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    return [...document.querySelectorAll(spots)].map((cell) => ({
      box: rect(cell.getBoundingClientRect()),
      days: [...cell.querySelectorAll('[role=radio]')].map((day) => {
        const walk = document.createTreeWalker(day, NodeFilter.SHOW_TEXT);
        const drawn = [];
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (r.width) drawn.push({ text: node.data, ...rect(r) });
        }
        const css = getComputedStyle(day);
        return { name: day.getAttribute('aria-label') ?? day.textContent, on: day.getAttribute('aria-checked') === 'true', look: `${css.backgroundColor} ${css.borderTopColor}`, box: rect(day.getBoundingClientRect()), drawn };
      })
    }));
  }, where);
const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
const past = (a, b) => a.left < b.left - 0.5 || a.right > b.right + 0.5 || a.top < b.top - 0.5 || a.bottom > b.bottom + 0.5;
const formOf = ({ days }) => days.map(({ drawn }) => drawn.map(({ text }) => text).join('')).join(' ');
const FORMS = [DAYS.join(' '), 'm t w t f s s'];
const apart = (rows, count, what) => {
  same(rows.length, count, `${what}: schedules`);
  const wrong = rows.flatMap(({ box, days }, i) => {
    const at = `${i + 1}. of ${Math.round(box.right - box.left)} px`;
    const found = days.flatMap((day, j) => [
      ...(day.drawn.some((r) => past(r, box)) || past(day.box, box) ? [`${at}: ${day.name} passes the border`] : []),
      ...days.flatMap((other, k) => (j !== k && (over(day.box, other.box) || day.drawn.some((r) => over(r, other.box))) ? [`${at}: ${day.name} lies over ${other.name}`] : []))
    ]);
    return [...(FORMS.includes(formOf({ days })) ? [] : [`${at}: reads "${formOf({ days })}"`]), ...(days.map(({ name }) => name).join() === DAYS.join() ? [] : [`${at}: heard as ${days.map(({ name }) => name)}`]), ...found.slice(0, 2)];
  });
  same(wrong, [], what);
};

const inksOf = (page, where) =>
  page.evaluate((spots) => {
    const seen = (el) => getComputedStyle(el).backgroundColor;
    const parts = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number);
    const light = (color) => parts(color).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0.05);
    return [...document.querySelectorAll(spots)].map((cell) =>
      [...cell.querySelectorAll('[role=radio]')].map((day) => {
        const word = [...day.children].find((el) => el.getClientRects().length);
        const mark = day.parentElement.querySelector(':scope > span');
        const grounds = [seen(day), ...(day.ariaChecked === 'true' && getComputedStyle(mark).display !== 'none' ? [seen(mark)] : []), seen(day.parentElement)];
        const ground = grounds.find((color) => !/, 0\)$|transparent/.test(color));
        const ink = getComputedStyle(word).color;
        const [a, b] = [light(ink), light(ground)];
        return { name: day.getAttribute('aria-label'), ink, ground, contrast: Math.max(a, b) / Math.min(a, b) };
      })
    );
  }, where);
const readable = async (page, where, what) => {
  await wait(250);
  const rows = await inksOf(page, where);
  same(rows.length, PAINTED.length, `${what}: schedules`);
  const wrong = rows.flatMap((days, i) =>
    days.flatMap(({ name, ink, ground, contrast }, j) => {
      const plain = rows[i % 5][j];
      return contrast < 4.5 || ink !== plain.ink || ground !== plain.ground ? [`${PAINTED[i].id.replace(/0+$/, '')} ${name}: ${ink} on ${ground} is ${contrast.toFixed(1)}, ${plain.ink} on a plain block`] : [];
    })
  );
  same(wrong.slice(0, 4), [], what);
};

const signsOf = (page, where) => page.evaluate((spots) => [...document.querySelectorAll(spots)].map((cell) => getComputedStyle(cell.querySelector('svg[width="40"] polygon')).fill), where);
const lengthsOf = async (page, where, count) => {
  await page.waitForFunction(([spots, all]) => [...document.querySelectorAll(spots)].filter((cell) => cell.querySelector('svg[width="40"] + span')).length === all, [where, count], { timeout: 8000 });
  return page.evaluate((spots) => [...document.querySelectorAll(spots)].map((cell) => {
    const length = cell.querySelector('svg[width="40"] + span');
    return `${length.textContent} ${getComputedStyle(length).color}`;
  }), where);
};
const waresOf = (page, where) =>
  page.evaluate((spots) => {
    const parts = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number);
    const light = (color) => parts(color).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0.05);
    return [...document.querySelectorAll(spots)].flatMap((cell, at) =>
      [...cell.querySelectorAll('[data-link], ul a, button[aria-label=play], button[aria-label="cannot play this sound"]')]
        .filter((el) => !el.matches('[data-link]:first-child'))
        .map((el) => {
          el.dataset.ware = `${at}`;
          const { backgroundColor: ground, opacity } = getComputedStyle(el);
          const inks = [...new Set([...el.querySelectorAll('svg, span'), el].map((one) => getComputedStyle(one).color))];
          const [a, b] = [light(inks[0]), light(ground)];
          return { at, ink: inks.join(' and '), ground, opacity, off: Boolean(el.disabled), contrast: Math.max(a, b) / Math.min(a, b) };
        })
    );
  }, where);
const WARE_NAMES = ['second button', 'button without a link', 'social link', 'social link in stats', 'play', 'broken play'];
const unread = (wares) =>
  wares.flatMap(({ at, ink, ground, opacity, contrast }, i) => {
    const plain = wares[i % WARE_NAMES.length];
    return contrast < 4.5 || [ink, ground, opacity].join() !== [plain.ink, plain.ground, plain.opacity].join() ? [`${WARE_NAMES[i % WARE_NAMES.length]} of block ${at + 1}: ${ink} on ${ground} at ${opacity} is ${contrast.toFixed(1)}, ${plain.ink} on a plain block`] : [];
  });
const settled = async (page, where, what) => {
  let wrong = [];
  for (let tries = 0; tries < 20; tries += 1) {
    const wares = await waresOf(page, where);
    same(wares.length, WARE_NAMES.length * Object.keys(PAINTS).length, `${what}: controls`);
    wrong = unread(wares);
    if (!wrong.length) return wares;
    await wait(100);
  }
  same(wrong.slice(0, 6), [], what);
};

const looksOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].map((cell) =>
      [...cell.querySelectorAll('*')].map((el) => {
        const css = getComputedStyle(el);
        const { width, height } = el.getBoundingClientRect();
        const look = ['color', 'fill', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderTopWidth', 'borderTopLeftRadius', 'paddingLeft', 'paddingTop', 'fontSize', 'fontWeight', 'textTransform', 'overflowX', 'opacity'].map((name) => `${name} ${css[name]}`);
        return [el.localName, `${width.toFixed(1)} by ${height.toFixed(1)}`, ...look];
      })
    ), where);
const twinned = async (page, where, what) => {
  let wrong = [];
  for (let tries = 0; tries < 20; tries += 1) {
    const cells = await looksOf(page, where);
    same(cells.length, TWINS.length, `${what}: blocks`);
    wrong = cells.flatMap((plain, i) => {
      if (i % 2) return [];
      const unset = cells[i + 1];
      const name = TWINS[i + 1].id.replace(/0+$/, '');
      if (plain.length !== unset.length) return [`${name}: ${unset.length} parts, ${plain.length} in a plain block`];
      return plain.flatMap((part, j) => part.flatMap((one, k) => (one === unset[j][k] ? [] : [`${name} ${part[0]}: ${unset[j][k]}, ${one} in a plain block`]))).slice(0, 1);
    });
    if (!wrong.length) return;
    await wait(100);
  }
  same(wrong.slice(0, 6), [], what);
};

const groundsOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].map((cell) => {
      const ground = [...cell.querySelectorAll('*')].find((el) => el.offsetWidth >= cell.offsetWidth - 2 && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)');
      return ground ? getComputedStyle(ground).backgroundColor : 'none';
    }), where);
const fillChips = async (page) => {
  const out = [];
  for (const { id } of KEPT) {
    await page.locator(`[data-block="${id}"] > [role=button]`).focus();
    await page.keyboard.press('Enter');
    await page.locator('#about-block-settings').waitFor();
    const chip = page.locator('#about-set-color-paint-chip');
    out.push((await chip.count()) ? await chip.getAttribute('aria-label') : 'none');
    await page.locator('#about-modal-close').click();
    await page.locator('#about-block-settings').waitFor({ state: 'detached' });
    await wait(550);
  }
  return out;
};

const cutOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].map((cell) => {
      const panel = cell.querySelector('[aria-live]');
      const block = panel.parentElement;
      const box = block.getBoundingClientRect();
      const edge = parseFloat(getComputedStyle(block).borderLeftWidth);
      const inner = panel.getBoundingClientRect();
      const walk = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
      const cut = [];
      let letters = 0;
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        for (let i = 0; i < node.data.length; i += 1) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          if (!r.width || !node.data[i].trim()) continue;
          letters += 1;
          const over = Math.max(r.right - Math.min(inner.right, box.right - edge), Math.max(inner.left, box.left + edge) - r.left);
          if (over > 0.5) cut.push(`${node.data[i]} by ${over.toFixed(1)}`);
        }
      }
      return { wide: Math.round(box.width), letters, cut: [...new Set(cut)] };
    }), where);
const floorKept = (marks) => {
  const named = (wrong) => marks.flatMap((mark, i) => (wrong(mark, i) ? [`${FLOORED[i].id}: ${JSON.stringify(mark)}`] : [])).slice(0, 6);
  same(marks.length, FLOORED.length, 'lists');
  same(named(({ over }) => over > 0.1), [], 'numbers cut');
  same(named(({ over, share }) => share < 0.75 && over < -2.1), [], 'numbers too small');
  same(named(({ flush }, i) => i % 6 === 0 && flush), [], 'one digit without an indent');
  same(named(({ flush, share }, i) => i % 6 === 1 && !(flush && share === 1)), [], 'three digits not at full size');
};
const citedIn = (page, where) =>
  page.evaluate((spots) => {
    const inks = new Map();
    const inkOf = (letter, css) => {
      const font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const key = `${letter} ${font}`;
      if (inks.has(key)) return inks.get(key);
      const px = parseFloat(css.fontSize);
      const [side, unit] = [300, 100];
      const pen = Object.assign(document.createElement('canvas'), { width: side, height: 2 * unit }).getContext('2d', { willReadFrequently: true });
      pen.font = font;
      pen.scale(unit / px, unit / px);
      pen.fillText(letter, px, 1.5 * px);
      const { data } = pen.getImageData(0, 0, side, 2 * unit);
      let right = 0;
      for (let at = 3; at < data.length; at += 4) if (data[at] > 64) right = Math.max(right, (((at - 3) / 4) % side) + 1);
      inks.set(key, ((right - unit) * px) / unit);
      return inks.get(key);
    };
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return [...document.querySelectorAll(spots)].map((cell) => {
      const day = cell.querySelector('[aria-live]');
      const drawn = day?.parentElement ?? cell.querySelector('.about-md').closest('.h-full');
      const panel = day ?? drawn;
      const scale = drawn.getBoundingClientRect().width / drawn.offsetWidth;
      const edge = parseFloat(getComputedStyle(drawn).borderLeftWidth) * scale;
      const box = drawn.getBoundingClientRect();
      const inner = panel.getBoundingClientRect();
      const quotes = [...panel.querySelectorAll('blockquote')];
      let over = -Infinity;
      let early = -Infinity;
      for (const part of day ? quotes : [cell.querySelector('.about-md')]) {
        const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let text = walk.nextNode(); text; text = walk.nextNode()) {
          const css = getComputedStyle(text.parentElement);
          [...text.data].forEach((letter, i) => {
            if (!letter.trim()) return;
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            early = Math.max(early, (box.left + edge - range.getBoundingClientRect().left) / scale);
            over = Math.max(over, (range.getBoundingClientRect().left + inkOf(letter, css) * scale - Math.min(inner.right, box.right - edge)) / scale);
          });
        }
      }
      return {
        over,
        early,
        out: quotes.length ? (quotes[0].getBoundingClientRect().left - box.left - edge) / scale : 0,
        gaps: quotes.map((quote) => Math.round((parseFloat(getComputedStyle(quote).paddingLeft) * 160) / rem) / 10),
        sizes: quotes.slice(0, 1).flatMap((quote) => [quote, ...quote.querySelectorAll('[data-size]')]).map((one) => Math.round((parseFloat(getComputedStyle(one).fontSize) * 160) / rem) / 10)
      };
    });
  }, where);
const citedFit = async (page, where, blocks, what, { roomy = () => false, tip = 0 } = {}) => {
  const most = (await rounding(page)) + tip;
  const found = await rested(() => citedIn(page, where), ({ over }) => over > most);
  const named = (wrong, tell) => found.flatMap((one, i) => (wrong(one, blocks[i]) ? [`${blocks[i].id}: ${tell(one)}`] : []));
  same(found.length, blocks.length, `${what}: quotes`);
  same(named(({ over }) => over > most, ({ over }) => `${over.toFixed(1)} px cut`), [], `${what}: letters cut`);
  same(named((one, { md }) => one.out < -0.5 || (md.startsWith('>') && one.out > 2 && !roomy(one)), ({ out }) => `${out.toFixed(1)} px`), [], `${what}: bars away from the edge`);
  same(named(({ gaps }) => gaps.some((gap) => gap < 4 || gap > 12), ({ gaps }) => `${gaps}`), [], `${what}: gaps`);
  same(await stepsIn(page, where), [], `${what}: larger letters under the words`);
};
const shelledFit = async (page, where, blocks, what) => {
  const italic = ({ md }) => md.includes(' *');
  const roomy = ({ gaps }) => gaps[0] === 12;
  await citedFit(page, where, blocks, what, { roomy, tip: blocks.some(italic) ? 0.7 : 0 });
  const named = (found, wrong) => found.flatMap((one, i) => (wrong(one, i) ? [`${blocks[i].id}: ${JSON.stringify(one)}`] : [])).slice(0, 6);
  same(named(await citedIn(page, where), ({ early }) => early > 0.5), [], `${what}: letters before the block`);
  const most = await rounding(page);
  same(named(await citedIn(page, where), ({ over }, i) => over > most && !italic(blocks[i])), [], `${what}: upright letters cut`);
  const marks = await marksOf(page, where);
  same(named(marks, ({ out }) => out > 0.5), [], `${what}: numbers cut`);
  same(named(marks, ({ over, share, grows }) => share < 0.745 && over < -1 && grows), [], `${what}: numbers too small`);
};
const headsIn = (page, where) =>
  page.evaluate((spots) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const inks = new Map();
    const inkOf = (letter, css) => {
      const font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const key = `${letter} ${font}`;
      if (inks.has(key)) return inks.get(key);
      const px = parseFloat(css.fontSize);
      const [side, unit] = [300, 100];
      const pen = Object.assign(document.createElement('canvas'), { width: side, height: 2 * unit }).getContext('2d', { willReadFrequently: true });
      pen.font = font;
      pen.scale(unit / px, unit / px);
      pen.fillText(letter, px, 1.5 * px);
      const { data } = pen.getImageData(0, 0, side, 2 * unit);
      let right = 0;
      for (let at = 3; at < data.length; at += 4) if (data[at] > 64) right = Math.max(right, (((at - 3) / 4) % side) + 1);
      inks.set(key, ((right - unit) * px) / unit);
      return inks.get(key);
    };
    return [...document.querySelectorAll(spots)].map((cell) => {
      const title = cell.querySelector('h3');
      const drawn = title.closest('.h-full');
      const scale = drawn.getBoundingClientRect().width / drawn.offsetWidth;
      const edge = parseFloat(getComputedStyle(drawn).borderLeftWidth) * scale;
      const box = drawn.getBoundingClientRect();
      const css = getComputedStyle(title);
      const range = document.createRange();
      const walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
      let over = -Infinity;
      let early = -Infinity;
      for (let text = walk.nextNode(); text; text = walk.nextNode()) {
        let line = -Infinity;
        [...text.data].forEach((letter, i) => {
          if (!letter.trim()) return;
          range.setStart(text, i);
          range.setEnd(text, i + 1);
          const { left, right, top } = range.getBoundingClientRect();
          const ink = left + inkOf(css.textTransform === 'uppercase' ? letter.toUpperCase() : letter, css) * scale;
          const first = top > line + 1;
          line = top;
          early = Math.max(early, (box.left + edge - left) / scale);
          over = Math.max(over, ((first ? ink : Math.min(ink, right)) - box.right + edge) / scale);
        });
      }
      const own = [title, title.parentElement].some((one) => /font|padding/.test(one.getAttribute('style') ?? ''));
      return { over, early, own, size: Math.round((parseFloat(css.fontSize) * 160) / rem) / 10 };
    });
  }, where);
const headsFit = async (page, where, blocks, what) => {
  const most = await rounding(page);
  const wrong = ({ over, early }) => over > most || early > 0.5;
  const found = await rested(() => headsIn(page, where), wrong);
  same(found.length, blocks.length, `${what}: titles`);
  same(found.flatMap((one, i) => (wrong(one) ? [`${blocks[i].id}: ${one.over.toFixed(1)} px over, ${one.early.toFixed(1)} px before`] : [])).slice(0, 8), [], `${what}: letters outside the block`);
  return found;
};
const writtenHeads = (blocks) => blocks.map(({ fill }) => ({ own: false, size: ['accent', 'image'].includes(fill) ? 18 : 14 }));
const setHeads = async (page, where) => (await headsIn(page, where)).map(({ own, size }) => ({ own, size }));
const setOf = (page, where) =>
  page.evaluate((spots) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    return [...document.querySelectorAll(spots)].map((cell) => {
      const words = cell.querySelector('.about-md');
      const root = words.closest('.h-full');
      const { borderLeftWidth } = getComputedStyle(root);
      const large = words.querySelector('[data-size]');
      const inset = words.querySelector('ul, ol, blockquote');
      return {
        own: [words, ...words.querySelectorAll('*')].filter((one) => one.dataset.flush !== undefined || one.dataset.mark !== undefined || /width|margin|font-size|gap/.test(one.getAttribute('style') ?? '')).length,
        side: Math.round(words.getBoundingClientRect().left - root.getBoundingClientRect().left - parseFloat(borderLeftWidth)),
        indent: inset ? Math.round(parseFloat(getComputedStyle(inset).paddingLeft) / rem) : 0,
        size: Math.round((parseFloat(getComputedStyle(large ?? words).fontSize) / rem) * 10) / 10
      };
    });
  }, where);
const asWritten = (blocks, text = 1) => blocks.map(({ kind, fill, md }) => ({ own: 0, side: fill === 'none' ? 0 : Math.round(12 * (kind === 'panel' ? text : 1)), indent: md.startsWith('>') ? 12 : md.startsWith('{') ? 0 : 20, size: md.startsWith('{') ? 28 : 14 }));
const indentsOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].map((cell) =>
      [...cell.querySelectorAll('[aria-live] :is(ul, ol, blockquote)')].map((el) => {
        const { paddingLeft, borderLeftWidth, listStyleType } = getComputedStyle(el);
        return `${el.localName} ${Math.round(parseFloat(paddingLeft) / parseFloat(getComputedStyle(document.documentElement).fontSize) * 16)} ${el.localName === 'blockquote' ? borderLeftWidth : listStyleType}`;
      }).join(', ')
    ), where);
const sizesOf = (page, where) =>
  page.evaluate((spots) => {
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    return [...document.querySelectorAll(spots)].map((cell) => [...cell.querySelectorAll('[aria-live] [data-size]')].map((el) => Math.round((parseFloat(getComputedStyle(el).fontSize) / root) * 10) / 10));
  }, where);
const KERNED = /^W by (0\.\d|1\.0)$/;
const marksOf = (page, where) =>
  page.evaluate((spots) =>
    [...document.querySelectorAll(spots)].map((cell) => {
      const day = cell.querySelector('[aria-live]');
      const panel = day ?? cell.querySelector('.about-md').closest('.h-full');
      const lists = [...panel.querySelectorAll('ol')];
      const list = lists.at(-1);
      if (!list) return { over: 0, out: 0, flush: false, small: false, share: 1, grows: false };
      const line = list.lastElementChild;
      const { fontSize } = getComputedStyle(line, '::marker');
      const probe = document.createElement('span');
      const flush = Boolean(list.closest('[data-flush]'));
      probe.textContent = `${list.start + list.children.length - 1}.${flush ? '' : ' '}`;
      probe.style.cssText = `position:absolute;white-space:pre;font-variant-numeric:tabular-nums;font-size:${fontSize}`;
      line.append(probe);
      const row = line.getBoundingClientRect();
      const over = probe.getBoundingClientRect().width - (flush ? row.width : row.left - panel.getBoundingClientRect().left - (day ? 0 : parseFloat(getComputedStyle(panel).borderLeftWidth)));
      const wide = probe.getBoundingClientRect().width;
      probe.textContent = probe.textContent.trim();
      const space = wide - probe.getBoundingClientRect().width;
      probe.style.fontSize = `${parseFloat(fontSize) * 1.03}px`;
      const grows = over - wide + space + probe.getBoundingClientRect().width <= 0.05;
      probe.remove();
      return { over: Math.round(over * 10) / 10, out: Math.round((over - space) * 10) / 10, flush, small: !flush && list.hasAttribute('data-mark'), share: Math.round((parseFloat(fontSize) / parseFloat(getComputedStyle(line).fontSize)) * 1000) / 1000, grows };
    }), where);
const uncut = async (page, where, count, what) => {
  const found = await cutOf(page, where);
  same(found.map(({ letters }) => letters), Array(count).fill(WIDEST.replaceAll(' ', '').length), `${what}: letters`);
  same(found.flatMap(({ wide, cut }, i) => (cut.length ? [`${i + 1}. of ${wide} px: ${cut}`] : [])), [], `${what}: letters cut`);
};

const fewLayouts = async ({ page, view }) => {
  const meter = await page.context().newCDPSession(page);
  await meter.send('Performance.enable');
  const layouts = async () => {
    const { metrics } = await meter.send('Performance.getMetrics');
    return Math.max(...['LayoutCount', 'RecalcStyleCount'].map((counted) => metrics.find(({ name }) => name === counted).value));
  };
  const opened = await layouts();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-kind] .about-md li').last().waitFor();
  await wait(500);
  const wide = await layouts();
  await page.setViewportSize({ width: 1000, height: view.height });
  await wait(500);
  const narrow = await layouts();
  same(await page.locator('[data-kind] .about-md > :is(ul, ol, blockquote)').count(), LISTS, 'lists and quotes');
  const found = { opening: wide - opened, narrower: narrow - wide };
  same(Object.entries(found).filter(([, count]) => !(count > 0 && count < 100)), [], 'layouts');
};

const CASES = {
  'page: no letter of a day is cut': {
    views: ALL,
    how: { blocks: WORDY },
    async run({ page }) {
      await uncut(page, PAGE, WORDY.length, 'page');
    }
  },
  'grid: no letter of a day is cut': {
    views: ['phone', 'turned phone at 125', 'tablet', 'tablet at 125', 'computer at 80'],
    how: { blocks: WORDY, edit: true },
    async run({ page }) {
      await uncut(page, GRID, WORDY.length, 'grid');
    }
  },
  'window: no letter of a day is cut': {
    views: ['phone', 'tablet', 'tablet at 125'],
    how: { blocks: WORDY, edit: true },
    async run({ page }) {
      for (const { id } of WORDY.filter(({ w }) => w < 3)) {
        await openWindow(page, id);
        await uncut(page, FACE, 1, `window of ${id}`);
        await closeWindow(page);
      }
    }
  },
  'page: a list and a quote in a day give up an indent that does not fit': {
    views: ['turned phone at 125', 'tablet at 125'],
    how: { blocks: INDENTED },
    async run({ page, view }) {
      const clean = async (what) => {
        const found = await cutOf(page, PAGE);
        same(found.flatMap(({ cut }, i) => (cut.length ? [`${INDENTED[i].id}: ${cut}`] : [])).slice(0, 4), [], what);
      };
      await clean('letters cut');
      const narrow = await indentsOf(page, PAGE);
      same(narrow.filter((found, i) => !(i % 4 < 2 ? /^(ul (0|20) disc|ol (0|20) decimal)$/ : /^blockquote (8|12) 2px$/).test(found)), [], 'marks and bars');
      same(narrow.slice(0, 4), ['ul 0 disc', 'ol 0 decimal', 'blockquote 12 2px', 'blockquote 8 2px'], 'indents that do not fit');
      await page.setViewportSize({ width: 1900, height: view.height });
      await wait(400);
      await clean('letters cut in a wide window');
      same((await indentsOf(page, PAGE)).slice(0, 4), ['ul 20 disc', 'ol 20 decimal', 'blockquote 12 2px', 'blockquote 12 2px'], 'in a wide window');
      await page.setViewportSize({ width: view.width, height: view.height });
      await wait(400);
      same(await indentsOf(page, PAGE), narrow, 'narrow again');
    }
  },
  'grid: a list and a quote in a day give up an indent that does not fit': {
    views: ['tablet at 125'],
    how: { blocks: INDENTED, edit: true },
    async run({ page }) {
      const found = await cutOf(page, GRID);
      same(found.flatMap(({ cut }, i) => (cut.length ? [`${INDENTED[i].id}: ${cut}`] : [])).slice(0, 4), [], 'letters cut');
    }
  },
  'page: the numbers of a list in a day are not cut': {
    views: ['tablet', 'computer', 'computer at 80', 'tablet at 125'],
    how: { blocks: NUMBERED },
    async run({ page }) {
      const marks = await marksOf(page, PAGE);
      same(marks.length, NUMBERED.length, 'lists');
      same(marks.flatMap(({ over }, i) => (over > 0.1 ? [`${NUMBERED[i].font} ${NUMBERED[i].md.slice(0, 4)} by ${over}`] : [])), [], 'numbers cut');
      same(marks.flatMap(({ over, small }, i) => (small && over < -2.1 ? [`${NUMBERED[i].font} ${NUMBERED[i].md.slice(0, 4)} by ${-over}`] : [])), [], 'numbers smaller than their room');
      same([marks[0].small, marks[1].small], [false, true], 'made smaller');
    }
  },
  'page: numbers under three quarters of the words stand at full size without an indent': {
    views: ['turned phone at 125', 'tablet at 125', 'computer', 'computer at 80'],
    how: { blocks: FLOORED },
    async run({ page }) {
      floorKept(await marksOf(page, PAGE));
    }
  },
  'grid: numbers under three quarters of the words stand at full size without an indent': {
    views: ['tablet at 125', 'computer'],
    how: { blocks: FLOORED, edit: true },
    async run({ page }) {
      floorKept(await marksOf(page, GRID));
    }
  },
  'grid: the numbers of a list in a day are not cut': {
    views: ['computer'],
    how: { blocks: NUMBERED, edit: true },
    async run({ page }) {
      same((await marksOf(page, GRID)).flatMap(({ over }, i) => (over > 0.1 ? [`${NUMBERED[i].font} ${NUMBERED[i].md.slice(0, 4)} by ${over}`] : [])), [], 'numbers cut');
    }
  },
  'page: a list and a quote of two columns give up an indent that does not fit': {
    views: ['tablet at 125', 'tablet'],
    how: { blocks: TWO, cols: 32 },
    async run({ page, view }) {
      const found = await cutOf(page, PAGE);
      same(found.flatMap(({ cut }, i) => (cut.length ? [`${TWO[i].id}: ${cut}`] : [])).slice(0, 4), [], 'letters cut');
      const lists = view.size === 125 ? ['ul 0 disc', 'ol 0 decimal'] : ['ul 20 disc', 'ol 20 decimal'];
      same((await indentsOf(page, PAGE)).slice(0, 4), [...lists, 'blockquote 12 2px', 'blockquote 12 2px'], 'indents');
    }
  },
  'page: a list and a quote in a day keep an indent that fits': {
    views: ALL,
    how: { blocks: LOOSE },
    async run({ page }) {
      same(await indentsOf(page, PAGE), ['ul 20 disc', 'ul 20 disc', 'blockquote 12 2px', 'blockquote 12 2px'], 'indents');
    }
  },
  'page: a large letter in the quote of a day fits beside the bar': {
    views: ['turned phone at 125', 'tablet at 125', 'tablet'],
    how: { blocks: LARGE },
    async run({ page, view }) {
      const clean = async (what) => {
        const found = await cutOf(page, PAGE);
        same(found.flatMap(({ cut }, i) => (cut.every((one) => i % 4 === 3 && KERNED.test(one)) ? [] : [`${LARGE[i].id}: ${cut}`])).slice(0, 4), [], what);
        same((await indentsOf(page, PAGE)).filter((found) => !/^blockquote (8|12) 2px(, blockquote (8|12) 2px)?$/.test(found)), [], `${what}: bars`);
      };
      await clean('letters cut');
      const narrow = await sizesOf(page, PAGE);
      same(narrow.filter(([size]) => size < 14), [], 'smaller than the words');
      await page.setViewportSize({ width: 1900, height: view.height });
      await wait(400);
      same((await sizesOf(page, PAGE)).slice(0, 2), [[28], [21, 28]], 'sizes in a wide window');
      await page.setViewportSize({ width: view.width, height: view.height });
      await wait(400);
      await clean('letters cut, narrow again');
      same(await sizesOf(page, PAGE), narrow, 'sizes, narrow again');
    }
  },
  'grid: a large letter in the quote of a day fits beside the bar': {
    views: ['tablet at 125'],
    how: { blocks: LARGE, edit: true },
    async run({ page }) {
      const found = await cutOf(page, GRID);
      same(found.flatMap(({ cut }, i) => (cut.every((one) => i % 4 === 3 && KERNED.test(one)) ? [] : [`${LARGE[i].id}: ${cut}`])).slice(0, 4), [], 'letters cut');
    }
  },
  'page: no letter of a quote in a narrow day is cut': {
    views: ['small tablet', 'tablet', SMALLEST],
    how: { blocks: CITED, cols: 32 },
    run: ({ page }) => citedFit(page, PAGE, CITED, 'page')
  },
  'grid: no letter of a quote in a narrow day is cut': {
    views: ['small tablet', 'tablet', SMALLEST],
    how: { blocks: CITED, cols: 32, edit: true },
    run: ({ page }) => citedFit(page, GRID, CITED, 'grid')
  },
  'window: no letter of a quote in a narrow day is cut': {
    views: ['small tablet', 'tablet', SMALLEST],
    how: { blocks: CITED, cols: 32, edit: true },
    async run({ page }) {
      for (const one of CITED.slice(0, 12)) {
        await openWindow(page, one.id);
        await citedFit(page, FACE, [one], `window of ${one.id}`);
        await closeWindow(page);
      }
    }
  },
  'page: a quote in a day that fits keeps its indent and its size': {
    views: ['small tablet', 'computer'],
    how: { blocks: CITED_FITS, cols: 32 },
    async run({ page }) {
      const found = await citedIn(page, PAGE);
      same(found.map(({ gaps, sizes }) => [...gaps, ...sizes]), CITED_FITS.map(({ md }) => (md.includes('2xl') ? [12, 14, 28] : [12, 14])), 'indents and sizes');
    }
  },
  'page: a quote, a list and plain words of a narrow text block or panel are whole and inside it': {
    views: ['small tablet', 'tablet', SMALLEST, 'small tablet at 80'],
    how: { blocks: SHELLED, cols: 32 },
    run: ({ page }) => shelledFit(page, PAGE, SHELLED, 'page')
  },
  'grid: a quote, a list and plain words of a narrow text block or panel are whole and inside it': {
    views: ['small tablet', 'tablet', SMALLEST, 'small tablet at 80'],
    how: { blocks: SHELLED, cols: 32, edit: true },
    run: ({ page }) => shelledFit(page, GRID, SHELLED, 'grid')
  },
  'window: a quote, a list and plain words of a narrow panel are whole and inside it': {
    views: ['small tablet', 'tablet', SMALLEST, 'small tablet at 80'],
    how: { blocks: SHELLED, cols: 32, edit: true },
    async run({ page }) {
      for (const one of SHELLED.filter(({ kind }) => kind === 'panel').filter((_, i) => i % 3 === 0)) {
        await openWindow(page, one.id);
        await shelledFit(page, FACE, [one], `window of ${one.id}`);
        await closeWindow(page);
      }
    }
  },
  'page: the title of a narrow panel is whole and inside it': {
    views: ['small tablet', 'tablet', SMALLEST, 'small tablet at 80'],
    how: { blocks: HEADED, cols: 32 },
    run: ({ page }) => headsFit(page, PAGE, HEADED, 'page')
  },
  'grid: the title of a narrow panel is whole and inside it': {
    views: ['small tablet', 'tablet', SMALLEST],
    how: { blocks: HEADED, cols: 32, edit: true },
    run: ({ page }) => headsFit(page, GRID, HEADED, 'grid')
  },
  'window: the title of a narrow panel is whole and inside it': {
    views: ['tablet', SMALLEST],
    how: { blocks: HEADED, cols: 32, edit: true },
    async run({ page }) {
      for (const one of HEADED.filter((_, i) => i % 4 === 0)) {
        await openWindow(page, one.id);
        await headsFit(page, FACE, [one], `window of ${one.id}`);
        await closeWindow(page);
      }
    }
  },
  'page: a title of a panel that fits keeps its size and padding': {
    views: ['small tablet', 'computer'],
    how: { blocks: HEADED_FITS, cols: 32 },
    async run({ page }) {
      same(await setHeads(page, PAGE), writtenHeads(HEADED_FITS), 'looks');
    }
  },
  'page: the title of a panel goes by the room at every width': {
    views: [SMALLEST],
    how: { blocks: HEADED.map((b) => ({ ...b, h: 8, row: 1 + Math.floor((b.row - 1) / 40) * 8 })), cols: 32 },
    async run({ page, view }) {
      const narrow = await headsFit(page, PAGE, HEADED, 'narrow');
      for (const width of [1024, 1366, 1900]) {
        await page.setViewportSize({ width, height: view.height });
        await wait(300);
        await headsFit(page, PAGE, HEADED, `${width} wide`);
      }
      await page.setViewportSize({ width: 390, height: view.height });
      await wait(400);
      same(await setHeads(page, PAGE), writtenHeads(HEADED), 'looks on a phone');
      await page.setViewportSize({ width: view.width, height: view.height });
      await wait(400);
      same(await headsIn(page, PAGE), narrow, 'narrow again');
    }
  },
  'page: words that fit in a text block or a panel keep their indent, size and padding': {
    views: ['small tablet', 'computer'],
    how: { blocks: SHELLED_FITS, cols: 32 },
    async run({ page, view }) {
      same(await setOf(page, PAGE), asWritten(SHELLED_FITS), 'looks');
      await page.setViewportSize({ width: 780, height: view.height });
      await wait(300);
      await page.setViewportSize({ width: 1900, height: view.height });
      await wait(400);
      same(await setOf(page, PAGE), asWritten(SHELLED_FITS), 'looks in a wide window');
    }
  },
  'page: a narrow text block or panel that grows wide gets its indent, size and padding back': {
    views: ['small tablet at 125'],
    how: { blocks: SHELLED_FITS.map((b) => ({ ...b, w: 1 })).map((b, i) => ({ ...b, h: 8, col: 1 + (i % 8), row: 1 + Math.floor(i / 8) * 8 })), cols: 8 },
    async run({ page, view }) {
      const narrow = await setOf(page, PAGE);
      await page.setViewportSize({ width: 1900, height: view.height });
      await wait(400);
      same(await setOf(page, PAGE), asWritten(SHELLED_FITS, 1.25), 'looks in a wide window');
      await page.setViewportSize({ width: view.width, height: view.height });
      await wait(400);
      same(await setOf(page, PAGE), narrow, 'looks, narrow again');
    }
  },
  'page: a large letter in the quote of a day that fits keeps its size': {
    views: ALL,
    how: { blocks: LARGE_FITS },
    async run({ page }) {
      same(await sizesOf(page, PAGE), [[28], [28], [21, 17.5], [21, 17.5]], 'sizes');
    }
  },
  'page: large text in the words of a day is not cut': {
    views: ['turned phone at 125', 'tablet at 125', 'tablet'],
    how: { blocks: BIG_WORDS },
    async run({ page, view }) {
      const clean = async (what) => same((await cutOf(page, PAGE)).flatMap(({ cut }, i) => (cut.length ? [`${BIG_WORDS[i].id}: ${cut}`] : [])).slice(0, 8), [], what);
      await clean('letters cut');
      const narrow = await sizesOf(page, PAGE);
      await page.setViewportSize({ width: 1900, height: view.height });
      await wait(400);
      same(await sizesOf(page, PAGE), BIG_WORDS.map((_, i) => [[28], [28], [32], [21, 28]][i % 4]), 'sizes in a wide window');
      await page.setViewportSize({ width: view.width, height: view.height });
      await wait(400);
      await clean('letters cut, narrow again');
      same(await sizesOf(page, PAGE), narrow, 'sizes, narrow again');
    }
  },
  'grid: large text in the words of a day is not cut': {
    views: ['tablet at 125'],
    how: { blocks: BIG_WORDS, edit: true },
    async run({ page }) {
      same((await cutOf(page, GRID)).flatMap(({ cut }, i) => (cut.length ? [`${BIG_WORDS[i].id}: ${cut}`] : [])).slice(0, 8), [], 'letters cut');
    }
  },
  'page: the play sign of a clip is white in every text colour': {
    views: ['tablet', 'computer'],
    how: { blocks: SIGNS },
    async run({ page }) {
      same(await signsOf(page, PAGE), SIGNS.map(() => 'rgb(255, 255, 255)'), 'signs');
    }
  },
  'grid: the play sign of a clip is white in every text colour': {
    views: ['tablet', 'computer'],
    how: { blocks: SIGNS, edit: true },
    async run({ page }) {
      same(await signsOf(page, GRID), SIGNS.map(() => 'rgb(255, 255, 255)'), 'signs');
    }
  },
  'page: the length of a clip is white in every text colour': {
    views: ['tablet', 'computer'],
    how: { blocks: LENGTHS },
    async run({ page }) {
      same(await lengthsOf(page, PAGE, LENGTHS.length), LENGTHS.map(() => '0:12 rgb(255, 255, 255)'), 'lengths');
    }
  },
  'page: the days of a painted schedule read in the light theme': {
    views: ['turned phone', 'tablet', 'tablet at 125', 'computer at 80', 'computer'],
    how: { blocks: PAINTED, theme: 'light' },
    async run({ page }) {
      await readable(page, PAGE, 'as it opens');
      for (const d of ['mo', 'sa']) {
        await page.evaluate((name) => document.querySelectorAll(`[data-kind] [role=radio][aria-label=${name}]`).forEach((day) => day.click()), d);
        await readable(page, PAGE, `${d} picked`);
      }
      for (const [i, { id }] of PAINTED.entries()) {
        if (i < 5) continue;
        await page.locator(PAGE).nth(i).getByRole('radio', { name: 'sa', exact: true }).focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.activeElement.matches(':focus-visible[aria-label=su]'));
        const pick = async () => {
          const rows = await inksOf(page, PAGE);
          return [rows[i][6].ink === rows[0][5].ink, rows[i][6].contrast >= 4.5];
        };
        for (let tries = 0; tries < 20 && !(await pick()).every(Boolean); tries += 1) await wait(100);
        same(await pick(), [true, true], `su with focus in ${id}`);
      }
    }
  },
  'grid: the days of a painted schedule read in the light theme': {
    views: ['phone', 'tablet', 'computer'],
    how: { blocks: PAINTED, edit: true, theme: 'light' },
    async run({ page }) {
      await readable(page, GRID, 'grid');
    }
  },
  'page: the controls of a painted block read in the light theme': {
    views: ['tablet', 'computer'],
    how: { blocks: WARES, theme: 'light' },
    async run({ page, view }) {
      const off = page.locator('button[aria-label="cannot play this sound"]:disabled');
      await off.nth(Object.keys(PAINTS).length - 1).waitFor();
      await settled(page, PAGE, 'as it opens');
      await page.evaluate(() => document.addEventListener('dragstart', (e) => e.preventDefault()));
      const all = page.locator('[data-ware]');
      const count = WARE_NAMES.length;
      const looks = {};
      for (let i = 0; i < (await all.count()); i += 1) {
        const one = all.nth(i);
        const name = WARE_NAMES[i % count];
        const states = {
          ...(name === 'button without a link' || name === 'broken play' ? {} : { focus: () => one.focus() }),
          ...(view.touch ? {} : { hover: () => one.hover({ force: true }), press: () => page.mouse.down() })
        };
        for (const [state, go] of Object.entries(states)) {
          await go();
          const look = async () => {
            const { ink, ground, contrast } = (await waresOf(page, PAGE))[i];
            return { ink, ground, reads: contrast >= 4.5 };
          };
          const key = `${name} ${state}`;
          if (i < count) {
            await wait(200);
            looks[key] = await look();
          }
          for (let tries = 0; tries < 20 && JSON.stringify(await look()) !== JSON.stringify(looks[key]); tries += 1) await wait(50);
          same(await look(), { ...looks[key], reads: true }, `${key}, block ${Math.floor(i / count) + 1}`);
        }
        if (!view.touch) {
          await page.mouse.move(view.width * 0.7, 6);
          await page.mouse.up();
        }
      }
    }
  },
  'grid: the controls of a painted block read in the light theme': {
    views: ['tablet', 'computer'],
    how: { blocks: WARES, edit: true, theme: 'light' },
    async run({ page }) {
      await settled(page, GRID, 'grid');
    }
  },
  'page: the days of a schedule stand apart, and a tap picks each': {
    views: ALL,
    how: { blocks: SCHEDULES },
    async run({ page, view }) {
      apart(await rowsOf(page, PAGE), SCHEDULES.length, 'page');
      for (const [i, { w }] of SCHEDULES.entries()) {
        if (w > 4 || i > 6) continue;
        const cell = page.locator(PAGE).nth(i);
        for (const d of DAYS) {
          const day = cell.getByRole('radio', { name: d, exact: true });
          await day.scrollIntoViewIfNeeded();
          const { left, right, top, bottom } = (await rowsOf(page, PAGE))[i].days[DAYS.indexOf(d)].box;
          const spot = [(left + right) / 2, (top + bottom) / 2];
          await (view.touch ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
          await page.waitForFunction(([at, n, words]) => document.querySelectorAll(at)[n].querySelector('[aria-live]').textContent === words, [PAGE, i, `moss ${d}`]);
          const { days } = (await rowsOf(page, PAGE))[i];
          same(days.filter(({ on }) => on).map(({ name }) => name), [d], `picked in ${i + 1}.`);
          if (days[0].drawn[0].text === 'm') same(days.filter(({ look }) => look !== days[(DAYS.indexOf(d) + 1) % 7].look).map(({ name }) => name), [d], `looks picked in ${i + 1}.`);
        }
        await cell.getByRole('radio', { name: 'su', exact: true }).focus();
        for (const [key, d] of [['ArrowRight', 'mo'], ['ArrowDown', 'tu'], ['End', 'su'], ['ArrowLeft', 'sa'], ['Home', 'mo'], ['ArrowUp', 'su']]) {
          await page.keyboard.press(key);
          same(await page.evaluate(() => document.activeElement.id.split('-').at(-1)), d, `${key} in ${i + 1}.`);
        }
      }
    }
  },
  'grid: the days of a schedule stand apart': {
    views: ALL,
    how: { blocks: SCHEDULES, edit: true },
    async run({ page }) {
      apart(await rowsOf(page, GRID), SCHEDULES.length, 'grid');
    }
  },
  'window: the days of a schedule stand apart': {
    views: ['phone', 'tablet', 'tablet at 125', 'computer at 80'],
    how: { blocks: SCHEDULES, edit: true },
    async run({ page }) {
      for (const { id } of SCHEDULES.slice(0, 5)) {
        await openWindow(page, id);
        apart(await rowsOf(page, FACE), 1, `window of ${id}`);
        await closeWindow(page);
      }
    }
  },
  'page: the days follow the room of their row, the same way down and up': {
    views: ['computer', 'computer at 80'],
    how: { blocks: SCHEDULES },
    async run({ page }) {
      const wides = Array.from({ length: 24 }, (_, i) => 1500 - i * 31);
      const seen = [];
      for (const width of [...wides, ...wides.toReversed()]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const rows = await rowsOf(page, PAGE);
        apart(rows, SCHEDULES.length, `page of ${width}`);
        seen.push(rows.map(formOf).join('|'));
      }
      same(seen.slice(0, 24), seen.slice(24).toReversed(), 'forms on the way up');
      same(new Set(seen).size > 1, true, 'forms that change');
    }
  },
  'page: a long word stays inside every kind of block': {
    views: ALL,
    how: { blocks: TITLED },
    async run({ page, view, name }) {
      const found = await linesOf(page, PAGE, [WORD]);
      same(found.length, shownIn(name, TITLED).length, 'titles');
      same(found.filter(({ kind }) => kind === 'socials').length, view.width < 768 ? 0 : 3, 'socials, which a page this narrow leaves out');
      inside(found, found.length, 'page');
      if (view.width >= 560) same(broken(found) >= found.length / 2, true, `titles that take more lines, ${broken(found)}`);
      same(found.every(({ all }) => all.endsWith(WORD)), true, 'a broken word is one word');
    }
  },
  'grid: a long word stays inside every kind of block': {
    views: ['phone', 'turned phone', 'tablet', 'tablet at 125', 'computer at 80'],
    how: { blocks: TITLED, edit: true },
    async run({ page, view }) {
      const found = await linesOf(page, GRID, [WORD]);
      same(found.length, TITLED.length, 'titles');
      inside(found, found.length, 'grid');
      same(found.filter(({ box, lines }) => lines[0].top < box.top - 0.5).map(({ text }) => text), [], 'titles that begin above their block');
    }
  },
  'window: a long word stays inside every kind of block': {
    views: ['phone', 'tablet', 'tablet at 125'],
    how: { blocks: TITLED, edit: true },
    async run({ page, view }) {
      for (const { id } of TITLED) {
        await openWindow(page, id);
        inside(await linesOf(page, FACE, [WORD]), 1, `window of ${id}`);
        await closeWindow(page);
      }
    }
  },
  'page: an address, a hyphen, a script without spaces and emoji stay inside': {
    views: ['turned phone', 'tablet', 'computer'],
    how: { blocks: STRANGE },
    async run({ page }) {
      inside(await linesOf(page, PAGE, ODD), STRANGE.length, 'page');
    }
  },
  'page: a word that fits is never broken': {
    views: ['tablet', 'computer', 'phone'],
    how: { blocks: FITTING },
    async run({ page, name }) {
      const found = await linesOf(page, PAGE, [SHORT]);
      same(found.length, shownIn(name, FITTING).length, 'titles');
      wholeWords(found, 'page');
    }
  },
  'page: the icon of a button is whole at every label': {
    views: ALL,
    how: { blocks: ICONS },
    async run({ page }) {
      const icons = await page.evaluate((spots) => [...document.querySelectorAll(spots)].map((svg) => svg.getBoundingClientRect()).map(({ width, height }) => `${width.toFixed(1)} by ${height.toFixed(1)}`), `${PAGE} a svg`);
      same(icons.length, 24, 'icons');
      same(icons.filter((size) => size !== '12.0 by 12.0'), [], 'icons that are not whole');
    }
  },
  'page: the rows of a buttons block show their whole labels': {
    views: ALL,
    how: { blocks: ROWS },
    async run({ page, view }) {
      same(await rowsIn(page, PAGE), [], 'page');
      if (view.width >= 560) same(broken(await linesOf(page, PAGE, [WORD])) >= 2, true, 'labels that take more lines');
    }
  },
  'grid: the rows of a buttons block show their whole labels': {
    views: ['turned phone', 'tablet', 'tablet at 125', 'computer'],
    how: { blocks: ROWS, edit: true },
    async run({ page }) {
      same(await rowsIn(page, GRID), [], 'grid');
    }
  },
  'grid: the label of a button without a link breaks inside the block': {
    views: ['turned phone', 'tablet', 'tablet at 125', 'computer'],
    how: { blocks: LABELS, edit: true },
    async run({ page }) {
      const found = await linesOf(page, GRID, [WORD]);
      inside(found, LABELS.length, 'grid');
      same(broken(found), LABELS.length, 'labels of more than one line');
      same(await page.locator(`${GRID} span[data-link]`).count(), LABELS.length, 'labels that are no links');
    }
  },
  'page: a button of several lines has its padding and the corners of a card': {
    views: ['turned phone', 'tablet', 'tablet at 80', 'tablet at 125', 'computer'],
    how: { blocks: SHAPED, shape: 'bubble' },
    async run({ page }) {
      shaped(await shapesIn(page, PAGE), 'page');
    }
  },
  'grid: a button of several lines has its padding and the corners of a card, after a turn too': {
    views: ['tablet', 'tablet at 125', 'computer'],
    how: { blocks: SHAPED, shape: 'bubble', edit: true },
    async run({ page, view }) {
      shaped(await shapesIn(page, GRID), 'grid');
      await page.setViewportSize({ width: Math.round(view.width * 0.85), height: view.height });
      await wait(700);
      shaped(await shapesIn(page, GRID), 'narrower grid');
    }
  },
  'window: a button of several lines has its padding and the corners of a card': {
    views: ['tablet'],
    how: { blocks: SHAPED, shape: 'bubble', edit: true },
    async run({ page }) {
      const found = [];
      for (const { id } of SHAPED) {
        await openWindow(page, id);
        found.push(...(await shapesIn(page, FACE)));
        await closeWindow(page);
      }
      shaped(found, 'window');
    }
  },
  'page: a block without room for four letters beside the icon has the narrow form, at any number of columns': {
    views: ['turned phone at 125', 'tablet', SMALLEST, 'computer'],
    how: { blocks: ROOMS, cols: 32 },
    async run({ page }) {
      const found = await formsIn(page, PAGE);
      same(found.some(({ narrow }) => narrow === true), true, 'narrow blocks');
      formed(found, 'page');
    }
  },
  'grid: a block without room for four letters beside the icon has the narrow form, at any number of columns': {
    views: ['tablet', SMALLEST, 'computer'],
    how: { blocks: ROOMS, cols: 32, edit: true },
    async run({ page }) {
      formed(await formsIn(page, GRID), 'grid');
    }
  },
  'page: a button with its icon beside the words has at least four letters to a line': {
    views: ['computer', 'wide computer'],
    how: { blocks: LETTERED, cols: 32 },
    async run({ page }) {
      const found = await linesOf(page, PAGE, [WORD]);
      same(found.length, LETTERED.length, 'labels');
      same(found.map(({ lines }) => lines.slice(0, -1).map(({ text }) => text).filter((text) => text.length < 4)).flat(), [], 'short lines');
    }
  },
  'page: a block of one column with room looks like any other': {
    views: ['computer', 'wide computer'],
    how: { blocks: SMALL, cols: 8 },
    async run({ page }) {
      const found = await formsIn(page, PAGE);
      same(found.filter(({ narrow }) => narrow !== false).length, 0, 'narrow blocks');
      formed(found, 'page');
    }
  },
  'grid: a block of one column with room looks like any other': {
    views: ['computer', 'wide computer'],
    how: { blocks: SMALL, cols: 8, edit: true },
    async run({ page }) {
      const found = await formsIn(page, GRID);
      same(found.filter(({ narrow }) => narrow !== false).length, 0, 'narrow blocks');
      formed(found, 'grid');
    }
  },
  'page: a block of one column without room for four letters at text 125 has the narrow form': {
    views: ['computer at 125'],
    how: { blocks: SMALL, cols: 8 },
    run: ({ page }) => narrowed(page, PAGE, 'page')
  },
  'grid: a block of one column without room for four letters at text 125 has the narrow form': {
    views: ['computer at 125'],
    how: { blocks: SMALL, cols: 8, edit: true },
    run: ({ page }) => narrowed(page, GRID, 'grid')
  },
  'page: a block one column too narrow for four letters at text 110 and 125 has the narrow form, the next one the wide': {
    views: ['computer at 110', 'computer at 125'],
    how: { blocks: STEPS, cols: 32 },
    run: ({ page }) => steppedForm(page, PAGE, 'page')
  },
  'grid: a block one column too narrow for four letters at text 110 and 125 has the narrow form, the next one the wide': {
    views: ['computer at 110', 'computer at 125'],
    how: { blocks: STEPS, cols: 32, edit: true },
    run: ({ page }) => steppedForm(page, GRID, 'grid')
  },
  'page: the words of a quote stand apart from its bar': {
    views: [...ALL, SMALLEST],
    how: { blocks: QUOTES },
    async run({ page }) {
      same(await gapsIn(page, PAGE), [], 'page');
    }
  },
  'grid: the words of a quote stand apart from its bar': {
    views: ['turned phone', 'tablet', 'tablet at 125', 'computer', SMALLEST],
    how: { blocks: QUOTES, edit: true },
    async run({ page }) {
      same(await gapsIn(page, GRID), [], 'grid');
    }
  },
  'window: the words of a quote stand apart from its bar and stay inside': {
    views: ['tablet', SMALLEST],
    how: { blocks: QUOTES, edit: true },
    async run({ page }) {
      for (const { id } of QUOTES) {
        await openWindow(page, id);
        same(await gapsIn(page, FACE), [], `window of ${id}`);
        inside(await linesOf(page, FACE, [WORD]), 2, `window of ${id}`, await rounding(page));
        await closeWindow(page);
      }
    }
  },
  'page: the words and the name of a quote stay inside': {
    views: [...ALL, SMALLEST],
    how: { blocks: QUOTES },
    async run({ page }) {
      inside(await linesOf(page, PAGE, [WORD]), QUOTES.length * 2, 'page', await rounding(page));
      same(await page.evaluate((spots) => [...document.querySelectorAll(spots)].filter((quote) => parseFloat(getComputedStyle(quote).borderLeftWidth) !== 2).length, `${PAGE} blockquote`), 0, 'quotes without their bar');
    }
  },
  'grid: the words and the name of a quote stay inside': {
    views: ['turned phone', 'turned phone at 125', 'tablet', 'tablet at 125', 'narrow tablet at 80', SMALLEST],
    how: { blocks: QUOTES, edit: true },
    async run({ page }) {
      inside(await linesOf(page, GRID, [WORD]), QUOTES.length * 2, 'grid', await rounding(page));
    }
  },
  'page: the words and the name of a quote stay inside on a page of 32 columns, smaller where a letter has no room': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: EDGED, cols: 32 },
    async run({ page }) {
      await edgesFit(page, PAGE, EDGED.length, await rounding(page));
    }
  },
  'grid: the words and the name of a quote stay inside on a page of 32 columns, smaller where a letter has no room': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: EDGED, cols: 32, edit: true },
    async run({ page }) {
      await edgesFit(page, GRID, EDGED.length, await rounding(page));
    }
  },
  'page: the words and the name of a quote stay inside on a page of 8 columns, smaller where a letter has no room': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: EDGED_WIDE, cols: 8 },
    async run({ page }) {
      await edgesFit(page, PAGE, EDGED_WIDE.length, await rounding(page));
    }
  },
  'grid: the words and the name of a quote stay inside on a page of 8 columns, smaller where a letter has no room': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: EDGED_WIDE, cols: 8, edit: true },
    async run({ page }) {
      await edgesFit(page, GRID, EDGED_WIDE.length, await rounding(page));
    }
  },
  'page: a larger letter of a quote is never smaller than the words beside it on a page of 32 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: STEPPED, cols: 32 },
    async run({ page }) {
      await steppedFit(page, PAGE, STEPPED.length);
    }
  },
  'page: a larger letter of a quote is never smaller than the words beside it on a page of 8 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: STEPPED, cols: 8 },
    async run({ page }) {
      await steppedFit(page, PAGE, STEPPED.length);
    }
  },
  'page: a list and a quote in a quote give up an indent that does not fit on a page of 32 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: INSET, cols: 32 },
    async run({ page }) {
      await insetFit(page, PAGE, INSET.length);
    }
  },
  'page: a list and a quote in a quote give up an indent that does not fit on a page of 16 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: INSET, cols: 16 },
    async run({ page }) {
      await insetFit(page, PAGE, INSET.length);
    }
  },
  'grid: a larger letter of a quote is never smaller than the words beside it on a page of 32 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: STEPPED, cols: 32, edit: true },
    async run({ page }) {
      await steppedFit(page, GRID, STEPPED.length);
    }
  },
  'grid: a larger letter of a quote is never smaller than the words beside it on a page of 8 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: STEPPED, cols: 8, edit: true },
    async run({ page }) {
      await steppedFit(page, GRID, STEPPED.length);
    }
  },
  'grid: a list and a quote in a quote give up an indent that does not fit on a page of 32 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: INSET, cols: 32, edit: true },
    async run({ page }) {
      await insetFit(page, GRID, INSET.length);
    }
  },
  'grid: a list and a quote in a quote give up an indent that does not fit on a page of 16 columns': {
    views: ['narrow tablet at 80', 'small tablet', 'small tablet at 125'],
    how: { blocks: INSET, cols: 16, edit: true },
    async run({ page }) {
      await insetFit(page, GRID, INSET.length);
    }
  },
  'page: a larger letter in a narrow quote is drawn no larger than the room': {
    views: ['small tablet', 'tablet', 'tablet at 125'],
    how: { blocks: LARGER },
    async run({ page, view }) {
      await largerFit(page, PAGE);
      const narrow = await quoteSizesOf(page, PAGE);
      same(await stepsIn(page, PAGE), [], 'larger letters under the words');
      if (view.size > 100) return;
      await page.setViewportSize({ width: 1900, height: view.height });
      await wait(400);
      same(await quoteSizesOf(page, PAGE), LARGER.map((_, i) => LARGER_SIZES[i % 4]), 'sizes in a wide window');
      await page.setViewportSize({ width: view.width, height: view.height });
      await wait(400);
      same(await quoteSizesOf(page, PAGE), narrow, 'sizes, narrow again');
    }
  },
  'grid: a larger letter in a narrow quote is drawn no larger than the room': {
    views: ['small tablet at 125', 'tablet'],
    how: { blocks: LARGER, edit: true },
    async run({ page }) {
      await largerFit(page, GRID);
    }
  },
  'page: the widest letters of a quote stay inside': {
    views: ['small tablet', 'tablet', 'tablet at 125'],
    how: { blocks: BROAD_QUOTES },
    async run({ page }) {
      inside(await linesOf(page, PAGE, [BROAD]), BROAD_QUOTES.length * 2, 'page', await rounding(page));
    }
  },
  'grid: the widest letters of a quote stay inside': {
    views: ['small tablet', 'tablet at 125'],
    how: { blocks: BROAD_QUOTES, edit: true },
    async run({ page }) {
      inside(await linesOf(page, GRID, [BROAD]), BROAD_QUOTES.length * 2, 'grid', await rounding(page));
    }
  },
  'page: the widest letter of a quote stays inside the drawn edge on every tablet': {
    views: ['narrow tablet at 80', 'small tablet', SMALLEST],
    how: { blocks: EDGED },
    async run({ page }) {
      await edgesFit(page, PAGE, EDGED.length, await rounding(page));
    }
  },
  'grid: the widest letter of a quote stays inside the drawn edge on every tablet': {
    views: ['narrow tablet at 80', 'small tablet', SMALLEST],
    how: { blocks: EDGED, edit: true },
    async run({ page }) {
      await edgesFit(page, GRID, EDGED.length, await rounding(page));
    }
  },
  'page: joined letters come apart only in a word that breaks inside itself': {
    views: ['tablet', 'tablet at 125', 'computer', 'wide computer'],
    how: { blocks: JOINTS },
    async run({ page }) {
      await jointsFit(page, PAGE, JOINTS, await rounding(page));
    }
  },
  'grid: joined letters come apart only in a word that breaks inside itself': {
    views: ['tablet', 'computer'],
    how: { blocks: JOINTS.filter((b) => b.kind !== 'text'), edit: true },
    async run({ page }) {
      await jointsFit(page, GRID, JOINTS.filter((b) => b.kind !== 'text'), await rounding(page));
    }
  },
  'page: fi, fl and arrows come apart like every other joined pair': {
    views: ['tablet', 'computer'],
    how: { blocks: PAIRS },
    async run({ page }) {
      await jointsFit(page, PAGE, PAIRS, await rounding(page));
    }
  },
  'page: a joined word that fits a narrow quote without background stays inside its border': {
    views: ['small tablet', 'tablet', 'computer'],
    how: { blocks: FITTED },
    async run({ page }) {
      await jointsFit(page, PAGE, FITTED, await rounding(page));
      same((await jointsIn(page, PAGE)).some(({ whole }) => whole), true, 'a quote keeps its joined letters');
      const tips = await edgesIn(page, PAGE);
      same(tips.filter(({ tip, beside, clipped }) => tip > 3.2 || beside <= 0 || clipped).map(({ at, tip, beside, clipped }) => `${at}: tip ${tip.toFixed(1)} px over, ${beside.toFixed(1)} px before the next block, ${clipped}`), [], 'the slanted tip of a last letter');
    }
  },
  'joined letters follow the width of the window': {
    views: ['computer'],
    how: { blocks: WHOLES },
    async run({ page }) {
      await jointsFit(page, PAGE, WHOLES, 0.5);
      same(await page.locator('[data-cut]').count(), 0, 'cut words in wide blocks');
      await page.setViewportSize({ width: 600, height: 1000 });
      await wait(300);
      await jointsFit(page, PAGE, WHOLES, 1.05);
      await page.setViewportSize({ width: 1280, height: 800 });
      await wait(300);
      same(await page.locator('[data-cut]').count(), 0, 'cut words after the window was wide again');
    }
  },
  'a heading has the same lines on the page as in the editor': {
    views: ['tablet', 'tablet at 80', 'tablet at 125', 'computer at 80', 'computer'],
    how: { blocks: HEADINGS },
    async run({ page, name, browser }) {
      const lines = async (from, where) => (await linesOf(from, where, [WORD, SONG, WIDE])).map((one) => one.lines.map(({ text }) => text.trim()));
      const widths = (from, where) => from.locator(where).evaluateAll((all) => all.map((cell) => cell.getBoundingClientRect().width));
      const drawn = await lines(page, PAGE);
      const found = await linesOf(page, PAGE, [WORD, SONG, WIDE]);
      inside(found, found.length, 'page');
      same(drawn.length, HEADINGS.length * 2, 'titles and taglines');
      const editor = await open(browser, name, { blocks: HEADINGS, edit: true });
      try {
        same(await widths(page, PAGE), await widths(editor.page, GRID), 'widths on the page');
        same(drawn, await lines(editor.page, GRID), 'lines on the page');
      } finally {
        await editor.context.close();
      }
    }
  },
  'the words of a heading go under its picture by the widest letter': {
    views: ['tablet', 'computer'],
    how: { blocks: [block('reed', { kind: 'heading', title: 'reed', fill: 'none', w: 4 })], edit: true },
    async run({ page, browser, name }) {
      const formOf = (from, where) => from.evaluate((spot) => {
        const [title, face] = ['h2', 'canvas'].map((one) => document.querySelector(`${spot} ${one}`).getBoundingClientRect());
        return title.top >= face.bottom ? 'under' : 'beside';
      }, where);
      const visitor = await open(browser, name, { blocks: [block('reed', { kind: 'heading', title: 'reed', sub: 'fern', fill: 'none', w: 4 }), block('wide', { kind: 'heading', title: WIDE, fill: 'none', w: 4, row: 6 })] });
      try {
        await visitor.page.evaluate(() => {
          window.forms = [];
          const look = () => {
            window.forms.push([...document.querySelectorAll('[data-kind]')].map((cell) => (cell.querySelector('h2').getBoundingClientRect().top >= cell.querySelector('canvas').getBoundingClientRect().bottom ? 'under' : 'beside')).join(' '));
            window.looking = requestAnimationFrame(look);
          };
          look();
        });
        const forms = [];
        const widths = [120, 96, 92, 88, 86, 80, 60];
        for (const wide of [...widths, ...widths.toReversed()]) {
          await visitor.page.evaluate((px) => {
            for (const cell of document.querySelectorAll('[data-kind]')) cell.style.width = `${px}px`;
            return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          }, wide);
          const at = await linesOf(visitor.page, PAGE, [WIDE, 'reed']);
          inside(at, 2, `room of ${wide}`);
          forms.push(await visitor.page.evaluate(() => window.forms.at(-1)));
        }
        same(forms.slice(0, 7), forms.slice(7).toReversed(), 'forms on the way up');
        same([forms.includes('beside under'), forms[0], forms[6]], [true, 'beside beside', 'under under'], 'forms by the letters');
        await visitor.page.evaluate(() => {
          for (const cell of document.querySelectorAll('[data-kind]')) cell.style.width = '110px';
        });
        await wait(100);
        const small = await formOf(visitor.page, PAGE);
        await visitor.page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
        await wait(100);
        same([small, await formOf(visitor.page, PAGE)], ['beside', 'under'], 'larger text');
      } finally {
        await visitor.context.close();
      }
      await page.evaluate((spot) => { document.querySelector(spot).style.width = '92px'; }, GRID);
      await wait(100);
      await openWindow(page, 'reed'.padEnd(11, '0'));
      const title = page.locator(`${FACE} h2 [role=textbox]`);
      const forms = [await formOf(page, FACE)];
      await title.click();
      await page.keyboard.press('End');
      await page.keyboard.type('W');
      forms.push(await formOf(page, FACE));
      await page.keyboard.press('Backspace');
      forms.push(await formOf(page, FACE));
      same(forms, ['beside', 'under', 'beside'], 'a wide letter typed and taken away');
    }
  },
  'page: a blue banner gives the words its whole width where it draws no circle': {
    views: ['tablet', 'tablet at 125'],
    how: { blocks: ['left', 'center', 'right'].map((align, i) => block(`art${align}`, { ...BANNER, align, w: 5, row: 1 + i * 5 })) },
    async run({ page }) {
      const circles = [];
      for (const over of [-60, -2, 2, 60, 2, -2, -60]) {
        await page.evaluate((px) => {
          const wide = 10.25 * parseFloat(getComputedStyle(document.documentElement).fontSize) + 2 + px;
          for (const cell of document.querySelectorAll('[data-kind]')) cell.style.width = `${wide}px`;
          return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        }, over);
        const found = await facesOf(page, PAGE);
        facesFit(found, 3, `${over} px beside the limit`);
        circles.push(found.filter(({ circle }) => circle).length);
      }
      same(circles, [0, 0, 3, 3, 3, 0, 0], 'circles');
    }
  },
  'page: the words of a heading stand in their place from the first frame': {
    views: ['tablet', 'computer'],
    how: { blocks: HEADINGS },
    async run({ page }) {
      await page.addInitScript(() => {
        window.frames_ = new Set();
        const look = () => {
          requestAnimationFrame(look);
          const titles = [...document.querySelectorAll('[data-kind=heading] h2')];
          const rows = titles.map((title) => [title, title.parentElement.previousElementSibling].map((one) => one.getBoundingClientRect()));
          if (rows.length && document.fonts.status === 'loaded') window.frames_.add(rows.map(([title, face]) => (title.top >= face.bottom ? 'u' : 'b')).join(''));
        };
        requestAnimationFrame(look);
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator(PAGE).nth(HEADINGS.length - 1).waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await wait(300);
      const seen = await page.evaluate(() => [...window.frames_]);
      same(seen.length, 1, `forms seen: ${seen}`);
    }
  },
  'page: a font that comes late leaves the headings as one that comes at once': {
    views: ['tablet'],
    how: { blocks: HEADINGS },
    async run({ page }) {
      const formsOf = () => page.evaluate(() => [...document.querySelectorAll('[data-kind=heading] h2')].map((title) => (title.getBoundingClientRect().top >= title.parentElement.previousElementSibling.getBoundingClientRect().bottom ? 'under' : 'beside')).join(' '));
      const atOnce = await formsOf();
      let held = 0;
      await page.route(/\.woff2?(\?|$)/, async (route) => {
        held += 1;
        await wait(700 + held * 60);
        await route.continue().catch(() => undefined);
      });
      await page.addInitScript(() => {
        window.painted = [];
        const look = () => {
          requestAnimationFrame(look);
          setTimeout(() => {
            const words = [...document.querySelectorAll('[data-kind=heading] h2')].map((title) => title.parentElement).filter((one) => one.parentElement.offsetWidth > 48);
            if (words.length) window.painted.push({ sizes: words.map((one) => one.offsetHeight).join(' '), over: Math.max(...words.map((one) => one.scrollWidth - one.clientWidth)) });
          });
        };
        requestAnimationFrame(look);
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator(PAGE).nth(HEADINGS.length - 1).waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await wait(300);
      const { sizes, over } = await page.evaluate(() => ({ sizes: new Set(window.painted.map((one) => one.sizes)).size, over: window.painted.filter((one) => one.over > 1).length }));
      same([held > 0, sizes > 1, over], [true, true, 0], 'fonts held, sizes changed, frames with a letter over the edge');
      same(await formsOf(), atOnce, 'forms after a late font');
    }
  },
  'grid: a painted title of two lines takes no row it does not need': {
    views: ['small computer'],
    how: { blocks: HEADERS, edit: true },
    async run({ page }) {
      const found = await linesOf(page, GRID, HEADERS.map(({ title }) => title));
      same(found.map(({ lines }) => lines.length), HEADERS.map(() => 2), 'lines of a title');
      same(found.filter(({ box, lines }) => lines[0].top < box.top - 0.5).length, 0, 'titles that begin above their block');
      same(await page.locator(GRID).evaluateAll((all) => all.map((el) => el.style.gridRow.split('span ')[1])), ['3'], 'rows');
    }
  },
  ...Object.fromEntries([['a drawn face', null], ['a picture', 1]].flatMap(([face, avatar]) => [
    [`page: ${face} in a heading is whole and round`, {
      views: ALL,
      how: { blocks: FACES, avatar },
      async run({ page }) {
        facesFit(await facesOf(page, PAGE), FACES.length, 'page');
        inside(await linesOf(page, PAGE, FACE_WORDS), WORDED, 'page');
        const hidden = await page.evaluate((spots) =>
          [...document.querySelectorAll(spots)].flatMap((cell, i) => {
            const face = cell.querySelector('canvas, img');
            face.scrollIntoView({ block: 'center', behavior: 'instant' });
            const r = face.getBoundingClientRect();
            const link = cell.querySelector('a');
            const spots = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].map(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y));
            const linked = ([x, y]) => {
              window.scrollBy({ top: link.getBoundingClientRect().top + link.offsetHeight * y - window.innerHeight / 2, behavior: 'instant' });
              const box = link.getBoundingClientRect();
              return document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)?.closest('a') === link;
            };
            const ends = link ? [[0.02, 0.1], [0.98, 0.1], [0.5, 0.5], [0.02, 0.9], [0.98, 0.9]].map(linked) : [];
            return [...(spots.some((el) => el !== face) ? [`${i + 1}. is covered`] : []), ...(ends.includes(false) ? [`${i + 1}. is not all link`] : [])];
          }), PAGE);
        same(hidden, [], 'pictures and links');
      }
    }],
    [`grid: ${face} in a heading is whole and round`, {
      views: ALL,
      how: { blocks: FACES, edit: true, avatar },
      async run({ page }) {
        facesFit(await facesOf(page, GRID), FACES.length, 'grid');
        inside(await linesOf(page, GRID, FACE_WORDS), WORDED, 'grid');
      }
    }],
    [`window: ${face} in a heading is whole and round`, {
      views: ['phone', 'turned phone', 'tablet', 'tablet at 125', 'computer at 80'],
      how: { blocks: FACES, edit: true, avatar },
      async run({ page }) {
        for (const b of FACES.filter(({ id, w }) => w < 6 && /^face[1356]/.test(id) === Boolean(avatar))) {
          const { id, w } = b;
          await openWindow(page, id);
          facesFit(await facesOf(page, FACE), 1, `window of ${id} of ${w}`);
          inside(await linesOf(page, FACE, FACE_WORDS), wordsOf(b), `window of ${id} of ${w}`);
          await closeWindow(page);
        }
      }
    }]
  ])),
  'page: every line of a broken button is the link': {
    views: ['turned phone', 'tablet', 'computer'],
    how: { blocks: TAPPED },
    async run({ page }) {
      const found = await linesOf(page, PAGE, [WORD]);
      inside(found, TAPPED.length, 'page');
      same(broken(found), TAPPED.length, 'buttons of more than one line');
      const missed = await page.evaluate((word) => {
        const out = [];
        for (const link of [...document.querySelectorAll('[data-kind] a')].filter((a) => a.textContent.includes(word))) {
          const range = document.createRange();
          range.selectNodeContents(link.lastChild);
          for (let i = 0; i < range.getClientRects().length; i += 1) {
            window.scrollBy({ top: range.getClientRects()[i].top - window.innerHeight / 2, behavior: 'instant' });
            const r = range.getClientRects()[i];
            if (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('a') !== link) out.push(`${link.href} line ${i + 1}`);
          }
        }
        return out;
      }, WORD);
      same(missed, [], 'lines that are not the link');
      same(await page.getByRole('link', { name: WORD }).count(), TAPPED.length, 'links read as one word');
    }
  },
  'page: many lists of a day are measured in a few layouts': {
    views: ['computer'],
    only: 'chromium',
    how: { blocks: LISTED },
    run: fewLayouts
  },
  'page: many lists and larger letters in a narrow quote are measured in a few layouts': {
    views: ['computer'],
    only: 'chromium',
    how: { blocks: QUOTED_LISTS, cols: 32 },
    run: fewLayouts
  },
  'page: measuring a day never moves the line somebody reads': {
    views: ['computer'],
    how: { blocks: WEEK },
    async run({ page, browser, view, name }) {
      const plain = await open(browser, name, { blocks: WEEK, unmeasured: true });
      const readAt = async (one, share) => {
        await one.setViewportSize({ width: view.width, height: view.height });
        await wait(300);
        const line = await one.evaluateHandle((part) => {
          window.scrollTo({ top: (document.scrollingElement.scrollHeight - window.innerHeight) * part, behavior: 'instant' });
          const top = document.querySelector('main header').getBoundingClientRect().bottom;
          return [...document.querySelectorAll('[data-kind] .about-md :is(li, p, h2)')].find((el) => el.getBoundingClientRect().top >= top);
        }, share);
        await wait(200);
        const topOf = () => line.evaluate((el) => el.getBoundingClientRect().top);
        const was = await topOf();
        await one.setViewportSize({ width: 900, height: view.height });
        await wait(300);
        return { moved: (await topOf()) - was, marks: await one.locator('[data-flush]').count() };
      };
      try {
        for (const share of [0.35, 0.6, 0.75]) {
          const [measured, unmeasured] = [await readAt(page, share), await readAt(plain.page, share)];
          same(measured.marks, unmeasured.marks, `${share}: lists without an indent`);
          same(Math.abs(measured.moved - unmeasured.moved) <= 3, true, `${share}: the line moved ${Math.round(measured.moved)} px, ${Math.round(unmeasured.moved)} px without measuring`);
        }
      } finally {
        await plain.context.close();
      }
    }
  },
  'page: the tiles of a gallery stay inside their block': {
    views: ALL,
    how: { blocks: NARROW },
    async run({ page }) {
      tilesInside(await tilesOf(page, PAGE), NARROW.length, 'page');
    }
  },
  'grid: the tiles of a gallery stay inside their block': {
    views: ALL,
    how: { blocks: NARROW, edit: true },
    async run({ page }) {
      tilesInside(await tilesOf(page, GRID), NARROW.length, 'grid');
    }
  },
  'window: the tiles of a gallery stay inside their block': {
    views: ['phone', 'tablet', 'tablet at 125'],
    how: { blocks: NARROW, edit: true },
    async run({ page }) {
      for (const { id } of NARROW) {
        await openWindow(page, id);
        tilesInside(await tilesOf(page, FACE), 1, `window of ${id}`);
        await closeWindow(page);
      }
    }
  },
  'page: a gallery with room puts as many tiles in a row as fit': {
    views: ['turned phone', 'tablet at 125', 'computer'],
    how: { blocks: ROOMY },
    async run({ page }) {
      const found = await tilesOf(page, PAGE);
      tilesInside(found, ROOMY.length, 'page');
      same(found.map(({ row }) => row), found.map(({ room, least, gap }) => Math.max(1, Math.floor((room.right - room.left + gap + 0.01) / (least + gap)))), 'tiles in the first row');
    }
  },
  'page: the focus ring stays inside a gallery without a background': {
    views: ['turned phone', 'tablet at 125', 'computer at 80', 'computer'],
    how: { blocks: BARE },
    async run({ page }) {
      same(await ringsOf(page, PAGE, BARE.length), [], 'rings over the border');
    }
  },
  'preview: the focus ring stays inside a gallery without a background': {
    views: ['tablet', 'computer'],
    how: { blocks: BARE, edit: true },
    async run({ page }) {
      same(await page.locator(`${GRID} ul a`).count(), 0, 'links in the grid');
      await openWindow(page, BARE[0].id);
      same(await page.locator(`${FACE} ul a`).count(), 0, 'links in the window of a block');
      await closeWindow(page);
      if (await page.locator('#about-more').count()) await page.locator('#about-more').click();
      await page.locator('#about-preview').click();
      await page.locator('#about-preview-publish').waitFor();
      await wait(500);
      same(await ringsOf(page, '[role=dialog] [data-kind]', BARE.length), [], 'rings over the border');
    }
  },
  'page: the followers and the date of a narrow block are whole': {
    views: ['tablet', 'computer', 'wide computer', 'computer at 80'],
    how: { blocks: FEW, joined: JOINED },
    async run({ page, view }) {
      const { drawn, most } = await countsIn(page, PAGE, 'page');
      if (most < 1 && view.width >= 1274 && view.size === 100) same(drawn.filter(({ text }) => text === 'followers').slice(0, 3).map(({ lines }) => lines.length), [1, 1, 1], 'lines of "followers"');
    }
  },
  'grid: the followers and the date of a narrow block are whole': {
    views: ['computer', 'wide computer', 'computer at 80'],
    how: { blocks: FEW, joined: JOINED, edit: true },
    async run({ page }) {
      await countsIn(page, GRID, 'grid');
    }
  },
  'popup: the followers and the date of a narrow block are whole': {
    views: ['computer', 'wide computer'],
    how: { blocks: FEW, joined: JOINED },
    async run({ page }) {
      await page.locator('#profile-picture').click();
      await page.locator('#profile-popup [data-kind]').nth(FEW.length - 1).waitFor();
      await wait(500);
      await countsIn(page, '#profile-popup [data-kind]', 'popup');
    }
  },
  'page: a followers block with room keeps its large letters': {
    views: ['computer', 'wide computer'],
    how: { blocks: ROOMY_COUNTS, joined: JOINED },
    async run({ page }) {
      const looks = await page.locator('[data-kind=stats] dt').evaluateAll((all) => all.map((el) => `${getComputedStyle(el).fontSize} ${getComputedStyle(el).textTransform}`));
      same(looks, Array(ROOMY_COUNTS.length * 2).fill('10px uppercase'), 'labels');
    }
  },
  'page: a narrow tile is the link on its whole box': {
    views: ['turned phone', 'tablet', 'computer'],
    how: { blocks: NARROW },
    async run({ page }) {
      const missed = await page.evaluate(() => {
        const out = [];
        for (const link of document.querySelectorAll('[data-kind=gallery] a')) {
          link.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = link.getBoundingClientRect();
          const tile = link.firstElementChild.getBoundingClientRect();
          if (Math.abs(tile.width - r.width) > 0.5 || Math.abs(tile.height - r.height) > 0.5) out.push(`tile of ${tile.width} px in a link of ${r.width} px`);
          for (const x of [0.2, 0.5, 0.8]) for (const y of [0.2, 0.5, 0.8]) if (document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)?.closest('a') !== link) out.push(`${Math.round(r.width)} px at ${x} ${y}`);
        }
        return out;
      });
      same(missed, [], 'places that are not the link');
      same(await page.getByRole('link', { name: SHORT }).count(), NARROW.reduce((sum, { items }) => sum + items.filter(({ label, href }) => href && label === SHORT).length, 0), 'links read by their whole label');
    }
  },
  'page: a block set to a picture without one looks like a plain block': {
    views: ['tablet', 'computer'],
    how: { blocks: TWINS },
    async run({ page }) {
      await twinned(page, PAGE, 'page');
    }
  },
  'grid: a block set to a picture without one looks like a plain block': {
    views: ['tablet', 'computer'],
    how: { blocks: TWINS, edit: true },
    async run({ page }) {
      await twinned(page, `${GRID} [data-fit]`, 'grid');
    }
  },
  'grid: a block set to a picture without one has the stored fill color of the page, and its window names it': {
    views: ['computer'],
    how: { blocks: KEPT, edit: true },
    async run({ page, browser, name }) {
      const named = (values) => values.map((value, i) => `${KEPT[i].kind}: ${value}`);
      const only = (value, bare) => KEPT.map(({ kind }) => `${kind}: ${bare[kind] ?? value}`);
      const grounds = only('rgb(255, 233, 168)', { image: 'rgb(0, 0, 0)', divider: 'none' });
      const visitor = await open(browser, name, { blocks: KEPT });
      try {
        same(named(await groundsOf(visitor.page, PAGE)), grounds, 'grounds on the page');
      } finally {
        await visitor.context.close();
      }
      same(named(await groundsOf(page, `${GRID} [data-fit]`)), grounds, 'grounds in the grid');
      same(named(await fillChips(page)), only(`fill color ${STORED}`, { image: 'none' }), 'fill in the window');
    }
  }
};

(async () => {
  const jobsOf = (engine) =>
    Object.entries(CASES)
      .flatMap(([name, { views, only = engine }]) => (only === engine ? views.map((view) => [name, view]) : []))
      .filter(([name, view]) => ONLY.test(`${engine} ${view}: ${name}`))
      .filter((_, i) => i % PARTS === PART - 1);
  if (process.env.LIST) return console.log(ENGINES.flatMap((engine) => jobsOf(engine).map(([name, view]) => `${engine} ${view}: ${name}`)).join('\n'));
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = jobsOf(engine);
    if (!jobs.length) failed += 1;
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, view] = job;
        ran += 1;
        let at;
        try {
          at = await open(browser, view, CASES[name].how);
          await CASES[name].run({ ...at, browser, view: VIEWS[view], name: view });
          console.log(`ok   ${engine} ${view}: ${name}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${engine} ${view}: ${name}: ${err.message.split('\n')[0]}`);
        } finally {
          await at?.context.close();
        }
      }
    }));
    await browser.close();
  }
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
})();
