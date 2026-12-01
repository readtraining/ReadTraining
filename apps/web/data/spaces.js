// The spaces one login can be in, as the profile menu shows them (components/account/ProfileMenu.jsx): its "where you are" card
// and its Switch to list read this one map, so a space's colour, icon and words are always the same in both. `tone`: the colour
// tokens (custom.scss DESIGN TOKENS, --rt-space-<tone> and --rt-space-<tone>-tint); `icon`: a NavIcon (components/admin/navIcons);
// `home`: where switching to it goes; `name`: its name when it isn't an organisation's; `role`: its role line when it has no role
// of its own (`here`: the line on the "where you are" card instead); `label`: the small capital label on that card.
export const SPACES = {
  admin: { label: "Admin", name: "Admin panel", icon: "dashboard", tone: "admin", home: "/admin" },
  provider: { label: "Provider", icon: "providers", tone: "provider", home: "/provider", kindName: "Provider" },
  business: { label: "Business", icon: "businesses", tone: "business", home: "/business", kindName: "Business account" },
  student: { label: "Student", name: "Student account", icon: "student", tone: "student", home: "/account", role: "Learner", here: "Your courses and bookings" },
};

// the order of the Switch to list
export const SPACE_ORDER = ["admin", "provider", "business", "student"];

// a person's role on a provider or business account (the Team page's names; data/providerWorkspace.js `roles` reads them here)
export const ROLE_NAMES = {
  owner: "Owner",
  admin: "Admin",
  tutor: "Tutor",
  course_editor: "Course editor",
  support: "Customer support",
  sales: "Sales executive",
  accounts: "Accounts analyst",
  marketing: "Marketing executive",
  assistant: "Account assistant",
  member: "Member",
};

// an admin's access (data/admin.js `presets` and `team.superAdmin` read them here)
export const ADMIN_ROLE_NAMES = { super: "Super admin", full: "Full access", support: "Support", finance: "Finance", custom: "Custom access" };

/** An admin's access in words: Super admin, a preset, or a custom admin's roles joined ("Support + Finance"). */
export function adminRoleName(admin) {
  if (!admin) return "";
  if (admin.isSuper) return ADMIN_ROLE_NAMES.super;
  if (admin.preset === "custom" && admin.roles?.length) return admin.roles.map((r) => ADMIN_ROLE_NAMES[r] ?? r).join(" + ");
  return ADMIN_ROLE_NAMES[admin.preset] ?? "";
}

/** A provider or business role line: "Provider · Owner". */
export const orgRoleLine = (kind, role) => [SPACES[kind]?.kindName, ROLE_NAMES[role] ?? (role ? "Team member" : "")].filter(Boolean).join(" · ");

// the menu's own words
export const PROFILE_MENU = {
  switchTo: "Switch to",
  createBusiness: "Create a business account",
  becomeProvider: "Become a provider",
  joinProvider: (name) => `Join ${name}`,
  settings: { label: "Account settings", href: "/account/settings" },
  signOut: "Sign out",
};
