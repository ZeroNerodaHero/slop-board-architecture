(() => {
  if (window.__silentTests) return;
  window.__silentTests = true;
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (Offline) {
    const Silent = function () {
      const c = new Offline(2, 48000, 48000);
      let state = 'running';
      Object.defineProperty(c, 'state', { get: () => state });
      c.resume = async () => { state = 'running'; };
      c.suspend = async () => { state = 'suspended'; };
      c.close = async () => { state = 'closed'; };
      c.createMediaStreamSource = c.createMediaElementSource = () => c.createGain();
      c.createMediaStreamDestination = () => Object.assign(c.createGain(), { stream: new MediaStream() });
      return c;
    };
    for (const name of ['AudioContext', 'webkitAudioContext']) if (window[name]) window[name] = Silent;
  }

  const media = HTMLMediaElement.prototype;
  const real = Object.fromEntries(['muted', 'paused', 'srcObject', 'autoplay'].map((name) => [name, Object.getOwnPropertyDescriptor(media, name)]));
  const { play, pause } = media;
  const own = new WeakMap();
  const of = (el) => own.get(el) || own.set(el, {}).get(el);
  const tell = (el, name) => queueMicrotask(() => el.dispatchEvent(new Event(name)));
  const redefine = (proto, name, get, set) => Object.defineProperty(proto, name, { ...real[name], get, ...(set && { set }) });

  const audio = HTMLAudioElement.prototype;
  const start = (el) => {
    if (of(el).playing) return;
    of(el).playing = true;
    tell(el, 'play');
    tell(el, 'playing');
  };
  const startIfAuto = (el) => {
    if (of(el).autoplay && (of(el).stream || el.currentSrc || el.src)) start(el);
  };
  audio.play = async function () {
    start(this);
  };
  audio.pause = function () {
    if (!of(this).playing) return;
    of(this).playing = false;
    tell(this, 'pause');
  };
  redefine(audio, 'paused', function () {
    return !of(this).playing;
  });
  redefine(audio, 'srcObject', function () {
    return of(this).stream ?? null;
  }, function (stream) {
    of(this).stream = stream;
    startIfAuto(this);
  });
  redefine(audio, 'autoplay', function () {
    return !!of(this).autoplay;
  }, function (on) {
    of(this).autoplay = !!on;
    startIfAuto(this);
  });
  audio.setAttribute = function (name, value) {
    if (name.toLowerCase() === 'autoplay') this.autoplay = true;
    else Element.prototype.setAttribute.call(this, name, value);
  };

  const hush = (el) => {
    if (!real.muted.get.call(el)) real.muted.set.call(el, true);
  };
  const mutedOf = (el) => of(el).muted ?? el.defaultMuted;
  const video = HTMLVideoElement.prototype;
  for (const proto of [audio, video])
    redefine(proto, 'muted', function () {
      return mutedOf(this);
    }, function (on) {
      const was = mutedOf(this);
      of(this).muted = !!on;
      hush(this);
      if (was !== !!on) tell(this, 'volumechange');
    });
  redefine(video, 'srcObject', function () {
    return of(this).stream ?? real.srcObject.get.call(this);
  }, function (stream) {
    const loud = stream instanceof MediaStream && stream.getAudioTracks().length > 0;
    of(this).stream = loud ? stream : null;
    hush(this);
    real.srcObject.set.call(this, loud ? new MediaStream(stream.getVideoTracks()) : stream);
  });
  video.play = function () {
    hush(this);
    return play.call(this);
  };

  for (const name of ['createElement', 'createElementNS']) {
    const make = Document.prototype[name];
    Document.prototype[name] = function (...args) {
      const el = make.apply(this, args);
      if (el instanceof HTMLMediaElement) hush(el);
      return el;
    };
  }
  window.Audio = new Proxy(window.Audio, {
    construct: (make, args) => {
      const el = new make();
      hush(el);
      if (args.length) {
        el.preload = 'auto';
        el.src = args[0];
      }
      return el;
    }
  });
  const catchUp = ({ target }) => {
    if (!(target instanceof HTMLMediaElement)) return;
    hush(target);
    if (!(target instanceof HTMLAudioElement)) return;
    if (real.autoplay.get.call(target)) {
      target.removeAttribute('autoplay');
      target.autoplay = true;
    }
    if (!real.paused.get.call(target)) {
      pause.call(target);
      start(target);
    }
    startIfAuto(target);
  };
  for (const name of ['loadstart', 'play']) document.addEventListener(name, catchUp, true);
})();
