// A vertical cut from the person's own photos and clips. Words and timing are
// set before anything is uploaded, and no catalogue footage is ever added.
import {
  $,
  el,
  icon,
  button,
  modal,
  close,
  actions,
  api,
  notify,
  seconds,
} from "./ui.js";

export const montageTypes =
  ".jpg,.jpeg,.png,.mp4,.mov,image/jpeg,image/png,video/mp4,video/quicktime";
const photoName = /\.(jpe?g|png)$/i;
const clipName = /\.(mp4|mov)$/i;
export const isPhoto = (file) => photoName.test(file.name);

export const montageSession = () => ({
  items: [],
  name: "",
  rights: false,
  running: false,
  status: "",
  error: "",
});

// Upload names are labels. Keep them portable without changing the file type.
export function portableName(name) {
  const dot = name.lastIndexOf(".");
  const base =
    name
      .slice(0, dot)
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "-")
      .replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, "file-$1")
      .slice(0, 120)
      .toWellFormed()
      .trim() || "file";
  return base + name.slice(dot).toLowerCase();
}

// The length stored in an MP4 or MOV header. The page cannot play a local
// file under its security policy, and the whole recording need not be read.
export async function clipSeconds(file) {
  const view = async (at, size) =>
    new DataView(await file.slice(at, at + size).arrayBuffer());
  async function find(start, end, type) {
    for (let at = start, n = 0; at + 8 <= end && n < 512; n++) {
      const head = await view(at, 16);
      let size = head.getUint32(0),
        body = 8;
      if (size === 1) {
        size = Number(head.getBigUint64(8));
        body = 16;
      } else if (!size) size = end - at;
      if (size < body) return;
      const name = String.fromCharCode(
        ...[4, 5, 6, 7].map((i) => head.getUint8(i)),
      );
      if (name === type) return [at + body, Math.min(end, at + size)];
      at += size;
    }
  }
  try {
    const movie = await find(0, file.size, "moov");
    const header = movie && (await find(...movie, "mvhd"));
    if (!header) return 0;
    const data = await view(header[0], 32);
    const long = data.getUint8(0) === 1;
    const scale = data.getUint32(long ? 20 : 12);
    const length = long ? Number(data.getBigUint64(24)) : data.getUint32(16);
    return scale ? length / scale : 0;
  } catch {
    return 0;
  }
}

async function readItem(file) {
  if (!isPhoto(file) && !clipName.test(file.name))
    throw Error(file.name + " is not a JPEG, PNG, MP4 or MOV file.");
  const photo = isPhoto(file);
  if (!file.size || file.size > (photo ? 40 * 1024 ** 2 : 1024 ** 3))
    throw Error(
      file.name +
        " must be a non-empty file up to " +
        (photo ? "40 MiB." : "1 GiB."),
    );
  const item = {
    file,
    photo,
    text: "",
    start: 0,
    seconds: 3,
    length: 0,
    framing: "fit",
    sound: !photo,
  };
  if (photo) {
    const thumb = el("canvas");
    try {
      const image = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      thumb.width = 112;
      thumb.height = 140;
      const scale = Math.min(
        thumb.width / image.width,
        thumb.height / image.height,
      );
      const w = image.width * scale,
        h = image.height * scale;
      thumb
        .getContext("2d")
        .drawImage(image, (112 - w) / 2, (140 - h) / 2, w, h);
      image.close();
    } catch {
      throw Error(file.name + " could not be opened as a photo.");
    }
    item.thumb = thumb;
  } else {
    item.length = await clipSeconds(file);
    if (item.length)
      item.seconds = Math.max(
        0.5,
        Math.floor(Math.min(8, item.length) * 10) / 10,
      );
  }
  return item;
}

const frames = (value) => Math.round(value * 30);
function problem(item) {
  if (!item.text.trim()) return "Write its on-screen text.";
  if (!(item.seconds >= 0.5 && item.seconds <= 600))
    return "Use a duration from 0.5 to 600 seconds.";
  if (!(item.start >= 0 && item.start < 600))
    return "Use a start time within the clip.";
  if (
    item.length &&
    frames(item.start + item.seconds) > frames(item.length) + 3
  )
    return (
      "This clip lasts " +
      seconds(frames(item.length)) +
      ". Shorten it or start earlier."
    );
}

// A retry reuses what already arrived, at its latest revision.
async function source(item, length) {
  if (item.source && (!item.photo || item.source.frames >= length)) {
    try {
      const { revision } = await api("/" + item.source.id);
      return { ...item.source, revision };
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  const name = encodeURIComponent(portableName(item.file.name));
  // Ten seconds of a still leaves room to lengthen the draft later.
  const ep = await api(
    item.photo
      ? "/photo?name=" + name + "&frames=" + Math.max(300, length)
      : "/import?name=" + name,
    item.file,
  );
  item.source = {
    id: ep.id,
    revision: ep.revision,
    frames: ep.source.frames,
  };
  return item.source;
}

async function assemble(session) {
  const scenes = [];
  for (const [i, item] of session.items.entries()) {
    session.status =
      "Preparing " +
      (i + 1) +
      " of " +
      session.items.length +
      " · " +
      item.file.name;
    session.paint?.();
    let duration = frames(item.seconds);
    const offset = item.photo ? 0 : frames(item.start);
    const ref = await source(item, duration);
    const over = offset + duration - ref.frames;
    if (over > 0) {
      // The header and the decoded track may differ by a frame or two.
      if (over > 3 || duration - over < 15) {
        item.length = ref.frames / 30;
        throw Error(
          "Item " +
            (i + 1) +
            " lasts " +
            seconds(ref.frames) +
            ". Shorten it or start earlier.",
        );
      }
      duration -= over;
    }
    scenes.push({
      text: item.text.trim(),
      duration,
      offset,
      visual: { id: ref.id, revision: ref.revision },
      framing: item.framing,
      sound: item.sound,
    });
  }
  session.status = "Assembling your vertical video…";
  session.paint?.();
  return api("/storyboard", {
    name: session.name.trim(),
    scenes,
    canvas: "portrait",
    presentation: "captions",
    rightsConfirmed: session.rights,
  });
}

export function openPhotoMontage(
  session,
  { files, channel, mode, go, refresh },
) {
  const picker = el("input");
  Object.assign(picker, {
    type: "file",
    multiple: true,
    accept: montageTypes,
    hidden: true,
    id: "montage-files",
  });
  const add = button(
    "Add photos or clips",
    () => {
      picker.value = "";
      picker.click();
    },
    "surface",
    "image-plus",
  );
  const name = el("input");
  name.maxLength = 80;
  name.placeholder = "Name this video";
  name.value = session.name;
  const list = el("ol", "montage-list");
  const rights = el("input");
  rights.type = "checkbox";
  const status = el("p", "montage-status");
  status.setAttribute("role", "status");
  const meter = el("progress");
  const create = button("Create video", produce, "primary", "clapperboard");
  const fields = el(
    "fieldset",
    "montage-fields",
    el("label", "field", "Video name", name),
    list,
    add,
    picker,
    el(
      "label",
      "toggle",
      rights,
      "I can use these photos, recordings and their audio in this project.",
    ),
  );
  const node = el(
    "div",
    "montage",
    el(
      "p",
      "fine",
      "A 1080 × 1920 video that plays your files in this order. Only your material is used. " +
        (mode === "local"
          ? "It stays on this computer."
          : "Files are uploaded to your private workspace."),
    ),
    fields,
    el(
      "div",
      "montage-footer",
      status,
      meter,
      actions(button("Back", close, "surface"), create),
    ),
  );

  function check() {
    const total = session.items.reduce((sum, item) => sum + item.seconds, 0);
    const rows = session.items.map(problem);
    const first = rows.findIndex(Boolean);
    let reason = "";
    if (!session.items.length) reason = "Add photos or clips to start.";
    else if (session.items.length > 20) reason = "Keep twenty files or fewer.";
    else if (first >= 0) reason = "Item " + (first + 1) + ": " + rows[first];
    else if (total > 600) reason = "Keep the video within 10 minutes.";
    else if (!session.name.trim()) reason = "Name this video.";
    else if (!session.rights) reason = "Confirm that you can use these files.";
    create.disabled = session.running || Boolean(reason);
    create.textContent = session.running ? "Creating…" : "Create video";
    fields.disabled = session.running;
    meter.hidden = !session.running;
    status.classList.toggle("error", !session.running && !!session.error);
    status.textContent = session.running
      ? session.status
      : session.error ||
        reason ||
        session.items.length +
          " in order · " +
          seconds(frames(total)) +
          " vertical";
  }
  function changed() {
    session.error = "";
    check();
  }
  function move(from, to) {
    const [item] = session.items.splice(from, 1);
    session.items.splice(to, 0, item);
    session.error = "";
    draw();
    list.children[to].querySelector("textarea").focus();
  }
  function number(value, min, label, apply) {
    const input = el("input");
    Object.assign(input, { type: "number", min, max: 600, step: 0.1, value });
    input.inputMode = "decimal";
    input.oninput = () => {
      apply(input.valueAsNumber);
      changed();
    };
    return el("label", "field", label, input);
  }
  function row(item, i) {
    const n = i + 1;
    const text = el("textarea");
    text.rows = 2;
    text.maxLength = 240;
    text.value = item.text;
    text.placeholder = "Text shown on this " + (item.photo ? "photo" : "clip");
    text.oninput = () => {
      item.text = text.value;
      changed();
    };
    const framing = el("select");
    framing.add(new Option("Show it all", "fit"));
    framing.add(new Option("Fill and crop", "fill"));
    framing.value = item.framing;
    framing.onchange = () => {
      item.framing = framing.value;
      changed();
    };
    const control = (label, glyph, action, disabled) => {
      const b = button("", action, "icon", glyph);
      b.setAttribute("aria-label", label + " item " + n);
      b.title = label;
      b.disabled = disabled;
      return b;
    };
    const sound = el("input");
    sound.type = "checkbox";
    sound.checked = item.sound;
    sound.onchange = () => {
      item.sound = sound.checked;
      changed();
    };
    return el(
      "li",
      "montage-item",
      el(
        "div",
        "montage-head",
        el("span", "montage-number", String(n)),
        item.thumb ?? icon(el("i", "montage-clip"), "film"),
        el(
          "span",
          "montage-file",
          el("b", "", item.file.name),
          el(
            "small",
            "",
            item.photo
              ? "Photo"
              : "Clip" +
                  (item.length ? " · " + seconds(frames(item.length)) : ""),
          ),
        ),
        control("Move up", "arrow-up", () => move(i, i - 1), !i),
        control(
          "Move down",
          "arrow-down",
          () => move(i, i + 1),
          n === session.items.length,
        ),
        control("Remove", "x", () => {
          session.items.splice(i, 1);
          session.error = "";
          draw();
          add.focus();
        }),
      ),
      el("label", "field", "On-screen text", text),
      el(
        "div",
        "montage-settings",
        number(item.seconds, 0.5, "Seconds", (v) => (item.seconds = v)),
        ...(item.photo
          ? []
          : [number(item.start, 0, "Start at", (v) => (item.start = v))]),
        el("label", "field", "Framing", framing),
      ),
      ...(item.photo
        ? []
        : [el("label", "toggle", sound, "Include this clip’s sound")]),
    );
  }
  function draw() {
    list.replaceChildren(...session.items.map(row));
    list.hidden = !session.items.length;
    add.textContent = session.items.length ? "Add more" : "Add photos or clips";
    name.value = session.name;
    rights.checked = session.rights;
    check();
  }
  async function append(chosen) {
    if (session.running || !chosen.length) return;
    let error = "";
    for (const file of chosen) {
      if (session.items.length >= 20) {
        error = "Only the first twenty files were added.";
        break;
      }
      try {
        session.items.push(await readItem(file));
        session.rights = false;
      } catch (failed) {
        error = failed.message;
      }
    }
    session.error = error;
    session.draw?.();
  }
  async function produce() {
    check();
    if (create.disabled) return;
    session.running = true;
    session.error = "";
    check();
    try {
      const ep = await assemble(session);
      const watching = session.node?.isConnected && $("dialog").open;
      Object.assign(session, montageSession(), { running: true });
      if (watching) go(ep, { channel });
      else notify(ep.name + " is ready in Projects.");
      await refresh();
    } catch (failed) {
      session.error = failed.message;
      if (!session.node?.isConnected || !$("dialog").open)
        notify(failed.message, true);
    } finally {
      session.running = false;
      session.draw?.();
    }
  }
  picker.onchange = () => append([...picker.files]);
  name.oninput = () => {
    session.name = name.value;
    changed();
  };
  rights.onchange = () => {
    session.rights = rights.checked;
    changed();
  };
  Object.assign(session, { node, draw, paint: check, add: append });
  modal("Video from your photos and clips", node);
  draw();
  return append(files ?? []);
}
