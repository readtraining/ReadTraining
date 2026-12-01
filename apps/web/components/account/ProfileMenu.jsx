"use client";

import React from "react";
import Link from "next/link";
import NavIcon from "@/components/admin/navIcons";
import { RowMenu } from "@/components/admin/adminParts";
import { PROFILE_MENU, SPACES } from "@/data/spaces";
import { useSwitchAccount } from "@/lib/useSwitchAccount";

// The profile menu: the avatar at the top right of the admin, the provider workspace and the public site (the student account),
// the same in all three. Who is signed in (name and email); the space you are in, as a tinted card (its tile, ADMIN / PROVIDER /
// BUSINESS / STUDENT, its name and your role there; a link to its home, marked aria-current); "Switch to" and every other space
// this login has (Admin, each provider and business account, Student: useSwitchAccount); join or become a provider and create
// a business account when it hasn't one; then Account settings and Sign out. A space's colour and icon come from one map
// (data/spaces.js), so the card and the list always match. Built on the site's dropdown (RowMenu: arrow keys, Home, End, Escape,
// focus back to the avatar). `current`: the space ({ kind, organisationId }); `name`, `photo`: the person; `onSignOut`: each
// space signs out its own way (the admin goes back to the admin sign-in). `role`/`label`: the current space's role and name
// when the page knows them better than the API (the admin's access, the workspace's name).

/** A space's tile: its colour and icon (`size` 38 on the card, 30 in the list). */
export function SpaceTile({ kind, size = 30 }) {
  const space = SPACES[kind];
  if (!space) return null;
  return (
    <span className={`rt-pm__tile ${size === 38 ? "-lg" : "-sm"}`} style={{ "--tile": `var(--rt-space-${space.tone})` }} aria-hidden="true">
      <NavIcon name={space.icon} className="rt-pm__tileicon" />
    </span>
  );
}

const initialsOf = (s = "") => s.split(/[\s@]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/** The menu's rows (RowMenu items), for the avatar's dropdown. */
export function useProfileItems({ current, role, label, onSignOut }) {
  const switcher = useSwitchAccount(current);
  const here = switcher.entries.find((e) => e.current) || (current ? { kind: current.kind, label: label || SPACES[current.kind]?.name, role, href: SPACES[current.kind]?.home } : null);
  const others = switcher.entries.filter((e) => !e.current);
  const space = here && SPACES[here.kind];
  const items = [];
  if (here && space) {
    items.push({
      key: "here",
      href: here.href,
      current: true,
      className: "rt-pm__here",
      content: (
        <span className="rt-pm__herebox" style={{ "--tint": `var(--rt-space-${space.tone}-tint)`, "--tile": `var(--rt-space-${space.tone})` }}>
          <SpaceTile kind={here.kind} size={38} />
          <span className="rt-pm__text">
            <small className="rt-pm__kind">{space.label}</small>
            <strong>{label || here.label}</strong>
            <span>{role || here.here || here.role}</span>
          </span>
          <span className="rt-sr"> (you are here)</span>
        </span>
      ),
    });
  }
  if (others.length || switcher.adds.length) items.push({ group: PROFILE_MENU.switchTo, key: "switch-to" });
  for (const e of others) {
    items.push({
      key: e.key,
      className: "rt-pm__row",
      onClick: () => switcher.go(e),
      content: (
        <>
          <SpaceTile kind={e.kind} />
          <span className="rt-pm__text"><strong>{e.label}</strong>{e.role && <span>{e.role}</span>}</span>
        </>
      ),
    });
  }
  for (const a of switcher.adds) {
    items.push({
      key: a.key,
      className: "rt-pm__row -add",
      onClick: () => switcher.go(a),
      content: (
        <>
          <span className="rt-pm__tile -sm -add" aria-hidden="true"><svg viewBox="0 0 12 12" width="12" height="12"><path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></span>
          <span className="rt-pm__text"><strong>{a.label}</strong></span>
        </>
      ),
    });
  }
  items.push({ divider: true, key: "divider" });
  items.push({ key: "settings", href: PROFILE_MENU.settings.href, className: "rt-pm__plain", content: <><NavIcon name="gear" className="rt-pm__icon" />{PROFILE_MENU.settings.label}</> });
  items.push({ key: "signout", onClick: onSignOut, className: "rt-pm__plain -signout", content: <><NavIcon name="signout" className="rt-pm__icon" />{PROFILE_MENU.signOut}</> });
  return { items, email: switcher.email, me: switcher.me, ready: switcher.ready };
}

/**
 * The avatar and its menu. `name` (the person's), `photo` (their saved picture, optional), `current`, `role`, `label`,
 * `onSignOut`; `triggerClass`: the avatar button's class in this space's top bar.
 */
export default function ProfileMenu({ name, photo = null, current, role, label, onSignOut, triggerClass = "rt-pm__avatarbtn" }) {
  const { items, email } = useProfileItems({ current, role, label, onSignOut });
  const who = name || email;
  const initials = initialsOf(who);
  return (
    <RowMenu
      label={`${initials}, profile menu for ${who}`}
      triggerClass={triggerClass}
      trigger={photo ? <img className="rt-acc__avatar rt-acc__photoimg" src={photo} alt="" width="36" height="36" /> : <span className="rt-acc__avatar" aria-hidden="true">{initials}</span>}
      head={<><strong title={who}>{who}</strong>{email && email !== who && <span title={email}>{email}</span>}</>}
      items={items}
      listClass="rt-pm"
    />
  );
}

/** The same rows as a plain list (the public site's mobile menu, where there is no avatar): every row a real link or button. */
export function ProfileList({ current, onSignOut, onPick }) {
  const { items } = useProfileItems({ current, onSignOut });
  return (
    <ul className="rt-pm rt-pm--inline">
      {items.map((item) =>
        item.divider ? <li key={item.key} role="separator" className="rt-rowmenu__divider"></li> : (
          <li key={item.key} className={item.group ? "rt-rowmenu__group" : undefined}>
            {item.group ? item.group : item.href
              ? <Link href={item.href} className={item.className} aria-current={item.current ? "true" : undefined} onClick={() => onPick?.()}>{item.content}</Link>
              : <button type="button" className={item.className} onClick={() => { onPick?.(); item.onClick?.(); }}>{item.content}</button>}
          </li>
        ),
      )}
    </ul>
  );
}
