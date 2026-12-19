const { chromium, request } = require('playwright');
const { execSync } = require('child_process');
const BASE = (process.env.BASE_URL || 'https://127.0.0.1').replace(/\/$/, '');
const LOCAL = process.env.LOCAL === '1';
const REPO = require('path').join(__dirname, '..');
const RUN = Date.now().toString(36).slice(-5);
const ME = 'soc' + RUN;
const NOSY = 'nos' + RUN;
const PW = 'correct horse battery 9!';
const ARGS = ['--ignore-certificate-errors'];
const MAX_LINKS = 20;
const DOC = {
  layout: 'row',
  size: 'medium',
  links: [
    { kind: 'youtube', url: 'https://youtube.com/@x' },
    { kind: 'web', url: 'https://example.com/', label: 'my site' }
  ]
};
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  const ms = () => String(Date.now() - t0).padStart(6);
  try {
    const info = await fn();
    results.push('pass');
    console.log(`PASS  ${name.padEnd(70)} ${ms()} ms  ${info || ''}`);
  } catch (e) {
    results.push('fail');
    console.log(`FAIL  ${name.padEnd(70)} ${ms()} ms\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const body = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};
const shown = (page) =>
  page.$$eval('#profile-links a', (as) =>
    as.map((a) => ({
      href: a.getAttribute('href'),
      rel: a.getAttribute('rel'),
      target: a.getAttribute('target'),
      kind: a.dataset.kind,
      text: (a.querySelector('span')?.textContent || '').trim()
    }))
  );

(async () => {
  const me = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const nosy = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const anon = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const putSocials = (ctx, name, doc) => ctx.put(`/api/users/${name}/socials`, { data: doc });
  const socialsOf = async (name) => (await body(await anon.get(`/api/users/${name}`)))?.socials;

  await step('a name with no links: the empty document on the profile read, not a missing field', async () => {
    for (const [who, ctx] of [
      [ME, me],
      [NOSY, nosy]
    ]) {
      const up = await ctx.post('/api/signup', { data: { name: who, password: PW } });
      expect(up.status() === 201, `signup of ${who} got ${up.status()}`);
    }
    const doc = await socialsOf(ME);
    expect(doc && doc.layout === 'row' && doc.size === 'medium' && Array.isArray(doc.links) && doc.links.length === 0, `the empty document reads ${JSON.stringify(doc)}`);
    return `${ME} and ${NOSY}, no links yet`;
  });

  await step('the login puts a document: 200, the document as kept, and the profile read carries it', async () => {
    const res = await putSocials(me, ME, DOC);
    const saved = await body(res);
    expect(res.status() === 200, `the put got ${res.status()}: ${JSON.stringify(saved)}`);
    expect(saved?.name === ME && saved.socials?.layout === 'row' && saved.socials?.size === 'medium', `the put came back ${JSON.stringify(saved)}`);
    expect(saved.socials.links.length === 2 && saved.socials.links[0].kind === 'youtube' && saved.socials.links[0].url === DOC.links[0].url, `the first link: ${JSON.stringify(saved.socials.links[0])}`);
    expect(!('label' in saved.socials.links[0]) && saved.socials.links[1].label === 'my site', `the labels: ${JSON.stringify(saved.socials.links)}`);
    const back = await socialsOf(ME);
    expect(JSON.stringify(back) === JSON.stringify(saved.socials), `the profile read says ${JSON.stringify(back)}`);
    return `${back.links.length} links, ${back.layout}/${back.size}, on the read`;
  });

  await step('bad input: a url that is not http(s), a kind, a layout, a size off the list, too many links, a body that is not the shape: 400 each, and the kept document untouched', async () => {
    const link = (over) => ({ ...DOC, links: [{ kind: 'web', url: 'https://example.com', ...over }] });
    const cases = [
      ['a javascript: url', link({ url: 'javascript:alert(1)' }), 'bad url'],
      ['a data: url', link({ url: 'data:text/html,<script>1</script>' }), 'bad url'],
      ['no scheme at all', link({ url: 'example.com' }), 'bad url'],
      ['a path', link({ url: '/profile/' + ME }), 'bad url'],
      ['credentials in the url', link({ url: 'https://twitch.tv@evil.example/' }), 'bad url'],
      ['a kind it does not know', link({ kind: 'myspace' }), 'bad kind'],
      ['a layout it does not know', { ...DOC, layout: 'spiral' }, 'bad layout'],
      ['a size it does not know', { ...DOC, size: 'enormous' }, 'bad size'],
      [`${MAX_LINKS + 1} links`, { ...DOC, links: Array.from({ length: MAX_LINKS + 1 }, () => ({ kind: 'web', url: 'https://example.com' })) }, 'too many links'],
      ['links that are not a list', { ...DOC, links: 'https://example.com' }, 'bad json body'],
      ['a link with no url', { ...DOC, links: [{ kind: 'web' }] }, 'bad json body']
    ];
    for (const [what, doc, word] of cases) {
      const res = await putSocials(me, ME, doc);
      const said = (await body(res))?.error || '';
      expect(res.status() === 400, `${what} got ${res.status()}: ${said}`);
      expect(said.startsWith(word), `${what} said "${said}", want "${word}…"`);
    }
    const back = await socialsOf(ME);
    expect(back.links.length === 2 && back.links[0].url === DOC.links[0].url, `a refused put changed the document: ${JSON.stringify(back)}`);
    return `${cases.length} refused, the document untouched`;
  });

  await step('the name is not yours: nobody 401, another login 403, and neither changed it', async () => {
    const no = await putSocials(anon, ME, DOC);
    const theirs = await putSocials(nosy, ME, DOC);
    expect(no.status() === 401, `nobody got ${no.status()}`);
    expect(theirs.status() === 403, `another login got ${theirs.status()}`);
    expect(/that is not your name/.test((await body(theirs))?.error || ''), `the refusal says ${JSON.stringify(await body(theirs))}`);
    return 'nobody and a stranger both refused';
  });

  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: !process.env.HEADED, args: ARGS });
  const viewer = await browser.newContext({ ignoreHTTPSErrors: true });
  const owner = await browser.newContext({ ignoreHTTPSErrors: true });
  const login = async (p, name) => {
    await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await p.fill('#auth-name', name);
    await p.fill('#auth-password', PW);
    await p.click('#auth-submit');
    await p.waitForFunction((n) => document.querySelector('#me')?.textContent === n, name, { timeout: 10000 });
    await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10000 });
  };
  let v;
  let o;

  await step('a viewer on /profile/<name>: the about grid, no links section, the links still kept', async () => {
    v = await viewer.newPage();
    const elsewhere = [];
    v.on('request', (r) => {
      if (!r.url().startsWith(BASE) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) elsewhere.push(r.url());
    });
    await v.goto(BASE + '/profile/' + ME, { waitUntil: 'domcontentloaded' });
    await v.waitForSelector('#profile-page', { timeout: 15000 });
    await v.waitForFunction(() => !document.querySelector('#profile-page [aria-busy]'), null, { timeout: 15000 });
    expect((await v.$$('#socials, #socials-edit, #about-edit')).length === 0, 'a viewer sees links or an editor');
    expect((await socialsOf(ME))?.links?.length === DOC.links.length, 'the kept links are gone');
    expect(elsewhere.length === 0, 'the page fetched ' + JSON.stringify(elsewhere));
    return 'no links section, ' + DOC.links.length + ' links kept';
  });

  await step('the owner: /profile has edit about and no links; settings, profile, links lists them, leaving safely, in the layout and size', async () => {
    o = await owner.newPage();
    await login(o, ME);
    await o.goto(BASE + '/profile/' + ME, { waitUntil: 'domcontentloaded' });
    await o.waitForSelector('#about-edit', { timeout: 15000 });
    expect((await o.$$('#socials-edit, #socials')).length === 0, 'the links section is still on the owner page');
    await o.hover('#user-panel');
    await o.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await o.click('#settings');
    await o.waitForSelector('#user-modal[open]', { timeout: 5000 });
    await o.click('#tab-profile');
    await o.waitForSelector('#profile-links', { timeout: 10000 });
    expect((await o.getAttribute('#profile-links', 'data-layout')) === DOC.layout, 'data-layout ' + (await o.getAttribute('#profile-links', 'data-layout')));
    expect((await o.getAttribute('#profile-links', 'data-size')) === DOC.size, 'data-size ' + (await o.getAttribute('#profile-links', 'data-size')));
    const links = await shown(o);
    expect(links.map((l) => l.href).join(' ') === DOC.links.map((l) => l.url).join(' '), 'the hrefs are ' + JSON.stringify(links.map((l) => l.href)));
    expect(links.map((l) => l.kind).join(' ') === 'youtube web', 'the kinds are ' + JSON.stringify(links.map((l) => l.kind)));
    for (const l of links) {
      expect(l.target === '_blank', l.href + ' opens in ' + l.target);
      expect(/noopener/.test(l.rel || '') && /noreferrer/.test(l.rel || '') && /nofollow/.test(l.rel || ''), l.href + ' has rel ' + l.rel);
    }
    expect(links[0].text === 'youtube' && links[1].text === 'my site', 'the words are ' + JSON.stringify(links.map((l) => l.text)));
    return links.length + ' links, ' + DOC.layout + '/' + DOC.size;
  });

  await step('a link out asks first: a click, a cmd/ctrl click and a middle click each show the leave-site word, and no tab opens', async () => {
    const tabs = [];
    const onTab = (p) => tabs.push(p.url());
    o.context().on('page', onTab);
    const youtube = '#profile-links a[data-kind="youtube"]';
    for (const [how, opts] of [['a click', {}], ['a cmd/ctrl click', { modifiers: ['ControlOrMeta'] }], ['a middle click', { button: 'middle' }]]) {
      await o.click(youtube, opts);
      await o.waitForSelector('#leave-site[open]', { timeout: 5000 });
      expect((await o.getAttribute('#leave-site', 'data-site')) === 'youtube.com', how + ': the word names ' + (await o.getAttribute('#leave-site', 'data-site')));
      expect((await o.getAttribute('#leave-site-go', 'href')) === DOC.links[0].url, how + ': the way on goes to ' + (await o.getAttribute('#leave-site-go', 'href')));
      await o.click('#leave-site-stay');
      await o.waitForSelector('#leave-site', { state: 'detached', timeout: 5000 });
    }
    await o.waitForTimeout(500);
    o.context().off('page', onTab);
    expect(tabs.length === 0, 'tabs opened: ' + JSON.stringify(tabs));
    return 'three asks, no tab';
  });

  await step('the owner in settings: edit links opens the editor on the saved links; add, reorder by keyboard, pick grid/large, save', async () => {
    await o.waitForSelector('#socials-edit', { timeout: 15000 });
    expect(((await o.textContent('#socials-edit')) || '').trim() === 'edit links', 'the button reads ' + (await o.textContent('#socials-edit')));
    await o.click('#socials-edit');
    await o.waitForSelector('#socials-editor', { timeout: 5000 });
    expect((await o.inputValue('#socials-url-0')) === DOC.links[0].url && (await o.inputValue('#socials-label-1')) === 'my site', 'the editor opened on something else');
    await o.click('#socials-add-github');
    await o.fill('#socials-url-2', 'github.com/you');
    await o.focus('#socials-drag-2');
    await o.keyboard.press('Space');
    await o.keyboard.press('ArrowUp');
    await o.keyboard.press('Space');
    await o.focus('#socials-layout-grid');
    await o.keyboard.press('Space');
    await o.focus('#socials-size-large');
    await o.keyboard.press('Space');
    const put = o.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/socials'));
    await o.click('#socials-save');
    expect((await put).status() === 200, 'the save got ' + (await put).status());
    await o.waitForSelector('#socials-editor', { state: 'detached', timeout: 5000 });
    await o.waitForSelector('#profile-links[data-layout="grid"][data-size="large"]', { timeout: 5000 });
    const links = await shown(o);
    expect(links.map((l) => l.href).join(' ') === 'https://youtube.com/@x https://github.com/you https://example.com/', 'the list shows ' + JSON.stringify(links.map((l) => l.href)));
    const back = await socialsOf(ME);
    expect(back.layout === 'grid' && back.size === 'large' && back.links[1].url === 'https://github.com/you', 'the profile read says ' + JSON.stringify(back));
    return links.length + ' links, grid/large, kept';
  });

  await step('cancel drops an unsaved draft: the next edit opens on the saved links', async () => {
    await o.click('#socials-edit');
    await o.click('#socials-remove-0');
    await o.click('#socials-cancel');
    await o.click('#socials-discard-confirm-yes');
    await o.waitForSelector('#socials-editor', { state: 'detached', timeout: 5000 });
    expect((await shown(o)).length === 3, 'the list lost a link to a cancelled edit');
    await o.click('#socials-edit');
    expect((await o.$$('#socials-list li')).length === 3, 'the editor reopened on the dropped draft');
    await o.click('#socials-cancel');
    return 'draft dropped';
  });

  await step('a link that is not a url: not saved, the editor stays, the document untouched', async () => {
    await o.click('#socials-edit');
    await o.fill('#socials-url-0', 'not a url at all');
    await o.click('#socials-save');
    await o.waitForSelector('#socials-status-dialog', { timeout: 5000 });
    expect((await o.$$('#socials-editor')).length === 1, 'the editor closed on a refused save');
    const back = await socialsOf(ME);
    expect(back.links[0].url === 'https://youtube.com/@x', 'a refused save changed the document: ' + JSON.stringify(back));
    return 'refused in a dialog';
  });

  await step('the owner empties it: 200, the defaults, and the profile read has no links', async () => {
    const res = await putSocials(me, ME, { links: [] });
    const saved = await body(res);
    expect(res.status() === 200 && saved?.socials?.links?.length === 0, 'emptying got ' + res.status() + ': ' + JSON.stringify(saved));
    expect(saved.socials.layout === 'row' && saved.socials.size === 'medium', 'the defaults came back as ' + saved.socials.layout + '/' + saved.socials.size);
    expect((await socialsOf(ME))?.links?.length === 0, 'links left after emptying');
    return 'no links';
  });

  await browser.close();
  await me.dispose();
  await nosy.dispose();
  await anon.dispose();

  if (LOCAL) {
    execSync(`docker compose exec -T redis sh -c "redis-cli --scan --pattern 'rl:signup:*' | xargs -r redis-cli del"`, { cwd: REPO, stdio: 'ignore' });
  }

  const failed = results.filter((r) => r === 'fail').length;
  console.log(`\n${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
