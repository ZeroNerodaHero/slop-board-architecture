import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { siteName, WHOLE_SITES } from '../src/utils/site-name.ts';

const source = readFileSync(join(import.meta.dirname, '../src/shared-components/ExternalLink.tsx'), 'utf8');
const phone = source.slice(source.indexOf('{mobile ? ('), source.indexOf(') : (', source.indexOf('{mobile ? (')));
const named = (href: string) => {
  const { sub, main } = siteName(href);
  return `${sub}|${main}`;
};

test('a known site is big and its subdomain small', () => {
  assert.equal(named('https://github.com/stablyai/orca'), '|github.com');
  assert.equal(named('https://docs.some-very-long-project-name.example.com/a'), 'docs.some-very-long-project-name.|example.com');
  assert.equal(named('https://docs.example.com:8443/x'), 'docs.|example.com:8443');
});

test('a host whose pages its users make is whole', () => {
  const hosts = ['sites.google.com', 'docs.google.com', 'gist.github.com', 'forms.microsoft.com', 'people.debian.org', 'web.archive.org', 'www.youtube.com'];
  for (const host of hosts) assert.equal(named(`https://${host}/view/paypal-login`), `|${host}`, host);
  assert.equal(named('https://youtube.com/watch?v=1'), '|youtube.com');
});

test('a host nobody can split for certain is whole', () => {
  const whole: Record<string, string> = {
    'https://github.com.evil.example/login': 'github.com.evil.example',
    'https://github.com.evil.com/login': 'github.com.evil.com',
    'https://notgithub.com/': 'notgithub.com',
    'https://name.co.uk/': 'name.co.uk',
    'https://shop.name.co.uk/': 'shop.name.co.uk',
    'https://someone.github.io/': 'someone.github.io',
    'https://name.uk.com/': 'name.uk.com',
    'http://192.168.0.1:8080/x': '192.168.0.1:8080',
    'http://0x7f.1/': '127.0.0.1',
    'http://[2001:db8::1]:81/': '[2001:db8::1]:81',
    'https://gіthub.com/': 'xn--gthub-n2e.com',
    'https://github.com./x': 'github.com.',
    'https://github.com@evil.example/': 'evil.example'
  };
  for (const [href, main] of Object.entries(whole)) assert.equal(named(href), `|${main}`, href);
});

test('every known site is a bare two part name', () => {
  for (const site of WHOLE_SITES) assert.match(site, /^[a-z0-9-]+\.[a-z]+$/, site);
  assert.equal(new Set(WHOLE_SITES).size, WHOLE_SITES.length);
});

test('the phone sheet has an arrow, a tick and a hidden stay', () => {
  assert.match(phone, /don&apos;t show again/);
  assert.match(phone, /id="leave-site-stay" type="button" className="sr-only"/);
  assert.match(phone, /<a \{\.\.\.way\} aria-label=\{`go to \$\{sub\}\$\{main\}`\}/);
  assert.match(phone, /h-11 w-\[72px\]/);
});

test('the tick is saved only on the way out', () => {
  assert.equal(source.match(/setLinkWarning\(/g)?.length, 1);
  assert.match(source, /const go = \(\) => \{\s*if \(dontAsk\) setLinkWarning\(false\);\s*close\(\);/);
});
