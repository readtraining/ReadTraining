"use client";
import { useAuthUser } from "@/lib/auth/authClient";
import { api } from "@/lib/trpc/react";

// The signed-in learner's Skill Saver level and its discount, worked out by the API from their real completed courses
// (me.skillSaver; nothing in the browser can raise it): { level, discount }, null when nobody is signed in or the programme is
// off, undefined while it is being checked. The basket and the checkout use it for the discount until they read the server's
// own totals (checkout.quote, M4-16).
export function useSkillSaver() {
  const person = useAuthUser();
  const mine = api.me.skillSaver.useQuery(undefined, { enabled: Boolean(person), staleTime: 60_000 });
  if (person === undefined) return undefined;
  if (!person) return null;
  if (!mine.data) return mine.isError ? null : undefined;
  return mine.data.on ? { level: mine.data.status.level, discount: mine.data.status.percent } : null;
}
