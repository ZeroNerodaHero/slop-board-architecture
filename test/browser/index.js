const { join } = require('node:path');
const playwright = require('playwright');
const SILENT = { path: join(__dirname, 'silent.js') };
const running = new Map();

const silent = (type) => {
  const own = { name: () => type.name() };
  own.launch = async (options = {}) => {
    const wanted = { ...options, headless: true };
    const key = JSON.stringify([type.name(), wanted]);
    if (!running.has(key)) running.set(key, { users: 0, started: type.launch(wanted) });
    const shared = running.get(key);
    shared.users += 1;
    const leave = () => {
      shared.users -= 1;
      if (!shared.users && running.get(key) === shared) running.delete(key);
      return !shared.users;
    };
    let browser;
    try {
      browser = await shared.started;
    } catch (e) {
      leave();
      throw e;
    }
    const contexts = new Set();
    let closing;
    const close = async () => {
      const last = leave();
      await Promise.all([...contexts].map((context) => context.close()));
      if (last) await browser.close();
    };
    return {
      newContext: async (opts) => {
        const context = await browser.newContext(opts);
        contexts.add(context);
        context.on('close', () => contexts.delete(context));
        await context.addInitScript(SILENT);
        return context;
      },
      newBrowserCDPSession: () => browser.newBrowserCDPSession(),
      browserType: () => own,
      close: () => (closing ??= close())
    };
  };
  return own;
};

module.exports = {
  chromium: silent(playwright.chromium),
  webkit: silent(playwright.webkit),
  firefox: silent(playwright.firefox),
  devices: playwright.devices,
  request: playwright.request
};
