"use client";
import { AUTH_ROUTES } from "@/lib/routes";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { confirmLeave, leaveWithoutAsking } from "@/lib/unsavedChanges";
import { account } from "@/data/account";
import { signOut, useAuthUser } from "@/lib/auth/authClient";
import { useMe } from "@/lib/useMe";
import { useSwitchAccount } from "@/lib/useSwitchAccount";
import { useWorkspace } from "@/lib/workspaceContext";
import { scrollMenuTo, useFitBelow } from "@/lib/fitBelow";
import SpaceStatus, { SpaceIcon } from "@/components/account/SpaceStatus";

// the pages a login can't come back to: the sign-in pages themselves and the email links' landing
const SIGN_IN_PAGES = [AUTH_ROUTES.login, AUTH_ROUTES.signUp, AUTH_ROUTES.forgotPassword, AUTH_ROUTES.resetPassword, "/auth"];

const initials = (p) => (p.firstName ? `${p.firstName[0]}${p.lastName?.[0] || ""}` : p.email[0]).toUpperCase();

// The header's right-hand side. Signed out: "Log in" and "Sign up", as before. Signed in: the person's initials and first name,
// opening a menu with who they are and the space they are in (the student account, or a business account on its pages: SpaceStatus,
// as in the admin's and the provider workspace's menus), their account's pages, Switch account (the identities on this login, from
// the API, each with its space's icon) and "Sign out" (closes
// on a click outside, Escape, or choosing an item). `mobile`:
// the mobile menu's row (plain links). While the session is being read nothing is shown, so the buttons never flash.
export default function HeaderAuth({ mobile = false, pathname = "" }) {
  const signedIn = useAuthUser();
  // the name as the account saved it (the profile, as the account's side menu, the provider workspace and the admin show it), once
  // loaded (Switch account loads it anyway): the sign-in record's own name can differ, as Google puts the Google account's name
  // there at every Google sign-in; until then the sign-in record's
  const { data: me } = useMe();
  const saved = me ? [me.profile.firstName, me.profile.lastName].filter(Boolean) : null;
  const person = signedIn && saved ? { ...signedIn, firstName: saved[0] || "", lastName: saved[1] || "", name: saved.join(" ") || signedIn.email } : signedIn;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false); // Switch account opens like a dropdown inside the menu, closed each time
  const boxRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const switchRef = useRef(null);
  useFitBelow(menuRef, open); // on a short screen the menu stops at the screen's bottom and scrolls inside itself (lib/fitBelow.js)
  // opening Switch account scrolls the menu down to the accounts and Sign out (when they are below the screen's edge)
  useEffect(() => {
    if (switchOpen) scrollMenuTo(menuRef.current, switchRef.current);
  }, [switchOpen]);
  // the space this page belongs to: a business account's pages, or the student account everywhere else
  const path = usePathname() || "";
  const workspace = useWorkspace();
  const inBusiness = path.startsWith("/business") && Boolean(workspace?.id);
  const switcher = useSwitchAccount(inBusiness ? { kind: "business", organisationId: workspace.id } : { kind: "student" });
  // Log in and Sign up bring the visitor back to the page they were on (a course they were about to book, say: decided 14 Dec
  // 2026), through the login page's own ?next= (checked by lib/safeNext.js); from the home page and the sign-in pages themselves
  // they go to the account as before. Read from the address once the page has changed, never during the server's render.
  const [here, setHere] = useState("");
  useEffect(() => setHere(window.location.pathname + window.location.search), [path]);
  const backTo = here && here !== "/" && !SIGN_IN_PAGES.some((p) => here === p || here.startsWith(`${p}/`) || here.startsWith(`${p}?`)) ? here : "";
  const withNext = (route) => (backTo ? `${route}?next=${encodeURIComponent(backTo)}` : route);
  const provider = switcher.entries.find((e) => e.kind === "provider");
  const admin = switcher.entries.find((e) => e.kind === "admin");

  useEffect(() => {
    if (!open) return setSwitchOpen(false);
    const onDown = (e) => !boxRef.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const leave = async () => {
    setOpen(false);
    if (!confirmLeave()) return; // unsaved edits on the page: ask first, as a link would
    await signOut();
    leaveWithoutAsking(() => {
      router.replace("/");
      router.refresh();
    });
  };

  if (person === undefined) return <div className={mobile ? "rt-hauth-mobile" : "rt-hauth"} aria-hidden="true"></div>;

  if (mobile) {
    return person ? (
      <div className="rt-hauth-mobile">
        <Link href="/account" className="text-dark-1 fw-500">My account</Link>
        {admin && <Link href={admin.href} className="text-dark-1 fw-500" onClick={(e) => { e.preventDefault(); switcher.go(admin); }}>{admin.label}</Link>}
        {provider && <Link href={provider.href} className="text-dark-1 fw-500" onClick={(e) => { e.preventDefault(); switcher.go(provider); }}>Provider workspace</Link>}
        <button type="button" className="text-dark-1 rt-hauth__out" onClick={leave}>{account.signOut}</button>
      </div>
    ) : (
      <div className="rt-hauth-mobile">
        <Link href={withNext(AUTH_ROUTES.login)} className="button -sm -outline-purple-1 text-purple-1" aria-current={pathname === "/login" ? "page" : undefined}>Log in</Link>
        <Link href={withNext(AUTH_ROUTES.signUp)} className="button -sm -purple-1 text-white" aria-current={pathname === "/signup" ? "page" : undefined}>Sign up</Link>
      </div>
    );
  }

  if (!person) {
    return (
      <div className="rt-hauth">
        <Link href={withNext(AUTH_ROUTES.login)} className="button -sm -outline-white text-white">Log in</Link>
        <Link href={withNext(AUTH_ROUTES.signUp)} className="button -sm -purple-1 text-white ml-10">Sign up</Link>
      </div>
    );
  }

  return (
    <div className="rt-hauth rt-hauth--in" ref={boxRef}>
      {/* just the initials circle, like the provider workspace; the name and email are inside the menu. The button's name starts
          with the initials it shows, so someone using speech can say what they see ("click QP") */}
      <button type="button" ref={btnRef} className="rt-hauth__btn" aria-expanded={open} aria-controls="rt-hauth-menu" aria-label={`${initials(person)}, account menu for ${person.name}`} title={person.name} onClick={() => setOpen((v) => !v)}>
        <span className="rt-hauth__avatar" aria-hidden="true">{initials(person)}</span>
      </button>
      {open && (
        <div className="rt-hauth__menu" id="rt-hauth-menu" ref={menuRef}>
          <div className="rt-hauth__who" title={person.email}>
            {(person.firstName || person.lastName) && <strong>{person.name}</strong>}
            <span>{person.email}</span>
            {inBusiness
              ? <SpaceStatus kind="business" name={workspace.name || "Business account"} role={{ owner: "Owner", member: "Member" }[workspace.role]} />
              : <SpaceStatus kind="student" name="Student account" />}
          </div>
          <ul>
            {account.nav.map((x) => (
              <li key={x.key}>
                <Link href={x.href} onClick={() => setOpen(false)}><i className={`${x.icon} text-14`} aria-hidden="true"></i>{x.label}</Link>
              </li>
            ))}
          </ul>
          {switcher.ready && (
            <div className="rt-hauth__switch" ref={switchRef}>
              <button type="button" className="rt-hauth__switchBtn" aria-expanded={switchOpen} aria-controls="rt-hauth-switch" onClick={() => setSwitchOpen((v) => !v)}>
                <i className="icon-friend text-14" aria-hidden="true"></i>
                {switcher.title}
                <i className="icon-chevron-down text-11 rt-hauth__chev" aria-hidden="true"></i>
              </button>
              <ul id="rt-hauth-switch" hidden={!switchOpen}>
                {switcher.entries.filter((e) => !e.current).map((e) => (
                  <li key={e.key}>
                    <Link href={e.href} onClick={(ev) => { ev.preventDefault(); setOpen(false); switcher.go(e); }}>
                      <SpaceIcon kind={e.kind} />{e.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" className="rt-hauth__signout" onClick={leave}>{account.signOut}</button>
        </div>
      )}
    </div>
  );
}
