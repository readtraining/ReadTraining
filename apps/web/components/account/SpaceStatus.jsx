import React from "react";
import NavIcon from "@/components/admin/navIcons";

// Which space a login is in (the admin panel, a provider workspace, a business account or the student account), shown the same
// way in every avatar menu: the status at the top of the menu (SpaceStatus) and the icon on each Switch account row (SpaceIcon).
// Each space has its own colour (the --rt-space-* tokens in custom.scss) and icon (components/admin/navIcons), from this one map,
// so the status and the rows always match. `label` is read out only (the icon and colour show it): "Admin panel, Super admin,
// current account".
export const SPACES = {
  admin: { label: "Admin", icon: "dashboard" },
  provider: { label: "Provider", icon: "providers" },
  business: { label: "Business account", icon: "businesses" },
  student: { label: "Student", icon: "student" },
};

/** A space's icon on its colour; `kind` "add" is a dashed plus (an account to add). `size`: "sm" (a menu row) or "md". */
export function SpaceIcon({ kind, size = "sm" }) {
  if (kind === "add") {
    return (
      <span className={`rt-space-icon -add -${size}`} aria-hidden="true">
        <svg viewBox="0 0 12 12" width="10" height="10"><path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      </span>
    );
  }
  const space = SPACES[kind];
  if (!space) return null;
  return (
    <span className={`rt-space-icon -${kind} -${size}`} aria-hidden="true">
      <NavIcon name={space.icon} className="rt-space-icon__svg" />
    </span>
  );
}

/**
 * The space you are in, at the top of the avatar menu, said once: its icon, its name and, when it has one, your role there under
 * it ("Admin panel" / "Super admin", "as" / "Owner"); the student account has no role line. One compact row on the space's tint
 * marks it as the current one.
 */
export default function SpaceStatus({ kind, name, role }) {
  if (!SPACES[kind]) return null;
  return (
    <span className={`rt-space-status -${kind}`}>
      <SpaceIcon kind={kind} size="md" />
      <span className="rt-space-status__text">
        <strong className="rt-space-status__name" title={name}>{name}</strong>
        {role && <span className="rt-space-status__role" title={role}>{role}</span>}
      </span>
      <span className="rt-sr">, current account</span>
    </span>
  );
}
