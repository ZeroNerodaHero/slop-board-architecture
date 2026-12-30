import assert from "node:assert/strict";
import { test } from "node:test";

import type { AboutPage } from "../src/infra/about-blocks.ts";
import { finish, finishWord, NOT_SAVED, notPublished, notSaved, refusedFor, whyRefused } from "../src/infra/about-finish.ts";

const page = (n: number) => ({ blocks: [], n }) as unknown as AboutPage;

test("the button says publish with unpublished changes and done without", () => {
  assert.equal(finishWord(true), "publish");
  assert.equal(finishWord(false), "done");
});

test("with changes it flushes, then publishes, then closes with the published page", async () => {
  const order: string[] = [];
  const live = page(2);
  const out = await finish({
    flush: async () => {
      order.push("flush");
    },
    changed: () => true,
    publish: async () => {
      order.push("publish");
      return live;
    },
    live: null,
  });
  assert.deepEqual(order, ["flush", "publish"]);
  assert.deepEqual(out, { close: true, live });
});

const turning = (from: boolean, to: boolean) => {
  let changed = from;
  let published = 0;
  const out = finish({
    flush: async () => {
      changed = to;
    },
    changed: () => changed,
    publish: async () => {
      published += 1;
      return page(3);
    },
    live: page(1),
  });
  return out.then((end) => ({ end, published }));
};

test("a press on publish still publishes when the flush leaves nothing changed", async () => {
  assert.deepEqual(await turning(true, false), { end: { close: true, live: page(3) }, published: 1 });
});

test("a press on done never publishes changes picked up by the flush", async () => {
  assert.deepEqual(await turning(false, true), { end: { close: false, status: "" }, published: 0 });
});

test("a failed publish keeps the editor open with the reason", async () => {
  const out = await finish({
    flush: async () => {},
    changed: () => true,
    publish: async () => {
      throw new Error("server said no");
    },
    live: null,
  });
  assert.deepEqual(out, {
    close: false,
    status: "not published: server said no",
  });
});

test("a failed publish without a message still says why", async () => {
  const out = await finish({
    flush: async () => {},
    changed: () => true,
    publish: async () => {
      throw "nope";
    },
    live: null,
  });
  assert.deepEqual(out, {
    close: false,
    status: "not published: could not publish",
  });
});

test("without changes it flushes and closes without publishing", async () => {
  const order: string[] = [];
  const prior = page(1);
  const out = await finish({
    flush: async () => {
      order.push("flush");
    },
    changed: () => false,
    publish: async () => {
      order.push("publish");
      return page(9);
    },
    live: prior,
  });
  assert.deepEqual(order, ["flush"]);
  assert.deepEqual(out, { close: true, live: prior });
});

test("a failed draft save never publishes the stale server copy", async () => {
  let published = 0;
  const out = await finish({
    flush: async () => {
      throw new Error(NOT_SAVED);
    },
    changed: () => true,
    publish: async () => {
      published += 1;
      return page(4);
    },
    live: null,
  });
  assert.equal(published, 0);
  assert.deepEqual(out, { close: false, status: NOT_SAVED });
});

const steps = (order: string[], changed: () => boolean, uploads: () => Promise<boolean>) => ({
  uploads: async () => {
    order.push("uploads");
    return uploads();
  },
  flush: async () => {
    order.push("flush");
  },
  changed,
  publish: async () => {
    order.push("publish");
    return page(7);
  },
  live: null,
});

test("a running upload is waited for before the draft is saved and published", async () => {
  const order: string[] = [];
  const out = await finish(steps(order, () => true, async () => true));
  assert.deepEqual(order, ["uploads", "flush", "publish"]);
  assert.equal(out.close, true);
});

test("a failed upload keeps the editor open with the existing words", async () => {
  const order: string[] = [];
  const out = await finish(
    steps(order, () => true, async () => {
      throw new Error("upload failed");
    }),
  );
  assert.deepEqual(order, ["uploads"]);
  assert.deepEqual(out, {
    close: false,
    status: "not published: upload failed",
  });
});

test("a press on done never publishes the picture that landed meanwhile", async () => {
  const order: string[] = [];
  let changed = false;
  const out = await finish(
    steps(order, () => changed, async () => (changed = true)),
  );
  assert.deepEqual(order, ["uploads", "flush"]);
  assert.deepEqual(out, { close: true, live: null, draft: true });
});

test("a press on done never publishes a preset that dropped the running upload", async () => {
  const order: string[] = [];
  let changed = false;
  const out = await finish(
    steps(order, () => changed, async () => {
      changed = true;
      return false;
    }),
  );
  assert.deepEqual(order, ["uploads", "flush"]);
  assert.deepEqual(out, { close: false, status: "" });
});

test("a press that began on done never publishes, also when the word turned before it ended", async () => {
  const order: string[] = [];
  const out = await finish({ ...steps(order, () => true, async () => false), meant: "done" });
  assert.deepEqual(order, ["uploads", "flush"]);
  assert.deepEqual(out, { close: false, status: "" });
});

test("a retry of a failed publish saves first, waits for the uploads, and publishes what was asked for at the press", async () => {
  for (const landed of [false, true]) {
    const did: string[] = [];
    let changed = true;
    const live = page(3);
    const out = await finish({
      meant: "publish",
      again: true,
      flush: async (asked) => {
        did.push(`flush ${asked}`);
        changed = false;
      },
      uploads: async () => {
        did.push("uploads");
        return landed;
      },
      changed: () => changed,
      publish: async () => {
        did.push("publish");
        return live;
      },
      live: null,
    });
    assert.deepEqual([did, out], [["flush true", "uploads", ...(landed ? ["flush true"] : []), "publish"], { close: true, live }]);
  }
  const down = await finish({
    again: true,
    flush: async () => {
      throw new Error("down");
    },
    uploads: async () => assert.fail("the uploads are waited for before the save"),
    changed: () => true,
    publish: async () => assert.fail("published unsaved"),
    live: null,
  });
  assert.deepEqual(down, { close: false, status: NOT_SAVED });
});

for (const text of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])
  test(`a dropped connection is told in plain words, not as "${text}"`, async () => {
    const lost = new TypeError(text);
    const words = "not published: could not reach the server";
    const out = await finish({
      flush: async () => {},
      changed: () => true,
      publish: () => Promise.reject(lost),
      live: null,
    });
    assert.deepEqual(out, { close: false, status: words });
    assert.equal(refusedFor("", lost), words);
    assert.equal(lost.message, text);
  });

test("a reason that is no dropped connection is told as it is", () => {
  for (const err of [new Error("no answer"), new Error("Load failed"), new TypeError("x is not a function")])
    assert.equal(notPublished(err), `not published: ${err.message}`);
});

const answered = (status: number, data: unknown) => Object.assign(new Error("http"), { status, data });

test("not saved says why only with the server's own sentence", () => {
  assert.equal(notSaved("blocks overlap"), "not saved: blocks overlap");
  assert.equal(notSaved(""), "not saved");
});

test("only a 400 with a sentence gives a reason", () => {
  assert.equal(whyRefused(answered(400, { error: "blocks overlap", block: "b1" })), "blocks overlap");
  assert.equal(whyRefused(answered(400, { error: "  not a link  " })), "not a link");
  assert.equal(whyRefused(answered(400, { error: "<b>bold</b>" })), "<b>bold</b>");
  for (const data of [null, "blocks overlap", {}, { error: "" }, { error: "  " }, { error: 7 }, { error: null }]) assert.equal(whyRefused(answered(400, data)), "");
  for (const status of [0, 401, 403, 404, 408, 409, 413, 429, 499, 500, 502, 503, 504]) assert.equal(whyRefused(answered(status, { error: "try again" })), "");
  for (const err of [new Error("blocks overlap"), new TypeError("Failed to fetch"), "blocks overlap", null, undefined]) assert.equal(whyRefused(err), "");
});
