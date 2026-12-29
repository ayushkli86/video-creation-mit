// Edits the studio refused, waiting for the person to compare and decide.
import { draw as render } from "../core.js";
import { applyEdits, evaluate, same } from "./conflicts.js";
import { changedRanges } from "./review.js";
import { loadSources } from "./sources.js";
import { $, esc } from "./ui.js";

const states = {
  clean: "Ready to apply",
  overlap: "Choose a version",
  done: "Already saved",
  blocked: "Cannot be applied",
};

// Discarding cannot be undone, so the same button asks once more.
function confirming(button, label, action) {
  let armed = false;
  button.textContent = label;
  button.onclick = () => {
    if (armed) return action();
    armed = true;
    button.textContent = "Confirm discard";
  };
  button.onblur = () => {
    armed = false;
    button.textContent = label;
  };
}

export function heldEdits({ modal, notify, changed, latest, apply }) {
  const queue = [];
  const bar = $("#held"),
    text = $("#held-text"),
    dialog = $("#dialog");

  function draw() {
    const [first] = queue;
    bar.hidden = !first;
    changed();
    if (!first) return;
    const message =
      first.reason +
      " Your edit is kept in this tab." +
      (queue.length > 1 ? " " + queue.length + " edits are waiting." : "");
    // Rewriting an alert would announce it again on every redraw.
    if (text.textContent !== message) text.textContent = message;
    confirming($("#held-drop"), "Discard", () => drop(first));
  }
  function drop(entry) {
    queue.splice(queue.indexOf(entry), 1);
    if (dialog.open) dialog.close();
    draw();
    (queue.length ? $("#held-open") : $("#project-menu")).focus();
    notify("Your held edit was discarded. The saved version is unchanged.");
  }
  $("#held-open").onclick = () => queue[0] && review(queue[0]);

  function review(entry) {
    modal("Review your edit", $("#held-template").innerHTML);
    $("#close").hidden = true;
    const root = $("#held-review"),
      list = $("#held-changes"),
      button = $("#held-apply"),
      summary = $("#held-summary"),
      message = $("#held-message"),
      scrub = $("#held-time");
    const figures = [...root.querySelectorAll("figure")];
    const jumps = [...root.querySelectorAll(".held-jumps button")];
    let now,
      merged,
      plan = [],
      spots = [],
      choices = {},
      ready = false,
      sending = false,
      painting = 0;

    async function paint(frame) {
      const version = ++painting;
      scrub.value = frame;
      $("#held-frame").textContent = "Frame " + scrub.value;
      const f = scrub.valueAsNumber;
      await Promise.all(
        [now, merged].map(async (scene, i) => {
          const canvas = figures[i].querySelector("canvas");
          try {
            const images = await loadSources(scene.layers, f);
            if (version !== painting || !canvas.isConnected) return;
            canvas.style.visibility = f < scene.frames ? "" : "hidden";
            if (f >= scene.frames) return;
            render(canvas.getContext("2d"), scene, f, images);
            canvas.dataset.frame = f;
          } catch {
            if (version === painting) canvas.style.visibility = "hidden";
          }
        }),
      );
    }
    function update() {
      const open = plan.filter(
        ({ edit, status }) => status === "overlap" && !choices[edit.key],
      ).length;
      let problem = "";
      try {
        merged = applyEdits(now, entry.base, entry.edits, choices);
      } catch (error) {
        merged = structuredClone(now);
        problem = error.message;
      }
      const useful = entry.file
        ? plan.some((item) => item.status === "clean")
        : !same(merged, now);
      ready = !problem && !open && useful;
      button.disabled = !ready || sending;
      button.textContent = "Apply my edit to r" + now.revision;
      summary.textContent =
        "You edited r" +
        entry.base.revision +
        ". The studio is at r" +
        now.revision +
        "." +
        (open
          ? " " +
            open +
            (open === 1 ? " overlap needs" : " overlaps need") +
            " your choice."
          : useful
            ? " Applying can be undone back to r" + now.revision + "."
            : " There is nothing left to apply.");
      if (problem) message.textContent = problem;

      figures[0].querySelector("figcaption").textContent =
        "Latest · r" + now.revision;
      figures[1].querySelector("figcaption").textContent = open
        ? "With your edit · overlaps show latest"
        : "With your edit";
      const ranges = changedRanges(now, merged);
      spots = ranges.length
        ? [
            ranges[0].start,
            Math.floor((ranges[0].start + ranges.at(-1).end - 1) / 2),
            ranges.at(-1).end - 1,
          ]
        : [];
      scrub.max = Math.max(now.frames, merged.frames) - 1;
      $(".held-jumps").hidden = !spots.length;
      paint(spots.length ? spots[1] : Math.min(scrub.valueAsNumber, scrub.max));
    }
    function rows() {
      list.innerHTML = plan
        .map(
          ({ edit, status, note, was, yours, latest }, i) =>
            '<li data-status="' +
            status +
            '"><div class="held-title"><strong>' +
            esc(edit.title) +
            "</strong><span>" +
            states[status] +
            "</span></div>" +
            (yours === undefined && latest === undefined
              ? ""
              : "<dl>" +
                [
                  ["Before", was],
                  ["Yours", yours],
                  ["Latest", latest],
                ]
                  .filter(([, value]) => value !== undefined)
                  .map(
                    ([name, value]) =>
                      "<div><dt>" +
                      name +
                      "</dt><dd>" +
                      esc(value) +
                      "</dd></div>",
                  )
                  .join("") +
                "</dl>") +
            (note ? "<p>" + esc(note) + "</p>" : "") +
            (status === "overlap"
              ? '<fieldset><legend class="sr-only">Version to keep for ' +
                esc(edit.title) +
                "</legend>" +
                [
                  ["latest", "Keep latest"],
                  ["mine", "Use mine"],
                ]
                  .map(
                    ([value, name]) =>
                      '<label><input type="radio" name="held-' +
                      i +
                      '" value="' +
                      value +
                      '" data-key="' +
                      esc(edit.key) +
                      '">' +
                      name +
                      "</label>",
                  )
                  .join("") +
                "</fieldset>"
              : "") +
            "</li>",
        )
        .join("");
    }
    async function load() {
      message.textContent = "";
      button.disabled = true;
      try {
        now = await latest();
      } catch {
        if (!root.isConnected) return;
        summary.textContent =
          "The studio cannot be reached. Your edit is still held.";
        $(".held-preview").hidden = true;
        list.replaceChildren();
        button.disabled = false;
        button.textContent = "Try again";
        ready = false;
        now = undefined;
        return;
      }
      if (!root.isConnected) return;
      choices = {};
      plan = entry.edits.map((edit) => ({
        edit,
        ...evaluate(edit, entry.base, now),
      }));
      $(".held-preview").hidden = !!entry.file;
      rows();
      update();
      (
        list.querySelector("input") ?? (ready ? button : $("#held-later"))
      )?.focus();
    }

    list.onchange = (e) => {
      choices[e.target.dataset.key] = e.target.value;
      message.textContent = "";
      update();
    };
    scrub.oninput = () => paint(scrub.valueAsNumber);
    jumps.forEach((jump, i) => (jump.onclick = () => paint(spots[i])));
    $("#held-later").onclick = () => dialog.close();
    confirming($("#held-discard"), "Discard my edit", () => drop(entry));
    button.onclick = async () => {
      if (!now) return load();
      if (!ready || sending) return;
      sending = true;
      button.disabled = true;
      const revision = now.revision;
      const written = await apply(entry, merged, now);
      sending = false;
      if (written) {
        queue.splice(queue.indexOf(entry), 1);
        if (root.isConnected) dialog.close();
        draw();
        notify("Your edit was applied. Undo returns to r" + revision + ".");
        $("#undo").focus();
      } else if (root.isConnected) {
        await load();
        if (!now || !root.isConnected) return;
        message.textContent =
          now.revision === revision
            ? "Nothing was written. The studio refused the save."
            : "Nothing was written. r" +
              now.revision +
              " arrived while you were reviewing, so check the comparison again.";
      }
    };
    load();
  }

  return {
    draw,
    hold(entry) {
      queue.push(entry);
      draw();
      // The redraw removes the edited control, so offer the next step there.
      requestAnimationFrame(() => {
        if (!dialog.open && document.activeElement === document.body)
          $("#held-open").focus();
      });
    },
    get count() {
      return queue.length;
    },
  };
}
