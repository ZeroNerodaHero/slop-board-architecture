const { realpathSync } = require('node:fs');
const { join, resolve, sep } = require('node:path');
const playwright = require('playwright');
const SILENT = { path: join(__dirname, 'silent.js') };
const OURS = ['chromium', 'chromium-headless-shell'];
const running = new Map();

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

const isOurs = (path) => {
  const [folder] = /^.*?(?=[\\/]chromium-\d+[\\/])/.exec(playwright.chromium.executablePath()) || [];
  return Boolean(folder) && real(path).startsWith(real(folder) + sep);
};

const allowed = (type, options) => {
  if (process.env.INSTALLED_CHROME === '1' && type.name() === 'chromium') return { ...options, channel: 'chrome', executablePath: undefined };
  const { channel, executablePath } = options;
  const foreign = channel && !OURS.includes(channel) ? channel : executablePath && !isOurs(executablePath) ? executablePath : '';
  if (foreign) throw new Error(`"${foreign}" is not one of Playwright's own browsers, and tests open only those (INSTALLED_CHROME=1 is for a person who means the Chrome of this computer)`);
  return options;
};

const silent = (type, preset = () => ({})) => {
  const own = { name: () => type.name() };
  own.launch = async (options = {}) => {
    const wanted = { ...allowed(type, { ...preset(), ...options }), headless: true };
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
  fullChromium: silent(playwright.chromium, () => ({ channel: process.env.BROWSER_CHANNEL || 'chromium' })),
  webkit: silent(playwright.webkit),
  firefox: silent(playwright.firefox),
  devices: playwright.devices,
  request: playwright.request
};
