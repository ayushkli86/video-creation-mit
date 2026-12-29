# Export parity

`npm run test:parity` checks that what Studio shows is what it delivers. It runs as part of `npm run test:full` and needs FFmpeg with ffprobe and a Chrome that plays H.264 and AAC. Set `VC_CHROME` to use a specific browser.

Both tests in `scripts/parity.smoke.js` use synthetic media, a temporary `VC_DATA` directory and a free port. They use no accounts, provider keys or private footage. Layer scenes have a separate check below.

For paused seeks, the ruler can advance before the browser presents the next decoded video frame. Studio checks the sample timestamp when available and repaints on presentation. Browser comparisons wait for the viewer to finish painting the requested source frame. Run `node --test test/episode-clock.test.js` to check late callbacks, repeated seeks and skipped spans. Run `npm run test:workspace` to compare a jump from frame 54 to the final frame of a 90-frame MP4.

## Joint editing of a Studio cut

`scripts/parity-joint.js` plays a person through the browser API and an agent through its own MCP process.

The recording has 255 frames at 30 fps, a frame number burned into the picture and two continuous chirps. Removing source frames `[30,45)` gives 240 output frames. The person approves TikTok, YouTube and X, then protects Instagram source `[75,255)`, which is output `[60,240)`. The agent raises one key of a 45-frame Instagram title with keys at 0, 18, 27 and 36. The expected change is output `[1,27)`.

The agent's stale edit, a shared caption change, two edits that reach the protected interval and an approval attempt must all be refused without creating a revision.

| Layer               | What must hold                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Uncompressed frames | Exactly output `[1,27)` differs. Two renders of one revision are identical.                                         |
| MCP preview         | Exact match to the encoder's frame at outputs 0, 1, 18, 26, 27, 29, 30, 44, 45, 59, 60 and 239.              |
| Monitor             | The browser canvas matches the delivered frame at those outputs. Another revision's delivery must fail.             |
| Decoded MP4         | Burned frame numbers follow the cut. Every frame stays close to its uncompressed frame. A one-frame slip must fail. |
| A against B         | Unedited frames stay within the stable tolerance. Every moved frame exceeds the change threshold.                   |
| Audio               | A, a repeat of A and B decode to the same samples, and match a reference made from the expected cut.                |
| Text and cover      | SRT, post and cover match. The manifest differs only in revision, the edited key and file fingerprints.             |
| Other destinations  | Uncompressed frames, decoded frames, audio, SRT, post, cover and approval are kept.                                 |

A second, unprotected copy changes the framing of source frame 75 alone. The review must report `[75,76)`, only output 60 may differ before compression, and the decoded delivery must show it there.

## Tolerances

Compression can affect neighbouring frames. In the reference run all 214 unedited frames differed slightly after encoding A and B, although their uncompressed pixels were the same. Luma errors are 8-bit values averaged over 2×2 output pixels. A block is 16×16 output pixels.

| Comparison                                        | Limit          | Observed              |
| ------------------------------------------------- | -------------- | --------------------- |
| Uncompressed to decoded, frame mean / worst block | 2 / 12         | 0.03 / 3.2            |
| Unedited frames, A to B, mean / worst block       | 1 / 8          | 0.02 / 2.3            |
| Moved title, worst block of the weakest frame     | at least 24    | 140                   |
| Preview to encoder                                | 0 RGB levels   | 0                     |
| Monitor to delivery, worst RGB block              | 48             | 26 correct, 165 wrong |
| Audio to reference, per frame and channel         | at least 60 dB | above 200 dB          |

The observed column comes from one macOS machine with FFmpeg 9.0.2 and Node 22.23.5. Other builds have not been measured.

The picture and change limits were chosen before the first run. Initial runs helped identify three details.

- **Preview.** The preview and the encoder composite text through the same overlay canvas. The test requires the pixels to match exactly. The standalone JPEG cover is generated from the first retained picture before H.264 compression so that subsequent edits cannot alter it through codec lookahead.
- **Audio.** A 20 dB floor against the uncompressed cut was wrong. FFmpeg's AAC encoder alone falls to about 8–10 dB on isolated frames of this signal. The test now encodes the expected samples with the same settings and compares against that.
- **Monitor.** The block limit sits between the measured correct and wrong deliveries. The older whole-region check in `scripts/compare-video.js` scored the wrong delivery 6.0 against a limit of 8, so it does not catch this title move on its own.

The audio control silences 1,600 samples per channel at 48 kHz, starting at two seconds. Injected into the delivered samples, it must fail output frame 60 alone. Applied before a real AAC encode, it must fail frame 60. Later frames may fail too because the encoder's state changes.

## Layers

`npm run test:conflicts` opens a native spring curve in a temporary 90-frame composition, closes the curve without changing it and checks the saved revision. It uses MCP to read the same timeline and export a silent H.264 clip. The browser canvas, MCP PNG and decoded MP4 must each place the centre of a moving rectangle within 1.5 pixels of its expected position. The test samples the first and last frames, the overshoot, the midpoint and both sides of the second key. The mean RGB error between each preview and the decoded MP4 must stay under 4 levels. The same suite exercises undo and the recovery of competing edits.

`npm run test:layers` also compares a multi-shot scene on both sides of each cut. Both suites run under `npm run test:full`.

## Per-frame record

The temporary project is removed after the run. To keep the measurements, set `PARITY_REPORT` to a file outside the repository.

```sh
PARITY_REPORT=/tmp/parity.json npm run test:parity
```

The report lists each output frame with its source frame, whether the uncompressed pixels changed and the errors for A, the repeat and B.

The joint test takes about a minute and peaked near 1.5 GB of memory on the reference machine.
