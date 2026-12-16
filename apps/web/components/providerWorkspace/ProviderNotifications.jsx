"use client";

import React from "react";
import NoticeList from "@/components/account/NoticeList";

// Notifications (M4-45; API me.notifications, the person's provider notices): newest first, 10 a page, All or Unread; opening one
// marks it read and goes to its page, whose back link returns here; "Mark all as read" clears the bell. A provider notice names its
// provider, as one login can be on two (components/account/NoticeList.jsx is the list, shared with the learner's account).
export default function ProviderNotifications() {
  return <NoticeList space="provider" />;
}
