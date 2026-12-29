import { api } from "./ui.js";

// A gesture becomes one atomic revision. Queue consecutive gestures from this tab
// and stop the entire batch if another writer has advanced the shared revision.
export function createSession({ onChange, onSaving, onFailure, beforeEdit }) {
  let episode,
    past = [],
    future = [],
    work = Promise.resolve(),
    pending = [],
    updating = false;
  function replace(next, reason) {
    const previous = episode;
    episode = next;
    if (reason === "open" || reason === "external") {
      past = Array.from({ length: episode.revision }, (_, i) => i);
      future = [];
    } else if (reason === "undo") {
      past.pop();
      future.push(previous.revision);
    } else if (reason === "redo") {
      future.pop();
      past.push(previous.revision);
    } else {
      past.push(previous.revision);
      future = [];
    }
    onChange(episode, previous, reason);
  }
  function queue(item) {
    pending.push(item);
    onSaving(true);
    work = work.then(async () => {
      if (pending[0] !== item) return;
      const { id, revision } = episode;
      let next;
      try {
        if (
          item.type === "edit" &&
          !(await beforeEdit(episode, item.operations))
        ) {
          pending.shift();
          onSaving(Boolean(pending.length));
          return;
        }
        const from =
          item.type === "undo"
            ? past.at(-1)
            : item.type === "redo"
              ? future.at(-1)
              : item.from;
        if (item.type === "edit")
          next = await api("/" + id + "/edit", {
            revision,
            operations: item.operations,
          });
        else if (item.type === "accept")
          next = await api(
            "/" + id + "/proposals/" + item.proposalId + "/accept",
            { revision },
          );
        else if (from != null)
          next = await api("/" + id + "/restore", { revision, from });
      } catch (error) {
        let latest;
        if (error.status === 409) {
          try {
            latest = await api("/" + id);
          } catch {
            /* Keep the unsaved work available. */
          }
        }
        const entries = pending.splice(0);
        if (latest) replace(latest, "external");
        onSaving(false);
        onFailure(error, entries, latest);
        return;
      }
      pending.shift();
      if (next) replace(next, item.type);
      if (!pending.length) onSaving(false);
      return next;
    });
    return work;
  }
  async function check(available) {
    if (!episode || updating || pending.length || !available()) return;
    updating = true;
    const previous = episode;
    try {
      const latest = await api("/" + episode.id + "?since=" + episode.revision);
      if (latest && previous === episode && !pending.length && available())
        replace(latest, "external");
    } finally {
      updating = false;
    }
  }
  return {
    open: (ep) => replace(ep, "open"),
    check,
    commit: (operations) => queue({ type: "edit", operations }),
    accept: (proposalId) => queue({ type: "accept", proposalId }),
    restore: (from) => queue({ type: "restore", from }),
    undo: () => queue({ type: "undo" }),
    redo: () => queue({ type: "redo" }),
    ready: () => work,
    get episode() {
      return episode;
    },
    get saving() {
      return Boolean(pending.length);
    },
    // Accept, restore, undo and redo load a version that is not on screen yet.
    get replacing() {
      return pending.some((item) => item.type !== "edit");
    },
    get canUndo() {
      return Boolean(past.length);
    },
    get canRedo() {
      return Boolean(future.length);
    },
  };
}
