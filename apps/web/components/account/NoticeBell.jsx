"use client";

import React from "react";
import Link from "next/link";
import { useAuthUser } from "@/lib/auth/authClient";
import { useNoticeCount } from "./NoticeList";

// The learner's bell in the site header (M4-45): only while signed in, with the unread number (9+ above nine), opening
// /account/notifications. The basket's look beside it (rt-hicon, its count badge).
export default function NoticeBell() {
  const person = useAuthUser();
  const unread = useNoticeCount("learner", Boolean(person));
  if (!person) return null;
  return (
    <Link href="/account/notifications" className="rt-hicon text-white rt-hbell" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
      <i className="text-20 icon icon-notification" aria-hidden="true"></i>
      {unread > 0 && <div className="cartProductCount" aria-hidden="true">{unread > 9 ? "9+" : unread}</div>}
    </Link>
  );
}
