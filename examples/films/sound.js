// Local stereo instruments for the bundled films. All events are in video
// frames (1600 samples per frame), including the fractional eighth notes.
const sr = 48000;
const { sin, cos, exp, min, max, tanh, PI } = Math;
const tau = 2 * PI;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp = (t) => min(1, max(0, t));
function envelope(t, length, a = 0.008, r = 0.08) {
  return clamp(t / a) * clamp((length - t) / r);
}

// The score is a pure offline mix: no Web Audio clock or device dependency.
export function instruments(seed, seconds = 8) {
  const n = Math.round(sr * seconds);
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const noise = () => rand() * 2 - 1;
  const stereo = () => [new Float32Array(n), new Float32Array(n)];
  const dry = stereo(),
    band = stereo(),
    aux = stereo();
  const duck = new Float32Array(n);

  function voice(start, len, volume, pan, render, send = 0.12, bus = band) {
    const begin = Math.round(start * 1600),
      end = min(n, begin + Math.round(len * sr));
    const a = volume * cos((PI / 4) * (1 + pan)),
      b = volume * sin((PI / 4) * (1 + pan));
    for (let i = begin; i < end; i++) {
      const v = render((i - begin) / sr, len, i - begin);
      if (i < 0) continue;
      bus[0][i] += a * v;
      bus[1][i] += b * v;
      if (send) {
        aux[0][i] += a * v * send;
        aux[1][i] += b * v * send;
      }
    }
  }
  function kick(f, volume = 0.83, base = 51) {
    const begin = Math.round(f * 1600);
    voice(
      f,
      0.591,
      volume,
      0,
      (t, len, i) => {
        const transient = exp(-134 * t);
        const phase =
          tau *
          (base * t + 0.86 * (1 - exp(-44 * t)) + 0.64 * (1 - exp(-257 * t)));
        const v = tanh(
          1.43 * sin(phase) + 0.29 * sin(phase * 2) * exp(-23 * t),
        );
        if (begin + i >= 0)
          duck[begin + i] = max(
            duck[begin + i],
            exp(-11.5 * t) * min(1, t * 710),
          );
        return (
          envelope(t, len, 0.0005, 0.11) *
          (v * exp(-7.3 * t) + noise() * 0.34 * transient)
        );
      },
      0.018,
      dry,
    );
  }
  function bass(f, midi, duration, volume = 0.42, bite = 0.2) {
    const pitch = hz(midi);
    voice(
      f,
      duration,
      volume,
      0,
      (t, len) => {
        const a = tau * (t * pitch + 0.052 * (1 - exp(-120 * t)));
        const brightness = bite * exp(-13 * t);
        return (
          envelope(t, len, 0.003, 0.045) *
          tanh(
            1.21 * sin(a) +
              (0.29 + brightness) * sin(2 * a) +
              brightness * sin(3 * a) +
              0.08 * sin(4 * a),
          ) *
          exp(-0.85 * t)
        );
      },
      0.012,
    );
  }
  // One-pole high/low pair with moving passband for air, tape hiss and sweeps.
  function air(f, len, vol, pan, lo, hi, shape, send = 0.18, move = 0) {
    let high = 0,
      low = 0;
    const k = 1 - exp((-tau * lo) / sr),
      d = 1 - exp((-tau * hi) / sr);
    voice(
      f,
      len,
      vol,
      pan,
      (t, length) => {
        const a = t / length;
        const m = 1 + move * a;
        low += min(1, k * m) * (noise() - low);
        high += min(1, d * m) * (low - high);
        return (low - high) * shape(a);
      },
      send,
    );
  }
  function hat(f, vol = 0.14, len = 0.086, pan = 0.17) {
    air(
      f,
      len,
      vol,
      pan,
      18000,
      6550,
      (t) => exp(-5.4 * t) * envelope(t, 1, 0.016, 0.27),
      0.15,
    );
  }
  function clap(f, vol = 0.35) {
    for (let i = 0; i < 3; i++)
      air(
        f + 0.33 * i,
        0.034,
        vol * 0.65,
        (i - 1) * 0.34,
        9051,
        871,
        (t) => exp(-2.9 * t) * envelope(t, 1, 0.021, 0.3),
        0.12,
      );
    air(
      f + 0.63,
      0.31,
      vol,
      0.006,
      5324,
      561,
      (t) => exp(-6 * t) * envelope(t, 1, 0.012, 0.2),
      0.34,
    );
    voice(
      f,
      0.19,
      vol * 0.38,
      0,
      (t) => sin(tau * 177 * t) * exp(-20 * t),
      0.078,
    );
  }
  function sweep(f, frames, gain = 0.14) {
    for (const p of [-0.67, 0.67])
      air(
        f - frames,
        (frames / 30) * 1.35,
        gain,
        p,
        1344,
        490,
        (t) => envelope(t, 1, 0.34, 0.26) * exp(-13 * (t - 0.71) ** 2),
        0.37,
        5,
      );
  }
  function key(f, midi, len, vol, pan = 0.04, tone = 0.6, send = 0.39) {
    const freq = hz(midi);
    voice(
      f,
      len,
      vol,
      pan,
      (t, length) => {
        const a = tau * t * freq;
        const e = tone * (0.32 * exp(-3 * t) + 1.62 * exp(-41 * t));
        const body =
          sin(a + e * sin(2.005 * a)) +
          0.21 * sin(0.998 * a + 0.14) +
          0.13 * sin(3 * a) * exp(-5 * t);
        const tine =
          0.18 * sin(5.017 * a + 0.84) * exp(-17 * t) +
          noise() * 0.11 * exp(-124 * t);
        return (
          (body + tine) * exp(-2.56 * t) * envelope(t, length, 0.003, 0.061)
        );
      },
      send,
    );
  }
  function pad(f, notes, frames, vol = 0.05, bloom = 0.39) {
    for (const [j, note] of notes.entries()) {
      const h = hz(note);
      const offset = rand() * 6.28,
        pan = 0.42 * (j % 2 ? 1 : -1);
      voice(
        f,
        frames / 30,
        vol,
        pan,
        (t, len) => {
          const phase = tau * h * t + 0.081 * sin(tau * 4.4 * t + offset);
          const wave =
            sin(phase) +
            0.42 * sin(phase * 1.006) +
            0.28 * sin(phase * 0.994 + offset) +
            0.18 * sin(phase * 2) +
            0.087 * sin(phase * 3.001);
          return (
            envelope(t, len, min(0.8, len * 0.24), min(len * 0.37, 0.95)) *
            wave *
            (0.88 + 0.09 * cos(t * 5 + offset))
          );
        },
        bloom,
      );
    }
  }
  // Damped delay line excited once per note, for the nylon strings.
  function string(f, midi, len, vol, pan = 0) {
    const freq = hz(midi);
    const period = Math.round(sr / freq - 0.5);
    const buffer = Float32Array.from(
      { length: period },
      (_, i) =>
        0.69 * noise() +
        0.45 * sin((tau * i) / period) +
        0.3 * sin((tau * i * 2) / period),
    );
    let avg = 0,
      high = 0;
    for (const v of buffer) avg += v / period;
    for (let j = 0; j < period; j++) buffer[j] -= avg;
    const damp = 0.994 - (61 / freq) * 0.014;
    voice(
      f,
      len,
      vol,
      pan,
      (t, l, i) => {
        const p = i % period,
          v = buffer[p];
        buffer[p] = damp * (v + buffer[(p + 1) % period]) * 0.5;
        high += 0.24 * (v - high);
        return (
          (high + 0.035 * noise() * exp(-121 * t)) *
          envelope(t, l, 0.003, 0.105)
        );
      },
      0.56,
    );
  }
  function tap(f, vol = 0.31, pan = 0.12, ratio = 1) {
    voice(
      f,
      0.064,
      vol,
      pan,
      (t, len) => {
        const a = ratio * tau * t;
        return (
          (sin(a * 819) * exp(-99 * t) +
            0.64 * sin(a * 2441) * exp(-141 * t) +
            noise() * 0.4 * exp(-312 * t)) *
          envelope(t, len, 0.0004, 0.007)
        );
      },
      0.24,
      dry,
    );
  }
  // Three slightly detuned oscillators run through a moving low pass. Open
  // the filter on the attack of a stab, or sweep slowly on a sustained note.
  function analog(f, midi, len, vol, pan = 0, brightness = 1, send = 0.24) {
    const pitch = hz(midi);
    let b = 0,
      a = 0;
    voice(
      f,
      len,
      vol,
      pan,
      (t, d) => {
        const p = pitch * t;
        const saw = (phase) => 2 * (phase - Math.floor(phase)) - 1;
        const note =
          saw(p) +
          0.58 * saw(p * 0.991 + 0.023) +
          0.54 * saw(p * 1.006 - 0.047);
        const cutoff = min(
          0.91,
          (pitch / sr) *
            tau *
            (1.9 + brightness * (9 * exp(-19 * t) + 3.6 * exp(-8 * t))),
        );
        a += cutoff * (note - a);
        b += cutoff * (a - b);
        return (
          envelope(t, d, 0.003, 0.052) *
          (0.59 * sin(tau * p) + 0.74 * b) *
          exp(-2.16 * t)
        );
      },
      send,
    );
  }
  function contact(f, vol, pan, tone = 1) {
    let a = 0;
    voice(
      f,
      0.074,
      vol,
      pan,
      (t) => {
        a += 0.61 * (noise() - a);
        const resonance =
          sin(t * tau * tone * 338) * 0.6 + sin(t * tau * tone * 2044) * 0.26;
        return (a * 0.96 + resonance * 0.48) * exp(-108 * t) * min(1, t * 2800);
      },
      0.104,
      dry,
    );
    air(
      f + 0.63,
      0.067,
      0.4 * vol,
      pan,
      7614,
      713,
      (t) => exp(-5.73 * t) * min(1, t * 49),
      0.071,
    );
  }
  function finish(decay = 0.76, tail = 0.32) {
    // Tapped early reflections and an orthogonal four-delay feedback network.
    // Slightly different prime lengths keep short tonal clips from ringing.
    const lengths = [1543, 1871, 2137, 2401];
    const lines = lengths.map((k) => new Float32Array(k));
    const lp = new Float64Array(4),
      v = new Float64Array(4);
    const raw = Buffer.alloc(8 * n);
    const dc = [0, 0];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) {
        const d = lines[j][i % lengths[j]];
        lp[j] += 0.43 * (d - lp[j]);
        v[j] = lp[j];
        sum += v[j];
      }
      for (let j = 0; j < 4; j++) {
        const input = aux[j % 2][i] * (j > 1 ? -0.86 : 1);
        lines[j][i % lengths[j]] = input + decay * (v[j] - 0.5 * sum);
      }
      const trim = envelope(i, n, 64, tail * sr);
      for (let side = 0; side < 2; side++) {
        const echo =
          (i > 5487 ? aux[1 - side][i - 5487] * 0.29 : 0) +
          (i > 8431 ? aux[side][i - 8431] * 0.157 : 0);
        const wet = (v[side] + v[side + 2] * 0.59) * 0.375 + echo;
        const x = dry[side][i] + (band[side][i] + wet) * (1 - 0.59 * duck[i]);
        dc[side] += 0.00195 * (x - dc[side]);
        raw.writeFloatLE(
          tanh((x - dc[side]) * 1.13) * 0.83 * trim,
          8 * i + 4 * side,
        );
      }
    }
    return raw;
  }
  return {
    analog,
    contact,
    kick,
    bass,
    key,
    hat,
    clap,
    tap,
    sweep,
    air,
    string,
    pad,
    voice,
    rand,
    noise,
    finish,
  };
}
