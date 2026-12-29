// The studio and the muxer use the same source clock and speech detector.
// One frame is 1,600 mono samples. Save only the final mixed movie.
export const sampleRate = 48000;
export const samplesPerFrame = sampleRate / 30;
export const controlsPerSecond = 100;
const windowSize = sampleRate / controlsPerSecond;
const clamp = (x) => Math.max(0, Math.min(1, x));
const soften = (x) => x * x * (3 - 2 * x);

// Decode audio in the creator's browser. The service accepts only a bounded,
// raw mono stream. There is no uploaded filename or audio container to parse.
export function downmix(buffer) {
  if (buffer.sampleRate !== sampleRate || buffer.duration > 600)
    throw Error("Choose up to ten minutes of audio.");
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i),
  );
  const pcm = new Int16Array(buffer.length);
  for (let i = 0; i < pcm.length; i++) {
    let v = 0;
    for (const channel of channels) v += channel[i];
    pcm[i] = Math.round(32767 * Math.max(-1, Math.min(1, v / channels.length)));
  }
  return pcm;
}

export function prepareVoice(pcm) {
  if (
    !(pcm instanceof Int16Array) ||
    pcm.length < samplesPerFrame ||
    pcm.length > 600 * sampleRate
  )
    throw Error("Choose between one frame and ten minutes of narration.");
  const rms = new Float32Array(Math.ceil(pcm.length / windowSize));
  const voice = new Int16Array(pcm.length);
  // A DC blocker also attenuates handling noise below about 50 Hz.
  let previous = 0,
    y = 0,
    energy = 0,
    top = 0;
  for (let i = 0; i < pcm.length; i++) {
    const x = pcm[i] / 32768;
    y = x - previous + 0.9935 * y;
    previous = x;
    voice[i] = 32767 * Math.max(-1, Math.min(1, y));
    energy += y * y;
    if ((i + 1) % windowSize === 0 || i === pcm.length - 1) {
      const k = Math.floor(i / windowSize);
      rms[k] = Math.sqrt(energy / windowSize);
      top = Math.max(top, rms[k]);
      energy = 0;
    }
  }
  if (top < 0.0005)
    throw Error("No audible voice detected. Choose a louder recording.");
  // Exclude the quiet parts from levelling. Bound amplification for noisy mics.
  let count = 0,
    total = 0;
  for (const sample of rms)
    if (sample > top * 0.09) {
      total += sample * sample;
      count++;
    }
  const gain = Math.min(15, 0.145 / Math.sqrt(total / count));
  const edge = Math.min(336, voice.length / 2);
  for (let i = 0; i < voice.length; i++) {
    const value = (voice[i] * gain) / 32768;
    const fade = clamp(Math.min(i, voice.length - 1 - i) / edge);
    const limited = value / Math.sqrt(1 + (value / 0.867) ** 2);
    voice[i] = Math.round(32767 * fade * limited);
  }
  const activity = Float32Array.from(rms, (n) =>
    soften(clamp((n / top - 0.026) / 0.084)),
  );
  return { voice, activity };
}

// Anticipate consonants by 90 ms. Follow sustained speech through short word
// gaps and restore the music smoothly after a phrase.
export function bedEnvelope(activity, frames, { start, bed, level }) {
  const values = new Float32Array(
    Math.ceil((frames * controlsPerSecond) / 30) + 2,
  );
  if (bed === "mute") return values;
  const gain = 10 ** (level / 20);
  if (bed === "constant") return values.fill(gain);
  if (bed !== "duck") throw Error("Choose how to mix the original sound.");
  const offset = Math.round((start * controlsPerSecond) / 30);
  values.set(activity.subarray(0, values.length - offset), offset);
  let hold = 0,
    lower = 0;
  for (let i = 0; i < values.length; i++) {
    if (values[i] >= lower) {
      lower = values[i];
      hold = 28;
    } else if (hold > 0) hold--;
    else lower = Math.max(values[i], lower * 0.976);
    values[i] = lower;
  }
  let ahead = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    ahead = Math.max(values[i], ahead - 1 / 9);
    values[i] = 1 - (1 - gain) * soften(ahead);
  }
  return values;
}
