const isMac = (page) => page.evaluate(() => /mac|iphone/i.test(navigator.userAgentData?.platform || `${navigator.platform} ${navigator.userAgent}`));

exports.pressSave = async (page) => page.keyboard.press((await isMac(page)) ? 'Meta+s' : 'Control+s');
