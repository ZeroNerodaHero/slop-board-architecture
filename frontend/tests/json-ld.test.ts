import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { shareShell } from '../scripts/share-shell.ts';

const SITE = 'https://nodentity.xyz/';
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const pages = { 'index.html': index, 'og-shell.html': shareShell(index) };

const blocks = (html: string): unknown[] =>
  [...html.matchAll(/<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((found) => JSON.parse(found[1] ?? ''));

for (const [name, html] of Object.entries(pages)) {
  test(`every json-ld script of ${name} is one object with a text @context`, () => {
    const found = blocks(html);
    assert.ok(found.length > 0);
    for (const block of found) {
      assert.ok(block !== null && typeof block === 'object' && !Array.isArray(block), 'one object, not a list');
      assert.equal(typeof (block as Record<string, unknown>)['@context'], 'string');
    }
  });

  test(`the json-ld of ${name} still names the site and who runs it`, () => {
    assert.deepEqual(blocks(html), [
      {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebSite',
            '@id': `${SITE}#website`,
            name: 'nodentity',
            url: SITE,
            description: 'A less-than-anonymous modern day Mongolian basket weaving forum.',
            publisher: { '@id': `${SITE}#organization` }
          },
          {
            '@type': 'Organization',
            '@id': `${SITE}#organization`,
            name: 'nodentity',
            url: SITE,
            logo: { '@type': 'ImageObject', url: `${SITE}icon-512.png`, width: 512, height: 512 }
          }
        ]
      }
    ]);
  });
}
