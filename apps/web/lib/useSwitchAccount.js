"use client";

import { useRouter } from "next/navigation";
import { confirmLeave, leaveWithoutAsking } from "@/lib/unsavedChanges";
import { account } from "@/data/account";
import { PROFILE_MENU, SPACES, SPACE_ORDER, adminRoleName, orgRoleLine } from "@/data/spaces";
import { api } from "@/lib/trpc/react";
import { useMe } from "@/lib/useMe";

const c = account.switchAccount;

// The spaces this login can be in (one login, several identities), from the API, for the profile menu (ProfileMenu.jsx): Admin
// (an active admin whose invite is accepted: the API's `admin` identity; /admin still asks for the admin sign-in and two-step as
// usual), each provider and business account (with this person's role there), then the student account, in that order
// (SPACE_ORDER); the current one marked. Then the ones to add: join the provider that invited them or become one, and create a
// business account, for a login that hasn't got one. `current`: { kind: "student" | "admin" } or { kind: "provider" |
// "business", organisationId }. go(entry) logs the switch, then opens it.
export function useSwitchAccount(current) {
  const { data } = useMe();
  const router = useRouter();
  const log = api.organisations.switchIdentity.useMutation();
  const ids = data?.identities ?? [];
  const isCurrent = (i) => i.kind === current?.kind && (i.kind === "student" || i.kind === "admin" || i.organisationId === current?.organisationId);
  const entryOf = (i) => {
    const space = SPACES[i.kind];
    if (i.kind === "admin") return { key: "admin", kind: "admin", label: space.name, role: adminRoleName(data?.admin), href: space.home, current: isCurrent(i) };
    if (i.kind === "student") return { key: "student", kind: "student", label: space.name, role: space.role, here: space.here, href: space.home, current: isCurrent(i) };
    return { key: i.organisationId, kind: i.kind, organisationId: i.organisationId, label: i.name, role: orgRoleLine(i.kind, i.role), href: space.home, current: isCurrent(i) };
  };
  const entries = SPACE_ORDER.flatMap((kind) => ids.filter((i) => i.kind === kind).map(entryOf));
  // no provider account: join the team that invited them (not joined yet), or become one; no business account: create one
  const adds = [];
  const invite = data?.invites?.[0];
  if (data && !ids.some((i) => i.kind === "provider")) adds.push(invite
    ? { key: "add-provider", kind: "add", label: PROFILE_MENU.joinProvider(invite.provider), href: c.joinProvider.href }
    : { key: "add-provider", kind: "add", label: PROFILE_MENU.becomeProvider, href: c.becomeProvider.href });
  if (data && !ids.some((i) => i.kind === "business")) adds.push({ key: "add-business", kind: "add", label: PROFILE_MENU.createBusiness, href: c.createBusiness.href });

  const go = async (entry) => {
    if (entry.current) return;
    if (!confirmLeave()) return; // unsaved edits on the page: ask first, as a link would
    if (entry.kind !== "add") {
      // the switch is recorded in the activity log; a failed log never stops the switch
      await log.mutateAsync({ to: entry.kind, organisationId: entry.organisationId }).catch(() => {});
    }
    // which provider or business account to open, for someone on several (proxy.js reads it)
    if (entry.organisationId) document.cookie = `rt-${entry.kind}=${entry.organisationId}; path=/; max-age=31536000; samesite=lax`;
    // another account: a full page load, so the workspace's layout (loaded once on the server, with the provider, role and menu
    // the cookie picks) and every cached list start again from the new account; moving inside the app would keep the old one
    // until a reload. Adding an account is an ordinary link.
    leaveWithoutAsking(() => (entry.kind === "add" ? router.push(entry.href) : window.location.assign(entry.href)));
  };
  return { ready: Boolean(data), entries, adds, go, email: data?.email ?? "", me: data };
}
