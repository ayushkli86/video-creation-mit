import {
  $,
  el,
  api,
  modal,
  close,
  actions,
  button,
  report,
  timecode,
} from "./ui.js";
import { correctCue, validWords } from "./words.js";
import { parseCaptions, suggestStarts } from "./captions.js";

export function transcript({
  getEpisode,
  commit,
  player,
  hasSpeech,
  local = true,
}) {
  let active, shown;
  function highlight(frame) {
    if (!shown || $("captions-panel").hidden) return;
    const i = shown.cues.findIndex((c) => c.start <= frame && frame < c.end);
    if (active === i) return;
    $("cue-list").children[active]?.classList.remove("current");
    $("cue-list").children[i]?.classList.add("current");
    active = i;
  }

  function draw() {
    const episode = getEpisode();
    if (shown === episode) return;
    shown = episode;
    active = null;
    const list = $("cue-list");
    const rows = episode.cues.map((cue, i) => {
      const row = button("", () => edit(i), "cue");
      row.append(
        el(
          "span",
          "micro",
          timecode(cue.start) +
            " – " +
            timecode(cue.end) +
            (cue.words?.length ? " · " + cue.words.length + " words" : ""),
        ),
        el("span", "", cue.text),
      );
      return row;
    });
    if (!rows.length)
      rows.push(
        el(
          "p",
          "hint",
          "No captions yet. Use a subtitle file, transcribe locally or add a cue at the playhead.",
        ),
      );
    list.replaceChildren(...rows);
    $("speech").disabled = !episode.source.hasAudio;
    $("speech").title = episode.source.hasAudio
      ? "Transcribe with local Whisper"
      : "This recording has no audio";
    highlight(player.frame);
  }
  function apply(cues, suggest = false) {
    const ep = getEpisode();
    const operations = [{ type: "captions", cues }];
    if (suggest) {
      const picks = suggestStarts(cues, ep.source.frames);
      const starts = picks.map((v, i) =>
        i === ep.opening ? ep.starts[i] : Math.min(v, ep.end - 1),
      );
      operations.push({ type: "cut", starts });
    }
    close();
    commit(operations);
  }
  function preview(cues) {
    if (!cues.length) throw Error("No timed text was found in the recording.");
    const box = el("div", "caption-preview");
    const option = el("input");
    option.type = "checkbox";
    option.checked = !getEpisode().cues.length;
    for (const cue of cues)
      box.append(
        el("p", "", el("span", "micro", timecode(cue.start) + "  "), cue.text),
      );
    modal(
      "Review " + cues.length + (cues.length === 1 ? " cue" : " cues"),
      el(
        "p",
        "hint",
        "Check the timing and wording. Applying replaces the shared transcript and reopens affected approvals. Previous versions remain in history.",
      ),
      box,
      el("label", "inline", option, "Suggest other openings from these cues"),
      actions(
        button("Cancel", close),
        button("Apply captions", () => apply(cues, option.checked), "primary"),
      ),
    );
  }
  function edit(index) {
    const ep = getEpisode();
    const cue = ep.cues[index];
    player.pause();
    const start = cue?.start ?? player.frame;
    const next = ep.cues.find((item) => item.start > start);
    const end =
      cue?.end ?? Math.min(start + 60, next?.start ?? ep.source.frames);
    player.seek(start);
    const text = el("textarea");
    text.maxLength = 240;
    text.rows = 3;
    text.value = cue?.text || "";
    const field = (n, label) => {
      const input = el("input");
      input.type = "number";
      input.value = n;
      input.min = "0";
      input.max = ep.source.frames;
      return el("label", "stack", label, input);
    };
    const from = field(start, "In frame"),
      to = field(end, "Out frame");
    const timing = el("div", "word-timing");
    const words = structuredClone(cue?.words ?? []);
    const warn = el("p", "hint");
    warn.hidden = true;
    const tokens = el("div", "timed-words");
    if (words.length) {
      const inWord = field(0, "Word in"),
        outWord = field(0, "Word out");
      let selected = 0,
        raf;
      const audio = new Audio();
      audio.preload = "none";
      audio.src = "/api/episodes/" + ep.id + "/source.mp4";
      const listen = button(
        "Hear word",
        async () => {
          const word = words[selected];
          if (!(
            Number.isInteger(word.start) &&
            Number.isInteger(word.end) &&
            word.end > word.start
          ))
            return report(Error("Check the word timing."));
          stop();
          audio.currentTime = Math.max(0, (word.start - 3) / 30);
          try {
            await audio.play();
            const check = () => {
              if (audio.paused || audio.currentTime >= (word.end + 3) / 30) {
                stop();
                return;
              }
              raf = requestAnimationFrame(check);
            };
            check();
          } catch (error) {
            if (error.name !== "AbortError") report(error);
          }
        },
        "surface",
        "volume-2",
      );
      function stop() {
        cancelAnimationFrame(raf);
        audio.pause();
      }
      $("dialog").addEventListener(
        "close",
        () => {
          stop();
          audio.removeAttribute("src");
          audio.load();
        },
        { once: true },
      );
      const select = (i) => {
        stop();
        selected = i;
        Array.from(tokens.children).forEach((n, j) =>
          n.setAttribute("aria-pressed", String(i === j)),
        );
        const word = words[i];
        inWord.lastElementChild.value = word.start;
        outWord.lastElementChild.value = word.end;
        for (const [key, control] of [
          ["start", inWord],
          ["end", outWord],
        ])
          control.lastElementChild.oninput = (e) => {
            word[key] = e.target.valueAsNumber;
            if (Number.isSafeInteger(word[key]))
              player.seek(
                Math.min(
                  ep.source.frames - 1,
                  Math.max(0, word[key] - (key === "end" ? 1 : 0)),
                ),
              );
          };
        if (Number.isSafeInteger(word.start)) player.seek(word.start);
      };
      for (const [i, w] of words.entries())
        tokens.append(button(w.text, () => select(i), "surface"));
      const spell = () => {
        const parts = text.value.trim().split(/\s+/);
        const changed = parts.length !== words.length;
        warn.hidden = !changed;
        warn.textContent =
          "The word count changed. This cue will keep its text and lose individual word timings.";
        Array.from(tokens.children).forEach((token, i) => {
          token.textContent = changed ? words[i].text : parts[i];
        });
      };
      text.oninput = spell;
      timing.append(
        el(
          "p",
          "hint",
          "Estimated word timing. Choose a word to seek or adjust its boundaries in source frames.",
        ),
        tokens,
        el("div", "row", inWord, outWord, listen),
        warn,
      );
      select(0);
    }
    const save = () => {
      const entry = {
        start: from.lastElementChild.valueAsNumber,
        end: to.lastElementChild.valueAsNumber,
        text: text.value.trim(),
      };
      if (
        !entry.text ||
        !Number.isInteger(entry.start) ||
        !Number.isInteger(entry.end) ||
        entry.start < 0 ||
        entry.end <= entry.start ||
        entry.end > ep.source.frames
      )
        return report(Error("Enter text and a valid range inside the source."));
      const rest = ep.cues.filter((_, i) => i !== index);
      if (rest.some((c) => entry.start < c.end && entry.end > c.start))
        return report(
          Error("This cue overlaps another one. Shorten it or move its start."),
        );
      const updated = correctCue(words.length ? { words } : null, entry);
      if (
        words.length === entry.text.split(/\s+/).length &&
        (!updated.words || !validWords(updated))
      )
        return report(
          Error("Keep each word in the caption, in order, without overlaps."),
        );
      apply([...rest, updated].sort((a, b) => a.start - b.start));
    };
    modal(
      cue ? "Edit caption" : "Add caption",
      el("label", "stack", "Caption for all destinations", text),
      el("div", "row", from, to),
      timing,
      el(
        "p",
        "hint",
        "Use source frames at 30 fps. The Out frame is excluded.",
      ),
      actions(
        ...(cue
          ? [
              button(
                "Delete",
                () => apply(ep.cues.filter((_, i) => i !== index)),
                "danger",
                "trash-2",
              ),
            ]
          : []),
        button("Cancel", close),
        button("Save caption", save, "primary"),
      ),
    );
    text.focus();
  }

  $("add-cue").onclick = () => edit(-1);
  $("load-text").onclick = () => $("subtitles").click();
  $("subtitles").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    player.pause();
    try {
      if (file.size > 2_000_000)
        throw Error("Choose an SRT or WebVTT file under 2 MB.");
      const ep = getEpisode();
      const cues = parseCaptions(await file.text(), ep.source.frames);
      if (ep !== getEpisode())
        throw Error("The episode changed. Reopen the subtitle file.");
      preview(cues);
    } catch (error) {
      report(error);
    }
  };
  $("speech").onclick = () => {
    player.pause();
    if (!hasSpeech()) {
      modal(
        "Local transcription",
        el(
          "p",
          "",
          "Configure a whisper.cpp executable and model, then restart the studio.",
        ),
        el(
          "pre",
          "",
          "VC_WHISPER_BIN=/path/to/whisper-cli\nVC_WHISPER_MODEL=/path/to/model.bin",
        ),
        el(
          "p",
          "hint",
          "You can import SRT or WebVTT and edit every cue without Whisper.",
        ),
        actions(
          button(
            "Import subtitles",
            () => {
              close();
              $("subtitles").click();
            },
            "primary",
          ),
        ),
      );
      return;
    }
    const lang = el("select");
    for (const [code, name] of [
      ["auto", "Detect language"],
      ["es", "Spanish"],
      ["en", "English"],
    ])
      lang.add(new Option(name, code));
    const launch = async () => {
      const ep = getEpisode();
      const controller = new AbortController();
      const abort = () => controller.abort();
      $("dialog").addEventListener("close", abort, { once: true });
      const wait = el("progress");
      modal(
        "Transcribing",
        el("p", "", ep.source.name),
        wait,
        el(
          "p",
          "hint",
          local
            ? "The full audio track is processed on this computer."
            : "The full audio track is processed on the workspace server.",
        ),
        actions(button("Cancel", close)),
      );
      try {
        const { cues } = await api(
          "/" + ep.id + "/transcribe",
          { revision: ep.revision, language: lang.value },
          controller.signal,
        );
        if (!controller.signal.aborted && $("dialog").open) preview(cues);
      } catch (error) {
        wait.remove();
        report(error);
      } finally {
        $("dialog").removeEventListener("close", abort);
      }
    };
    modal(
      local ? "Transcribe on this computer" : "Transcribe on this server",
      el("label", "stack", "Recording language", lang),
      el(
        "p",
        "hint",
        "Whisper will draft captions from the audio. You can check them before changing the episode.",
      ),
      actions(
        button("Cancel", close),
        button("Start transcription", launch, "primary"),
      ),
    );
  };
  return { draw, highlight };
}
