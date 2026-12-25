const http = require('node:http');
const playwright = require('./browser');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const wav = (seconds) => {
  const size = 8000 * seconds;
  const file = Buffer.alloc(44 + size, 128);
  file.write('RIFF');
  file.writeUInt32LE(36 + size, 4);
  file.write('WAVEfmt ', 8);
  for (const [value, at] of [[16, 16], [8000, 24], [8000, 28], [size, 40]]) file.writeUInt32LE(value, at);
  for (const [value, at] of [[1, 20], [1, 22], [1, 32], [8, 34]]) file.writeUInt16LE(value, at);
  file.write('data', 36);
  return file;
};
const listen = () => {
  window.heard = [];
  for (const name of ['play', 'playing', 'pause', 'volumechange']) document.addEventListener(name, (e) => window.heard.push(`${e.target.id} ${name}`), true);
};
const PAGE = `<!doctype html><script>(${listen})()</script><audio id="markup" src="/sound.wav" autoplay loop></audio><iframe src="/frame"></iframe>`;
const real = (page, id, name) =>
  page.evaluate(([id, name]) => {
    const value = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name).get.call(document.getElementById(id));
    return value instanceof MediaStream ? value.getTracks().map((track) => track.kind).join(' ') : value;
  }, [id, name]);

const CASES = {
  'an audio context never reaches the speakers and still runs': async (page) => {
    const seen = await page.evaluate(async () => {
      const ctx = new AudioContext({ sampleRate: 48000 });
      const first = ctx.state;
      const wave = ctx.createOscillator();
      wave.connect(ctx.createGain()).connect(ctx.destination);
      wave.start();
      await ctx.suspend();
      const second = ctx.state;
      await ctx.resume();
      return { offline: ctx instanceof OfflineAudioContext, states: [first, second, ctx.state].join(' '), at: ctx.currentTime };
    });
    expect(seen.offline && seen.states === 'running suspended running' && seen.at === 0, JSON.stringify(seen));
  },
  'the script is in a frame and in a window the page opens': async (page) => {
    const [opened] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/frame'))]);
    await opened.waitForLoadState();
    const inside = await Promise.all([...page.frames(), opened].map((one) => one.evaluate(() => window.__silentTests === true)));
    expect(inside.length > 2 && inside.every(Boolean), `silent in ${inside}`);
  },
  'an autoplay sound in the page says it plays and stays still': async (page) => {
    await page.waitForFunction(() => window.heard.includes('markup playing'));
    await page.waitForTimeout(500);
    const still = await real(page, 'markup', 'paused');
    const seen = await page.evaluate(() => [document.querySelector('#markup').paused, document.querySelector('#markup').currentTime].join(' '));
    expect(still && seen === 'false 0', `really paused ${still}, the page sees ${seen}`);
  },
  'a sound played by the page is played and paused once each': async (page) => {
    const seen = await page.evaluate(async () => {
      const sound = document.body.appendChild(new Audio('/sound.wav'));
      sound.id = 'made';
      await sound.play();
      const on = sound.paused;
      sound.pause();
      sound.pause();
      await new Promise((done) => setTimeout(done, 100));
      return { on, off: sound.paused, heard: window.heard.filter((line) => line.startsWith('made ')).join(', ') };
    });
    expect(seen.on === false && seen.off === true && seen.heard === 'made play, made playing, made pause', JSON.stringify(seen));
  },
  'a stream is kept off an audio element and its sound off a video': async (page) => {
    const kept = await page.evaluate(() => {
      const [from, to] = [new RTCPeerConnection(), new RTCPeerConnection()];
      const track = from.addTransceiver('audio').receiver.track;
      const picture = to.addTransceiver('video').receiver.track;
      const stream = new MediaStream([track, picture]);
      const sound = document.body.appendChild(document.createElement('audio'));
      const video = document.body.appendChild(document.createElement('video'));
      sound.id = 'sound';
      video.id = 'video';
      sound.autoplay = true;
      sound.srcObject = video.srcObject = stream;
      return sound.srcObject === stream && video.srcObject === stream && !sound.paused;
    });
    const [sound, video] = await Promise.all([real(page, 'sound', 'srcObject'), real(page, 'video', 'srcObject')]);
    expect(kept && sound === null && video === 'video', `the page sees its stream ${kept}, attached: ${sound} and ${video}`);
  },
  'a sound and a video are really muted while the page sees what it set': async (page) => {
    const seen = await page.evaluate(async () => {
      const made = [document.createElement('video'), document.createElement('audio'), new Audio('/sound.wav')];
      const seen = made.map((el, i) => {
        document.body.append(el);
        el.id = `loud${i}`;
        const first = el.muted;
        el.muted = true;
        el.muted = false;
        return `${first} ${el.muted}`;
      });
      await new Promise((done) => setTimeout(done, 100));
      return seen.join(', ');
    });
    const quiet = await Promise.all(['loud0', 'loud1', 'loud2', 'markup'].map((id) => real(page, id, 'muted')));
    expect(quiet.every(Boolean) && seen === 'false false, false false, false false', `really muted ${quiet}, the page sees ${seen}`);
  }
};

(async () => {
  let failed = 0;
  const server = http.createServer((req, res) => {
    const sound = req.url === '/sound.wav';
    res.writeHead(200, { 'content-type': sound ? 'audio/wav' : 'text/html' });
    res.end(sound ? wav(5) : req.url === '/' ? PAGE : '<!doctype html><p>frame</p>');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      for (const [name, run] of Object.entries(CASES)) {
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          await page.goto(`http://127.0.0.1:${server.address().port}/`);
          await run(page);
          console.log(`PASS  ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
        } finally {
          await context.close();
        }
      }
      await browser.close();
    })
  );
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
