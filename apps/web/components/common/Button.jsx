import React from "react";

// The site's button that does work (DESIGN-SYSTEM.md §4): it takes the design system's own classes (`button -md -purple-1 text-white`
// and so on) and the label the caller words for each moment. While `busy` (paying, saving…) it stays in its full colour with a
// small spinner before the label, can't be pressed again and tells screen readers it is busy; `disabled` alone is "not available
// yet" (faded, "not allowed": the site-wide rule in custom.scss). Used by the Pay buttons (checkout and the pay page) so far.
export default function Button({ busy = false, disabled = false, className = "", type = "button", children, ...rest }) {
  return (
    <button type={type} className={`${className}${busy ? " rt-busy" : ""}`} disabled={busy || disabled} aria-busy={busy || undefined} {...rest}>
      {busy && <span className="rt-busy__spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
