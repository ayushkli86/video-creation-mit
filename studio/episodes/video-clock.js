// Use the presentation timestamp of the decoded frame. currentTime can already
// point to the following frame when a browser composites video and canvas.
export function videoClock(media, onFrame) {
  const decoded =
    typeof media.requestVideoFrameCallback === "function" &&
    typeof media.cancelVideoFrameCallback === "function";
  let handle = null,
    pending = null,
    sequence = 0;
  function cancel() {
    sequence++;
    pending = null;
    if (handle === null) return;
    if (decoded) media.cancelVideoFrameCallback(handle);
    else cancelAnimationFrame(handle);
    handle = null;
  }
  // A paused seek can fire seeked while drawImage still sees the old sample.
  // Listen before seeking so a presentation on either side of seeked works.
  function seek(frame, repaint) {
    if (media.paused) cancel();
    if (decoded && media.paused) {
      pending = frame;
      const run = sequence;
      const present = (_, { mediaTime }) => {
        if (sequence !== run) return;
        if (Math.round(mediaTime * 30) !== frame) {
          handle = media.requestVideoFrameCallback(present);
          return;
        }
        handle = pending = null;
        if (media.paused && !media.seeking) repaint();
      };
      handle = media.requestVideoFrameCallback(present);
    }
    media.currentTime = (frame + 0.1) / 30;
  }
  function ready() {
    if (pending === null || !media.paused) return true;
    // Repeated seeks to the same sample can produce no new callback. Check
    // the actual decoded timestamp when exposed, without retaining its buffer.
    // Other browsers keep the seeked fallback and repaint on presentation.
    if (typeof VideoFrame !== "function") return true;
    let sample;
    try {
      sample = new VideoFrame(media);
    } catch {
      return true;
    }
    const frame = Math.round((sample.timestamp * 30) / 1e6);
    sample.close();
    if (frame !== pending) return false;
    cancel();
    return true;
  }
  function schedule() {
    if (pending !== null && !media.paused) cancel();
    if (handle !== null || media.paused) return;
    const run = sequence;
    const tick = (_, metadata) => {
      if (run !== sequence) return;
      handle = null;
      if (media.paused) return;
      if (!media.seeking) {
        // MP4 timestamps for a 30 fps sequence can round down by a microsecond.
        const time = metadata?.mediaTime ?? media.currentTime;
        onFrame(Math.floor(time * 30 + 0.001));
      }
      if (run === sequence) schedule();
    };
    handle = decoded
      ? media.requestVideoFrameCallback(tick)
      : requestAnimationFrame(tick);
  }
  return { start: schedule, cancel, seek, ready };
}
