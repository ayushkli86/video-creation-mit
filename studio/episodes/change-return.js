import { $, button } from "./ui.js";

// The stacked layout puts saved changes below the picture. Bring the picture
// into view for a jump, then return to the control that asked for it.
export function changeReturn({ compact, find, openReview }) {
  let origin = null;
  const back = button(
    "Back to changes",
    () => restore(),
    "change-return surface",
    "arrow-down",
  );
  back.id = "change-return";
  back.hidden = true;
  document.body.append(back);
  function hide() {
    origin = null;
    back.hidden = true;
  }
  function restore() {
    const key = origin;
    hide();
    openReview();
    const node = find(key) ?? $("changes-section");
    const details = node.closest("details");
    if (details) details.open = true;
    node.scrollIntoView({ block: "center" });
    node.focus({ preventScroll: true });
  }
  back.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    restore();
  };
  compact.addEventListener("change", hide);
  return {
    hide,
    show(key) {
      if (!compact.matches) return;
      origin = key;
      back.hidden = false;
      $("monitor").scrollIntoView({ block: "start" });
      back.focus({ preventScroll: true });
    },
  };
}
