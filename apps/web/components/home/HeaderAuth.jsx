"use client";
import { AUTH_ROUTES } from "@/lib/routes";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { confirmLeave, leaveWithoutAsking } from "@/lib/unsavedChanges";
import { signOut, useAuthUser } from "@/lib/auth/authClient";
import { useMe } from "@/lib/useMe";
import { useWorkspace } from "@/lib/workspaceContext";
import ProfileMenu, { ProfileList } from "@/components/account/ProfileMenu";

// The header's right-hand side. Signed out: "Log in" and "Sign up", as before. Signed in: the profile menu (ProfileMenu.jsx, the
// same as the admin's and the provider workspace's): the student account as the space you are in (a business account's, on its
// pages), Switch to, Account settings and Sign out. `mobile`: the mobile menu's part, where there is no avatar: the same rows as a
// list. While the session is being read nothing is shown, so the buttons never flash.
export default function HeaderAuth({ mobile = false, pathname = "" }) {
  const person = useAuthUser();
  const router = useRouter();
  const path = usePathname() || pathname;
  const workspace = useWorkspace();
  const { data } = useMe();
  // the space this page belongs to: a business account's pages, or the student account everywhere else
  const current = path.startsWith("/business") && workspace?.id ? { kind: "business", organisationId: workspace.id } : { kind: "student" };
  const leave = async () => {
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
      <div className="rt-hauth-mobile -in">
        <ProfileList current={current} onSignOut={leave} />
      </div>
    ) : (
      <div className="rt-hauth-mobile">
        <Link href={AUTH_ROUTES.login} className="button -sm -outline-purple-1 text-purple-1" aria-current={pathname === "/login" ? "page" : undefined}>Log in</Link>
        <Link href={AUTH_ROUTES.signUp} className="button -sm -purple-1 text-white" aria-current={pathname === "/signup" ? "page" : undefined}>Sign up</Link>
      </div>
    );
  }
  if (!person) {
    return (
      <div className="rt-hauth">
        <Link href={AUTH_ROUTES.login} className="button -sm -outline-white text-white">Log in</Link>
        <Link href={AUTH_ROUTES.signUp} className="button -sm -purple-1 text-white ml-10">Sign up</Link>
      </div>
    );
  }
  const name = data ? `${data.profile.firstName || ""} ${data.profile.lastName || ""}`.trim() : person.name;
  const photo = data ? data.profile.photoUrl : person.avatarUrl || null;
  return (
    <div className="rt-hauth rt-hauth--in">
      <ProfileMenu name={name || person.email} photo={photo} current={current} label={current.kind === "business" ? workspace?.name : undefined} onSignOut={leave} triggerClass="rt-hauth__btn" />
    </div>
  );
}
