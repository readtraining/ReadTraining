"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { confirmLeave, leaveWithoutAsking } from "@/lib/unsavedChanges";
import FilterScrollPill from "@/components/courses/FilterScrollPill";
import { AdminPage, Empty } from "@/components/admin/adminParts";
import NavIcon from "@/components/admin/navIcons";
import { DrawerHead, FoldChevron, MenuButton, SideMenuButton, SideResizer, sideWidthStyle, useFoldedGroups, useRailOpen, useRailTip, useSideMenu, useSideShortcut, useKeptScroll, useWorkDrawer } from "@/components/admin/workNav";
import { pw } from "@/data/providerWorkspace";
import { signOut } from "@/lib/auth/authClient";
import { actAs } from "@/lib/providerWorkspace";
import { useMe } from "@/lib/useMe";
import ProfileMenu from "@/components/account/ProfileMenu";
import { orgRoleLine } from "@/data/spaces";
import { useWorkspace } from "@/lib/workspaceContext";
import { useProviderAccess } from "@/lib/providerAccess";
import { SHOW_DEMO } from "@/lib/demo";
import { api } from "@/lib/trpc/react";
import ProviderAccountStatus from "./ProviderAccountStatus";
import { NewCourseProvider, NewCourseSheet } from "./NewCourse";
import { backTo } from "@/lib/backLink";

// The provider workspace's layout, with navigation in our design (DESIGN-SYSTEM.md, "Provider workspace follows the same
// shell pattern"). The dark band, the same on every page: the logo and "Provider" tag, the bell with unread notifications and the
// profile menu (ProfileMenu.jsx, the same in the admin and the student account: this provider as the space you are in, Switch to,
// Account settings, Sign out). The sidebar: Dashboard, then Courses and Cohorts as groups that fold their pages, Learners, Orders,
// Performance, Refund requests, Team, Settings, Public profile and Help; the same
// sidebar parts as the admin (components/admin/workNav.jsx): its icons, folding groups and, below 992px, the menu drawer. From
// 992px the button at its top (or Ctrl+B) folds it to a rail of icons, one per item (a group's goes to its first page, each with
// its name as a tooltip), and its right edge resizes it (dragged in far enough, it folds). Then the page head (title and
// actions) and the page.
// `current` marks the section; the page inside it is matched on the address; `need`, a page's own permission when it isn't its
// section's (Price plans, in Courses, needs the prices one). `demo` marks a page whose records are still made up
// (orders, learners and the rest, lib/providerWorkspace.js): a "Demo data" tag beside the title, as the admin's. It is true (the
// general note), "partly", or the page's own note (data/providerWorkspace.js pw.demo), which the tag then explains.
// the pages outside the menu and what opens them (the menu's pages carry their own `can`)
const PAGE_NEEDS = { requests: "provider.refunds.decide", profile: "provider.settings.view" };

export default function ProviderShell({ current, need = null, title, actions = null, back = null, demo = false, children }) {
  const rootRef = useRef(null);
  const sideRef = useRef(null);
  const router = useRouter();
  const path = usePathname();
  const [search, setSearch] = useState("");
  const [folded, fold] = useFoldedGroups("rt-pws-nav-folded");
  const drawer = useWorkDrawer(sideRef); // the sidebar as a drawer, below 992px
  useKeptScroll(sideRef, "rt-pws-side-scroll", folded); // opening a page keeps the sidebar where it was
  const { closed: rail, width: sideWidth } = useSideMenu(); // from 992px: folded to its icon rail, or open at this width
  useSideShortcut();
  const [tipProps, railTip] = useRailTip(rail);
  const openRail = useRailOpen(); // a click on the folded rail's empty space opens the menu
  const access = useProviderAccess();
  // each role sees only its pages (`can` on each menu item and page, data/providerWorkspace.js), and a page opened by its address
  // without the permission says so instead of showing it
  const nav = pw.nav.filter((x) => access.sees(x.can)).map((x) => (x.items ? { ...x, items: x.items.filter((it) => access.sees(it.can)) } : x));
  // the page's menu icon, which its "nothing here" panels show (Empty), as in the admin
  const pageItem = pw.nav.find((x) => x.key === current);
  const pageIcon = pageItem ? pageItem.navIcon || pageItem.key : null;
  const barred = !access.sees(need ?? PAGE_NEEDS[current] ?? pw.nav.find((x) => x.key === current)?.can);
  const demoText = !SHOW_DEMO || !demo ? null : demo === true ? pw.demo.all : demo === "partly" ? pw.demo.partly : { label: pw.demo.all.label, note: demo };
  const demoTag = demoText && <span className="rt-demo-tag" title={demoText.note}>{demoText.label}<span className="rt-sr">: {demoText.note}</span></span>;
  useEffect(() => setSearch(window.location.search), [path]);
  // New course: a pop-up over this page (NewCourse.jsx), from any New course button, or from a link with ?newcourse=1 (the set-up
  // checklist, the old /provider/courses/new address), which is taken off the address at once (replaceState, which Next's router
  // follows): left there until a slower router.replace, typing would make the unsaved-changes guard keep ?newcourse=1 in the
  // history, and closing the pop-up would step back to it and open New course again
  const [newCourse, setNewCourse] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(search);
    if (q.get("newcourse") !== "1") return;
    setNewCourse(true);
    q.delete("newcourse");
    window.history.replaceState(null, "", `${path}${q.size ? `?${q}` : ""}`);
  }, [search, path]);
  // pop-ups (Sheet) render on <body>, outside the workspace: this class gives them the workspace's form and button look
  useEffect(() => {
    document.body.classList.add("rt-pws-open");
    return () => document.body.classList.remove("rt-pws-open");
  }, []);
  // a group's page is current when its path matches and, for ?tab= / ?mode= pages, its query does too
  // the back link goes to the page this one was opened from (lib/backLink.js), otherwise to its own list (`back`)
  const backLink = backTo(search, path, back);
  const isHere = (href, siblings) => {
    const [p, q = ""] = href.split("?");
    if (p !== path) return false;
    if (q) return search.includes(q);
    return !siblings.some((x) => x.href.includes("?") && x.href.startsWith(`${p}?`) && search.includes(x.href.split("?")[1]));
  };
  // a menu link; one to this same page with another ?tab= or ?mode= loads the page again, so it opens on that view
  const pageLink = (href, props, inner) =>
    href.split("?")[0] === path && href !== `${path}${search}` ? <a href={href} {...props}>{inner}</a> : <Link href={href} {...props}>{inner}</Link>;
  // the bell's unread number and the menu's badges count DEMO records (lib/providerWorkspace.js), so they stay hidden until those
  // records are real: a made-up "3 unread" must not look like real news
  const counts = {};
  // the real provider (from the server check in the layout) and the signed-in person; the pages' records are still DEMO data
  const workspace = useWorkspace();
  // the status can change while the page is open (approved, changes asked for, not approved, suspended), and so can the person's
  // role (the owner or an admin changed it in Team): check quietly every minute and when the tab is used again, and reload the
  // page from the server when either changed or the workspace closed, so the menu, pages and buttons follow the new role
  const live = api.organisations.openWorkspace.useQuery(
    { type: "provider", organisationId: workspace?.id, path: path || "/provider" },
    { enabled: Boolean(workspace?.id), refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false },
  );
  const closed = live.error?.data?.code === "FORBIDDEN";
  const changed = live.data && (live.data.status !== workspace?.status || live.data.role !== workspace?.role);
  useEffect(() => {
    if (closed || changed) router.refresh();
  }, [closed, changed, router]);
  const org = workspace?.name || "";
  const { person, data: meData } = useMe();
  const meName = meData ? `${meData.profile.firstName} ${meData.profile.lastName}`.trim() : person?.name || "";
  const meEmail = meData?.email || person?.email || "";
  useEffect(() => {
    if (meName || workspace?.name) actAs({ name: meName, email: meEmail, orgName: workspace?.name });
  }, [meName, meEmail, workspace?.name]);
  const leave = async () => {
    if (!confirmLeave()) return; // unsaved edits on the page: ask first, as a link would
    await signOut();
    leaveWithoutAsking(() => {
      router.replace("/");
      router.refresh();
    });
  };

  return (
    <NewCourseProvider value={() => setNewCourse(true)}>
    <div className={`rt-home rt-adm rt-pws${rail ? " is-sideclosed" : ""}`} style={sideWidthStyle(sideWidth)} ref={rootRef}>
      <a href="#rt-pws-main" className="rt-skip">Skip to main content</a>
      <header className="rt-adm__top">
        <div className="rt-adm__toprow">
          <MenuButton drawer={drawer} controls="rt-pws-side" />
          <Link href="/provider" className="rt-adm__logo" aria-label={`${pw.title}: dashboard`}>
            <Image width={150} height={38} src="/assets/img/general/readtraining-logo.svg" alt="" priority />
            <span className="rt-adm__tag">{pw.tag}</span>
          </Link>
          <div className="rt-adm__topside">
            <Link href="/provider/notifications" className="rt-pws__bell" aria-label={counts.unread ? `Notifications, ${counts.unread} unread` : "Notifications"}>
              <i className="icon-notification text-18" aria-hidden="true"></i>
              {counts.unread > 0 && <span className="rt-pws__bellcount" aria-hidden="true">{counts.unread}</span>}
            </Link>
            {(meName || meEmail) && (
              <ProfileMenu name={meName} photo={meData?.profile.photoUrl || null} current={{ kind: "provider", organisationId: workspace?.id }} label={org || undefined}
                role={workspace?.role ? orgRoleLine("provider", workspace.role) : undefined} onSignOut={leave} triggerClass="rt-pws__avatar" />
            )}
          </div>
        </div>
      </header>

      <div className="rt-adm__body">
        {drawer.menuOpen && <div className="rt-adm__scrim" onClick={drawer.closeMenu} aria-hidden="true"></div>}
        <nav id="rt-pws-side" className={`rt-adm__side rt-pill-scroll${drawer.menuOpen ? " is-open" : ""}`} aria-label="Provider workspace" ref={sideRef} onClick={openRail}>
          <DrawerHead drawer={drawer} />
          {/* the open menu has no fold button (Ctrl+B or its edge folds it); the folded rail keeps one at its top to open it again */}
          <div className="rt-adm__sidetools">
            <SideMenuButton controls="rt-pws-side" />
          </div>
          <ul className="rt-pws__nav">
            {nav.map((x) => {
              const here = x.key === current;
              const badge = x.badge && counts[x.badge] > 0 ? <span className="rt-adm__count" aria-label={`${counts[x.badge]} new`}>{counts[x.badge]}</span> : null;
              if (!x.items) {
                return (
                  <li key={x.key}>
                    <Link href={x.href} className={`rt-adm__link${here ? " is-active" : ""}`} aria-current={here ? "page" : undefined}>
                      <NavIcon name={x.navIcon || x.key} /><span>{x.label}</span>{badge}
                    </Link>
                  </li>
                );
              }
              // a group (Courses, Cohorts): its heading folds its pages, which sit indented under a guide line as the admin's do
              const shut = folded.includes(x.key);
              const id = `rt-pws-nav-${x.key}`;
              return (
                <li key={x.key} className={`rt-adm__group rt-pws__group${shut ? " is-folded" : ""}${here ? " is-here" : ""}`}>
                  <button type="button" className="rt-adm__link rt-pws__grouphead" aria-expanded={!shut} aria-controls={id} onClick={() => fold(x.key)}>
                    <NavIcon name={x.navIcon || x.key} /><span>{x.label}</span>
                    {shut && here && <span className="rt-sr">, contains the page you are on</span>}
                    {shut && badge}
                    <FoldChevron />
                  </button>
                  <ul id={id} hidden={shut}>
                    {x.items.map((it) => {
                      const on = isHere(it.href, x.items);
                      const n = it.badge && counts[it.badge] > 0 ? counts[it.badge] : 0;
                      const cls = `rt-adm__link${on ? " is-active" : ""}`;
                      const inner = <><span>{it.label}</span>{n > 0 && <span className="rt-adm__count" aria-label={`${n} new`}>{n}</span>}</>;
                      return <li key={it.href}>{pageLink(it.href, { className: cls, "aria-current": on ? "page" : undefined }, inner)}</li>;
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
          {/* folded (from 992px): one icon per item, straight to its page (a group's first page), its name in a tooltip */}
          {rail && (
            <ul className="rt-pws__rail">
              {nav.map((x) => {
                const here = x.key === current;
                const props = { className: `rt-adm__link${here ? " is-active" : ""}`, "aria-current": here ? "page" : undefined, "data-tip": x.label, ...tipProps };
                const inner = <><NavIcon name={x.navIcon || x.key} /><span className="rt-sr">{x.label}</span></>;
                return <li key={x.key}>{x.items ? pageLink(x.items[0].href, props, inner) : <Link href={x.href} {...props}>{inner}</Link>}</li>;
              })}
            </ul>
          )}
          <FilterScrollPill scrollRef={sideRef} />
        </nav>
        <SideResizer rootRef={rootRef} sideRef={sideRef} controls="rt-pws-side" />
        {railTip}

        <main id="rt-pws-main" className="rt-adm__main" tabIndex={-1}>
          <ProviderAccountStatus />
          {backLink && <Link href={backLink.href} className="rt-pws__back"><i className="icon-arrow-left text-10" aria-hidden="true"></i>{backLink.label}</Link>}
          <div className="rt-adm__head">
            <div>
              <div className="rt-adm__titlerow">
                <h1 className="rt-adm__h1">{title}</h1>
                {demoTag}
              </div>
            </div>
            <div className="rt-adm__actions" id="rt-adm-actions">{barred ? null : actions}</div>
          </div>
          <AdminPage.Provider value={pageIcon}>{barred ? <Empty title="You don't have access to this page" action={{ label: "Go to the dashboard", href: "/provider" }} /> : children}</AdminPage.Provider>
        </main>
      </div>
    </div>
    <NewCourseSheet open={newCourse} onClose={() => setNewCourse(false)} />
    </NewCourseProvider>
  );
}
