// An independent buffer can play a very slow or fast shot even on browsers
// that silence media elements outside their normal playback-rate range.
// Decode only on explicit play, and hold at most one film for this inspector.
export function takeAudio(signal) {
  let audio, path, pending, node;
  function stop() {
    if (!node) return;
    node.stop();
    node.disconnect();
    node = null;
  }
  signal.addEventListener(
    "abort",
    () => {
      stop();
      pending = null;
      audio?.close().catch(() => {});
    },
    { once: true },
  );
  async function prepare(url) {
    audio ??= new AudioContext({ sampleRate: 48000 });
    const resume = audio.resume();
    if (url !== path || !pending) {
      path = url;
      pending = fetch(url, { signal })
        .then((response) => {
          if (!response.ok) throw Error("Unable to read clip audio.");
          return response.arrayBuffer();
        })
        .then((data) => audio.decodeAudioData(data));
    }
    const task = pending;
    try {
      const [buffer] = await Promise.all([task, resume]);
      return buffer;
    } catch (error) {
      if (task === pending) pending = null;
      throw error;
    }
  }
  function play(buffer, take, frame) {
    stop();
    const start = (take.start + frame * take.speed) / 30;
    const length = take.end / 30 - start;
    if (length <= 0 || signal.aborted) return;
    node = audio.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = take.speed;
    const volume = audio.createGain(),
      now = audio.currentTime;
    const duration = length / take.speed;
    const fade = Math.min(0.005, duration / 2);
    volume.gain.setValueAtTime(0, now);
    volume.gain.linearRampToValueAtTime(1, now + fade);
    volume.gain.setValueAtTime(1, now + duration - fade);
    volume.gain.linearRampToValueAtTime(0, now + duration);
    node.connect(volume).connect(audio.destination);
    node.start(now, start, length);
    node.stop(now + duration);
  }
  return { prepare, play, stop };
}
