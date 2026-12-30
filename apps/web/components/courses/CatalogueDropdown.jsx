"use client";

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import FilterScrollPill from "./FilterScrollPill";

// Single-select dropdown used for the three filters and the sort control.
// Desktop mouse: opens on hover (and on click). Touch/keyboard: tap or Enter to open; on small
// screens the panel becomes a bottom sheet. Choosing the active option clears it when `clearable`.
export default function CatalogueDropdown({
  label,
  prefix,
  options,
  value,
  onChange,
  searchable = false,
  clearable = true,
  searchPlaceholder = "Search",
  className = "",
  // as a form field (e.g. the licence "Apply for me" form): the trigger gets the field's id (for its <label>), the text shown
  // before anything is chosen, and the error state
  id,
  placeholder,
  invalid = false,
  describedBy,
  // a form field opens on click or tap only: hovering a form shouldn't drop a list over the next fields
  openOnHover = true,
  disabled = false,
  // the list floats over the page beside its field (below it, or above when there's more room there): for a field inside a box
  // that scrolls on its own (the cohort form's times). Every list in a pop-up floats too. On phones it is the bottom sheet as everywhere.
  float = false,
  // in a pop-up on a computer the list opens inside it instead, under its field, and the pop-up grows to fit it: only for a field
  // with nothing beside it (the Team invite's role). On phones it is the bottom sheet as everywhere.
  inline = false,
}) {
  const [open, setOpen] = useState(false);
  const [toLeft, setToLeft] = useState(false); // opens leftwards (from its right edge) only when there is no room on the right
  const [query, setQuery] = useState("");
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const closeTimer = useRef(null);
  const hoverOpened = useRef(false);
  const uid = useId();
  const fieldId = id;

  const selected = options.find((o) => o.value === value);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const close = () => {
    setOpen(false);
    setQuery("");
    hoverOpened.current = false;
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => rootRef.current && !rootRef.current.contains(e.target) && close();
    // Escape closes this list only (caught first, and marked as handled), not the pop-up it sits in: a second Escape does that
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  // In a pop-up (a dialog) the list floats over it, so the pop-up's edge never cuts it off and the fields beside and under it
  // stay where they are; an `inline` one opens inside it (a computer only)
  const [inDialog, setInDialog] = useState(false);
  const [inPopup, setInPopup] = useState(false);
  useLayoutEffect(() => {
    const dialog = Boolean(rootRef.current?.closest('[role="dialog"]'));
    setInDialog(dialog);
    setInPopup(inline && dialog && !window.matchMedia("(max-width: 767px)").matches);
  }, [inline]);
  const floats = !inPopup && (float || inDialog);
  useEffect(() => {
    if (open && inPopup) rootRef.current?.querySelector(".rt-cat-dd__panel")?.scrollIntoView({ block: "nearest" });
  }, [open, inPopup]);

  // a floating list: placed from its field when it opens (below, or above when the room below is short), the chosen option in
  // view; it closes when anything behind it scrolls or the window changes size, so it never drifts from its field
  const [floatAt, setFloatAt] = useState(null);
  useLayoutEffect(() => {
    if (!open || !floats) return;
    if (window.matchMedia("(max-width: 767px)").matches) return setFloatAt(null); // a phone: the bottom sheet, no placing
    const r = rootRef.current.querySelector(".rt-cat-dd__trigger").getBoundingClientRect();
    const up = window.innerHeight - r.bottom < 300 && r.top > window.innerHeight - r.bottom;
    setFloatAt({ position: "fixed", left: r.left, right: "auto", width: "max-content", minWidth: r.width, ...(up ? { top: "auto", bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6, bottom: "auto" }) });
    const list = listRef.current;
    const on = list?.querySelector(".is-active");
    if (list && on) list.scrollTop = on.offsetTop - list.clientHeight / 2 + on.offsetHeight / 2;
    const panel = rootRef.current.querySelector(".rt-cat-dd__panel");
    const onScroll = (e) => !panel.contains(e.target) && close();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open, floats]);

  // which way the list opens: to the right of the trigger when it fits inside its filter bar or card (and the screen), otherwise
  // leftwards, lined up with the trigger's right edge, so the last filter's list never sticks out past the card. Worked out on
  // load, on resize and on opening, and kept while closed, so the list never jumps sideways as it fades out.
  useEffect(() => {
    const measure = () => {
      const root = rootRef.current;
      const panel = root?.querySelector(".rt-cat-dd__panel");
      if (!root || !panel) return;
      const r = root.getBoundingClientRect();
      const box = root.parentElement?.closest(".rt-cx__bar, .rt-adm-toolbar, .rt-cx, .rt-acc__card");
      const edge = Math.min(document.documentElement.clientWidth - 8, box ? box.getBoundingClientRect().right : Infinity);
      const width = Math.max(panel.offsetWidth, r.width);
      // leftwards only when it doesn't fit to the right and does fit to the left (a field at a narrow card's left edge opens right)
      setToLeft(r.left + width > edge && r.right - width >= 8);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  const onPointerEnter = (e) => {
    if (!openOnHover || e.pointerType !== "mouse") return;
    clearTimeout(closeTimer.current);
    if (!open) {
      hoverOpened.current = true;
      setOpen(true);
    }
  };
  const onPointerLeave = (e) => {
    if (!openOnHover || e.pointerType !== "mouse") return;
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(close, 180);
  };

  const onTriggerClick = () => {
    // A click straight after hover-open should not immediately close the panel.
    if (hoverOpened.current) {
      hoverOpened.current = false;
      return;
    }
    if (open) return close();
    setOpen(true);
    if (searchable) setTimeout(() => inputRef.current?.focus(), 0);
  };

  const choose = (opt) => {
    onChange(clearable && opt.value === value ? "" : opt.value);
    close();
  };

  return (
    <div
      ref={rootRef}
      className={`rt-cat-dd${open ? " is-open" : ""}${!toLeft ? " -to-right" : ""}${className ? ` ${className}` : ""}`}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <button
        type="button"
        className={`rt-cat-dd__trigger${selected && clearable ? " is-active" : ""}`}
        id={fieldId}
        aria-haspopup="listbox"
        // a control on its own (no <label> pointing at it, as a sort): named by its label and what is chosen, "Sort by: Cheapest"
        // (QA L-7: screen readers heard only "Cheapest")
        aria-label={fieldId ? undefined : selected ? `${label}: ${selected.label}` : label}
        aria-expanded={open}
        aria-controls={`${uid}-panel`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={onTriggerClick}
      >
        {prefix && <span className="rt-cat-dd__prefix">{prefix}</span>}
        <span className="rt-cat-dd__value">{selected ? selected.label : placeholder ?? label}</span>
        <i className="icon-chevron-down text-9 rt-cat-dd__chevron"></i>
      </button>

      <div className="rt-cat-dd__backdrop" onClick={close}></div>
      {/* Always mounted so it can ease in and out; hidden panels are visibility:hidden (not focusable). */}
      {(
        <div className={`rt-cat-dd__panel${floats ? " -float" : inPopup ? " -inline" : ""}`} id={`${uid}-panel`} aria-hidden={!open} style={floats && floatAt ? floatAt : undefined}>
          <div className="rt-cat-dd__head">
            <strong>{label}</strong>
            <button type="button" onClick={close} aria-label="Close">
              <i className="icon-close text-12"></i>
            </button>
          </div>

          {searchable && (
            <div className="rt-cat-dd__search">
              <i className="icon-search text-14 text-light-1"></i>
              <input name="filter"
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
              />
            </div>
          )}

          {/* a long list scrolls with the site's pill (FilterScrollPill) instead of the browser's scrollbar */}
          <ul ref={listRef} className="rt-cat-dd__list rt-pill-scroll" role="listbox" aria-label={label}>
            {visible.map((opt) => {
              const active = opt.value === value;
              return (
                <li key={opt.value} role="presentation">
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`rt-cat-dd__option${active ? " is-active" : ""}${opt.action ? " -action" : ""}`}
                    onClick={() => choose(opt)}
                  >
                    {opt.icon && <i className={`${opt.icon} rt-cat-dd__icon`}></i>}
                    <span>{opt.label}</span>
                    {active && <i className="icon-check text-10 rt-cat-dd__check"></i>}
                  </button>
                </li>
              );
            })}
            {visible.length === 0 && <li className="rt-cat-dd__none">No matches</li>}
          </ul>
          <FilterScrollPill scrollRef={listRef} />
        </div>
      )}
    </div>
  );
}

// A form or toolbar dropdown in the site's look (as the licence form's), instead of the browser's own <select>. Same inputs as a
// select: `options` are strings or { value, label }, `onChange` gets the chosen value (always a string, as a select's). The
// <label> goes on the page with htmlFor={id}. `compact` is the 44px toolbar size; form fields are 52px.
// `prefix`: words before the chosen value on the button (a toolbar filter's name once something is chosen, "Booked by: Online").
export function FieldSelect({ id, label, value, onChange, options, placeholder = "Select", invalid = false, describedBy, disabled = false, compact = false, float = false, inline = false, className = "", prefix }) {
  const opts = options.map((o) => (typeof o === "string" ? { value: o, label: o } : { ...o, value: String(o.value) }));
  return (
    <CatalogueDropdown
      className={`rt-field-dd${compact ? " -compact" : ""}${className ? ` ${className}` : ""}`}
      id={id}
      label={label}
      placeholder={placeholder}
      options={opts}
      value={value === undefined || value === null ? "" : String(value)}
      onChange={onChange}
      clearable={false}
      invalid={invalid}
      describedBy={describedBy}
      openOnHover={false}
      disabled={disabled}
      float={float}
      inline={inline}
      prefix={prefix}
    />
  );
}
