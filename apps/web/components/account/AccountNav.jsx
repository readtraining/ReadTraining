"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmLeave, leaveWithoutAsking } from "@/lib/unsavedChanges";
import { account as copy } from "@/data/account";
import { businessAccount } from "@/data/businessAccount";
import { signOut } from "@/lib/auth/authClient";
import { useHeaderOffset } from "@/lib/useHeaderOffset";

const SignOutIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />
  </svg>
);

// The account menu. From 992px: a card beside the content that stays on screen as the page scrolls: the area's pages and Sign out.
// Who is signed in, the space they are in and Switch account are the header's avatar menu (HeaderAuth.jsx), so they aren't repeated
// here. Below that: the same pages as the filter chips in one row that scrolls sideways (Baymard: a few clear pages, understood on
// every visit).
export default function AccountNav({ area = "account", current }) {
  const router = useRouter();
  useHeaderOffset();
  const menu = area === "business" ? businessAccount : copy;
  const leave = async () => {
    if (!confirmLeave()) return; // unsaved edits on the page: ask first, as a link would
    await signOut();
    leaveWithoutAsking(() => {
      router.replace("/");
      router.refresh();
    });
  };

  return (
    <nav className="rt-acc__nav" aria-label={menu.title}>
      <div className="rt-acc__navcard">
        <ul className="rt-acc__links">
          {menu.nav.map((x) => (
            <li key={x.key}>
              <Link href={x.href} className={x.key === current ? "is-active" : undefined} aria-current={x.key === current ? "page" : undefined}>
                <i className={`${x.icon} text-16`} aria-hidden="true"></i>
                <span>{x.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <button type="button" className="rt-acc__signout" onClick={leave}><SignOutIcon />{copy.signOut}</button>
      </div>
      <ul className="rt-acc__chips">
        {menu.nav.map((x) => (
          <li key={x.key}>
            <Link href={x.href} className={`rt-tr__filter${x.key === current ? " is-on" : ""}`} aria-current={x.key === current ? "page" : undefined}>{x.label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
