import { $, api, button, el, networks, seconds, timecode } from "./ui.js";
import { cutChecks } from "./quality.js";

const hint = (message) => el("p", "hint", message);

function paceText(pace) {
  const captions =
    pace.lines +
    " " +
    (pace.burnedIn ? "on-screen" : "SRT") +
    " " +
    (pace.lines === 1 ? "caption" : "captions");
  return (
    captions +
    (pace.peakCps ? " · " + pace.peakCps + " characters/s at most" : "")
  );
}

function paceJumps(list, pace, jump, source = false) {
  list.append(hint(paceText(pace)));
  for (const item of pace.issues) {
    const name = item.kind === "title" ? "Title" : "Caption " + item.line;
    const at = source ? item.sourceStart : item.start;
    const label = name + " · " + seconds(item.end - item.start) + " to read";
    const text = el("span", "", label + " · try " + seconds(item.targetFrames));
    const action = button("", () => jump(at), "quality-jump", "locate-fixed");
    action.append(el("time", "", timecode(at)), text);
    list.append(action);
  }
  if (pace.issueCount > pace.issues.length)
    list.append(
      hint(
        "First " + pace.issues.length + " of " + pace.issueCount + " shown.",
      ),
    );
}

export function reviewPace(episode, channel, jump) {
  const panel = $("review-pace"),
    pace = cutChecks(episode, channel);
  panel.hidden = !pace.lines && !pace.peakCps;
  panel.querySelector("summary").textContent = pace.issueCount
    ? "Reading pace · " + pace.issueCount + " to check"
    : "Reading pace · " + pace.peakCps + " characters/s";
  const list = panel.querySelector(".quality-list");
  list.replaceChildren();
  paceJumps(list, pace, jump, true);
  list.append(
    hint(
      "Estimated from words and characters after trimming. Check the picture with sound off.",
    ),
  );
}

const hints = {
  still: "Check the hold on this frame.",
  black: "Check the dark interval.",
  headroom: "Leave more headroom for audio encoding.",
  quiet: "Check the quiet mix on a phone speaker.",
  silent: "The audio track is silent.",
  "missing-audio": "The expected audio could not be measured.",
  duration: "Frame count differs from the edit.",
};

function renderCheck(list, { media, pace }, jump) {
  list.replaceChildren();
  if (media) {
    const { audio, frames, issueCount, issues } = media;
    const level = audio
      ? [
          audio.lufs != null && audio.lufs + " LUFS",
          audio.truePeakDb != null && audio.truePeakDb + " dBTP",
        ]
          .filter(Boolean)
          .join(" · ") || "Silent"
      : "No measured audio";
    list.append(el("span", "quality-result", frames + " frames · " + level));
    for (const item of issues) {
      const label = hints[item.kind];
      if (item.start != null) {
        const at = button(
          "",
          () => jump(item.start),
          "quality-jump",
          "locate-fixed",
        );
        at.append(
          el("time", "", timecode(item.start)),
          el("span", "", label + " " + seconds(item.end - item.start)),
        );
        list.append(at);
      } else list.append(hint(label));
    }
    if (issueCount > issues.length)
      list.append(
        hint("First " + issues.length + " of " + issueCount + " shown."),
      );
    if (!issueCount)
      list.append(hint("No flags for audio, dark frames or stills."));
  } else
    list.append(
      hint("MP4 measurements unavailable. Check picture and sound manually."),
    );
  paceJumps(list, pace, jump);
}

export function deliveryCheck(root, channel, revision) {
  const panel = el(
    "details",
    "quality-playback",
    el("summary", "", "Review MP4"),
  );
  const path = root + "/" + channel;
  const list = el("div", "quality-list");
  const player = el("video");
  player.setAttribute(
    "aria-label",
    networks[channel] + " export · r" + revision,
  );
  player.controls = true;
  player.playsInline = true;
  player.preload = "metadata";
  const jump = (frame) => {
    player.pause();
    player.currentTime = (frame + 0.05) / 30;
    player.focus({ preventScroll: true });
  };
  panel.append(player, list);
  let stop;
  function release() {
    stop?.abort();
    player.pause();
    player.removeAttribute("src");
    player.load();
  }
  panel.ontoggle = async () => {
    if (!panel.open) return release();
    for (const other of $("modal-body").querySelectorAll(
      ".quality-playback[open]",
    ))
      if (other !== panel) other.open = false;
    const controller = (stop = new AbortController());
    const { signal } = controller;
    $("dialog").addEventListener("close", release, { once: true, signal });
    player.src = "/api/episodes" + path + "/video.mp4?play=1";
    list.replaceChildren(hint("Reading the export report…"));
    try {
      const data = await api(path + "/manifest.json", undefined, signal);
      if (signal.aborted) return;
      if (data.quality) renderCheck(list, data.quality, jump);
      else list.replaceChildren(hint("This export predates automatic checks."));
      if (data.evidence) {
        const { approval, protectedFrames } = data.evidence;
        if (approval)
          list.append(
            hint(
              "Creative approval · r" +
                approval.revision +
                " · " +
                new Date(approval.at).toLocaleString(),
            ),
          );
        for (const { source, output } of protectedFrames) {
          const label =
            "Protected · source " +
            timecode(source[0]) +
            " → MP4 " +
            timecode(output[0]);
          list.append(
            button(
              label,
              () => jump(output[0]),
              "quality-jump",
              "locate-fixed",
            ),
          );
        }
        const status = hint("Compare all four files with the saved export.");
        status.role = "status";
        const verify = button(
          "Verify files",
          async () => {
            verify.disabled = true;
            status.textContent = "Checking the MP4, cover, captions and post…";
            try {
              const result = await api(path + "/verify", undefined, signal);
              if (signal.aborted) return;
              status.textContent =
                "All four files match · MP4 SHA-256 " +
                result.videoSha256.slice(0, 12) +
                "…";
              status.title = result.videoSha256;
            } catch (error) {
              if (!signal.aborted)
                status.textContent = "Could not verify files. " + error.message;
            } finally {
              verify.disabled = false;
            }
          },
          "quality-jump",
          "shield-check",
        );
        list.append(verify, status);
      }
    } catch {
      if (!signal.aborted)
        list.replaceChildren(hint("Could not read the export report."));
    }
  };
  return panel;
}
