import React from "react";
import AccountShell from "@/components/account/AccountShell";
import NoticeList from "@/components/account/NoticeList";
import { account } from "@/data/account";
import { pageMetadata } from "@/lib/seo";

// Customer account: notifications (the header's bell, M4-45; API me.notifications, the learner's). Private, so kept out of search.
export const metadata = pageMetadata({ title: "Notifications | ReadTraining", description: "Your ReadTraining account.", path: "/account/notifications", noindex: true });

export default function Page() {
  return (
    <AccountShell current="notifications" title={account.notifications.title} lead={account.notifications.lead}>
      <NoticeList space="learner" />
    </AccountShell>
  );
}
