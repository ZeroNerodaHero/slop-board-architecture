module.exports = (page) =>
  page.evaluate(() => {
    const clean = (sheet) => {
      for (let n = sheet.cssRules.length - 1; n >= 0; n -= 1) {
        const rule = sheet.cssRules[n];
        if (rule.selectorText?.includes('::-webkit-scrollbar')) sheet.deleteRule(n);
        else if (rule.cssRules) clean(rule);
      }
    };
    for (const sheet of document.styleSheets) clean(sheet);
  });
