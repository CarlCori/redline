// Процедурный звук: шаги, прыжки, приземления, стены, зиплайны.
// Никаких ассетов — всё синтезируется через WebAudio.

export function createAudio() {
  let ctx = null, master = null, noise = null;
  let noiseSrc = null, windGain = null, windFilter = null;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
    const n = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noise = n;
    return ctx;
  }

  function burst(t, dur, freq, q, gain, type = 'bandpass') {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = type;
    filt.frequency.setValueAtTime(freq, t);
    filt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt).connect(g).connect(master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
    return filt;
  }

  function tone(t, dur, f0, f1, gain, type = 'sine') {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // name, vol (0..1)
  function play(name, vol = 1, surf = 'asphalt') {
    if (!ctx || vol <= 0 || mutedFlag) return;
    const t = ctx.currentTime;
    const v = Math.max(0.05, Math.min(1, vol));
    switch (name) {
      case 'step': {
        // разная поверхность: асфальт глухой, кровля гранулят, металл звенкий
        if (surf === 'metal')      burst(t, 0.07, 900 + Math.random() * 300, 2.4, 0.13 * v, 'bandpass');
        else if (surf === 'roof')  burst(t, 0.09, 480 + Math.random() * 200, 1.6, 0.15 * v, 'bandpass');
        else                       burst(t, 0.08, 320 + Math.random() * 160, 1.2, 0.16 * v, 'bandpass');
        break;
      }
      case 'jump':    tone(t, 0.13, 190, 430, 0.1 * v, 'triangle'); break;
      case 'land':    tone(t, 0.16, 110, 42, 0.22 * v); burst(t, 0.12, 240, 0.8, 0.16 * v, 'lowpass'); break;
      case 'hardland':tone(t, 0.22, 130, 38, 0.3 * v); burst(t, 0.3, 200, 0.7, 0.24 * v, 'lowpass'); break;
      case 'roll':    burst(t, 0.55, 260, 0.9, 0.2 * v, 'bandpass'); break;
      case 'slide':   burst(t, 0.4, 1500, 0.6, 0.14 * v, 'highpass'); break;
      case 'wall':    tone(t, 0.09, 260, 150, 0.1 * v, 'square'); burst(t, 0.08, 900, 1.5, 0.08 * v); break;
      case 'grab':    burst(t, 0.1, 500, 1.4, 0.14 * v); tone(t, 0.1, 150, 110, 0.08 * v, 'triangle'); break;
      case 'mantle':  tone(t, 0.14, 240, 520, 0.09 * v, 'triangle'); break;
      case 'vault':   burst(t, 0.18, 420, 1.0, 0.13 * v); break;
      case 'zip':     { const f = burst(t, 0.9, 300, 1.4, 0.16 * v); f.frequency.exponentialRampToValueAtTime(2200, t + 0.9); break; }
      case 'climb':   burst(t, 0.07, 700, 2.0, 0.09 * v); break;
      case 'fall':    tone(t, 0.5, 320, 60, 0.16 * v, 'sawtooth'); break;
      default: break;
    }
  }

  let mutedFlag = false;
  // постоянный шум ветра: громкость зависит от высоты и скорости
  function setWind(level) {
    if (mutedFlag) { if (windGain && ctx) windGain.gain.value = 0; return; }
    ensure();
    if (!ctx || !noiseSrc) {
      noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noise;
      noiseSrc.loop = true;
      windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 500;
      windGain = ctx.createGain();
      windGain.gain.value = 0;
      noiseSrc.connect(windFilter).connect(windGain).connect(master);
      noiseSrc.start();
    }
    const t = ctx.currentTime;
    windGain.gain.setTargetAtTime(Math.min(0.18, level * 0.18), t, 0.4);
    windFilter.frequency.setTargetAtTime(300 + level * 900, t, 0.4);
  }

  return {
    setWind,
    mute(m) { mutedFlag = !!m; },
    play,
    resume() { const c = ensure(); if (c && c.state === 'suspended') c.resume(); },
    unlock() { ensure(); this.resume(); },
    ready() { return !!ctx; },
  };
}
