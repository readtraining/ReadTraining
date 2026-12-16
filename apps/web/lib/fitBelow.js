"use client";
import { useLayoutEffect } from "react";

// A menu dropping from a bar that stays at the top of the screen (the public header's avatar menu, the admin's and the provider
// workspace's) moves with the bar, so scrolling the page never brings its bottom into view. While it is open it may be at most as
// tall as the room below its top: one that fits is unchanged, a longer one stops at the screen's bottom edge and scrolls inside
// itself with the mouse wheel, trackpad, touch or keyboard (its CSS: overflow-y auto, no scrollbar shown). Worked out again when
// the window is resized or zoomed, the page scrolls, and once its opening slide has settled. `within`: only when the menu is in
// that bar (RowMenu is also used in the page, where the page itself scrolls).
export function useFitBelow(ref, open, within = "") {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el || (within && !el.closest(within))) return;
    const fit = () => {
      el.style.maxHeight = `${Math.max(window.innerHeight - el.getBoundingClientRect().top, 120)}px`;
    };
    fit();
    el.addEventListener("animationend", fit);
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, { passive: true });
    return () => {
      el.removeEventListener("animationend", fit);
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit);
    };
  }, [open, ref, within]);
}

// Scrolls such a menu down, smoothly, to show a part that has just opened inside it (Switch account's list and what follows it),
// never so far that the part's own top goes out of view. Nothing moves when it is already in view.
export function scrollMenuTo(menu, part) {
  if (!menu || !part) return;
  const top = Math.min(part.offsetTop, menu.scrollHeight - menu.clientHeight);
  if (top <= menu.scrollTop) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  menu.scrollTo({ top, behavior: still ? "auto" : "smooth" });
}
