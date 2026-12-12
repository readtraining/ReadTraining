import { NextResponse } from "next/server";
import { getServerSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safeNext";
import { mutateApiAsUser } from "@/lib/serverApi";
import { AUTH_ROUTES } from "@/lib/routes";

// Where Supabase's links land, then on to ?next= (a path on this site only):
// - email links (confirm the account, reset the password, change the email): ?token_hash=…&type=… → verifyOtp. Works when the
//   link is opened in another browser or on another device, because nothing from the original browser is needed.
// - Google / Facebook and older email links: ?code=… → exchangeCodeForSession (PKCE).
// - Google's own button (components/auth/GoogleButton.jsx): ?via=google, the browser already signed in → the claims are checked.
// A missing, expired or used link goes to log in with a message. After a successful sign-in the API is asked to send the
// welcome email (it goes once per account, so later links do nothing); that never holds up or blocks the redirect.
// Invite links (lib/adminInvite.mts in the API) go to /admin/welcome or, for a provider's team, /provider/join: no learner
// welcome, and a bad (used or expired) link is explained there.
const EMAIL_TYPES = ["signup", "email", "recovery", "email_change", "invite", "magiclink"];

const INVITE_PAGES = [AUTH_ROUTES.adminWelcome, "/provider/join"];
const invitePage = (next) => INVITE_PAGES.find((p) => next.split("?")[0] === p);

async function signedIn(next, origin) {
  if (!invitePage(next)) await mutateApiAsUser("me.welcome").catch(() => {});
  return NextResponse.redirect(new URL(next, origin));
}

export async function GET(request) {
  const url = new URL(request.url);
  const params = url.searchParams;
  const next = safeNext(params.get("next"), "/account", url.origin);
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const code = params.get("code");

  if (!params.get("error")) {
    const supabase = await getServerSupabase();
    if (tokenHash && EMAIL_TYPES.includes(type)) {
      const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
      if (!error) return signedIn(next, url.origin);
    } else if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) return signedIn(next, url.origin);
    } else if (params.get("via") === "google") {
      const { data } = await supabase.auth.getClaims();
      if (data?.claims?.sub) return signedIn(next, url.origin);
    }
  }
  if (invitePage(next)) return NextResponse.redirect(new URL(`${invitePage(next)}?error=link`, url.origin));
  // a booking's "Set your password" link (to Account settings) keeps where it was going, so the log-in page can say how to get a
  // new one: a guest has no password to log in with (QA review)
  // only that link (SET_PASSWORD_PATH in the API's checkout/account.mts), never an email-change link to the same page (QA A3)
  const toSettings = next === "/account/settings#rt-pw-h";
  return NextResponse.redirect(new URL(`/login?error=link${toSettings ? `&next=${encodeURIComponent(next)}` : ""}`, url.origin));
}
