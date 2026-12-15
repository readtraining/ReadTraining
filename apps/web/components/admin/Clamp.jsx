"use client";

import React from "react";

// A table cell's main line kept to two lines, then "…" (a long name, course or provider), so every row stays about the same
// height. The full text shows on hover, only when it is cut, and is always in full on the record's own page; screen readers and
// search read it all, since "…" is only how it's drawn.
export default function Clamp({ text, children }) {
  const fit = (e) => {
    const el = e.currentTarget;
    el.title = el.scrollHeight > el.clientHeight + 1 ? text : "";
  };
  return <span className="rt-adm-clamp" onMouseEnter={fit}>{children ?? text}</span>;
}
