(() => {
  if (window.__oldSafari) return;
  window.__oldSafari = true;
  const NEW = ':popover-open';
  for (const [on, names] of [[Element.prototype, ['matches', 'closest', 'querySelector', 'querySelectorAll']], [Document.prototype, ['querySelector', 'querySelectorAll']], [DocumentFragment.prototype, ['querySelector', 'querySelectorAll']]]) {
    for (const name of names) {
      const real = on[name];
      on[name] = function (selector) {
        if (String(selector).includes(NEW)) throw new DOMException(`'${selector}' is not a valid selector.`, 'SyntaxError');
        return real.call(this, selector);
      };
    }
  }
  const supports = CSS.supports;
  CSS.supports = (...asked) => !asked.join().includes(NEW) && supports.apply(CSS, asked);
  for (const name of ['popover', 'showPopover', 'hidePopover', 'togglePopover']) delete HTMLElement.prototype[name];
  delete Element.prototype.checkVisibility;
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (String(name).toLowerCase() !== 'popover') setAttribute.call(this, name, value);
  };
  const drop = (sheet) => {
    for (let i = sheet.cssRules.length - 1; i >= 0; i -= 1) {
      const rule = sheet.cssRules[i];
      if (rule.selectorText?.includes(NEW)) sheet.deleteRule(i);
      else if (rule.cssRules?.length) drop(rule);
    }
  };
  document.addEventListener('load', (e) => e.target.sheet && drop(e.target.sheet), true);
})();
