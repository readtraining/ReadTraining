import { createClient } from '@supabase/supabase-js'

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

/**
 * Server-side Supabase admin client (service role: auth admin, storage, etc).
 * Database queries go through Drizzle, not this client.
 */
export const supabase =
  url && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null

// The website's address, for links in Supabase's emails (must be in the project's Redirect URLs).
// The website's address, for links in emails and sign-in redirects. On a Vercel Preview it is the branch's own address (Vercel's
// VERCEL_BRANCH_URL), so a booking made on a branch's Preview links back to that Preview, never another branch's (QA PV-1: the
// Preview environment's NEXT_PUBLIC_SITE_URL named main's); Supabase's redirect list allows our team's Preview addresses
// (supabase/README.md). Elsewhere the site's own address.
const previewUrl = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : null
export const siteUrl = (previewUrl ?? process.env.NEXT_PUBLIC_SITE_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '')

/**
 * Starts an email change as the signed-in person (their own token, not the service role), so Supabase applies its normal
 * rules: with "Secure email change" on, both the old and the new address must confirm. Returns Supabase's error code, if any.
 */
export async function requestEmailChange(accessToken: string, email: string, next: string): Promise<string | null> {
  if (!url || !publishableKey) return 'not_configured'
  const redirectTo = `${siteUrl}/auth/confirm?next=${encodeURIComponent(next)}`
  const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'PUT',
    headers: { apikey: publishableKey, authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (res.ok) return null
  const body = (await res.json().catch(() => ({}))) as { error_code?: string; code?: string | number }
  return String(body.error_code ?? body.code ?? res.status)
}

/**
 * Changes the password as the signed-in person (their own token). The current password goes along, so Supabase checks it
 * too when "Secure password change" is on. Supabase keeps this session and signs out the person's other sessions.
 * Returns Supabase's error code, if any.
 */
export async function updatePasswordAsUser(accessToken: string, password: string, currentPassword: string): Promise<string | null> {
  if (!url || !publishableKey) return 'not_configured'
  const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: publishableKey, authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ password, current_password: currentPassword }),
  })
  if (res.ok) return null
  const body = (await res.json().catch(() => ({}))) as { error_code?: string; code?: string | number }
  return String(body.error_code ?? body.code ?? res.status)
}

/**
 * Adds a first password for someone who signs in with Google or Facebook (they have none, so no current password is sent), as
 * that person: this device stays signed in. Returns null, or Supabase's error code.
 */
export async function setFirstPasswordAsUser(accessToken: string, password: string): Promise<string | null> {
  if (!url || !publishableKey) return 'not_configured'
  const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: publishableKey, authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  })
  if (res.ok) return null
  const body = (await res.json().catch(() => ({}))) as { error_code?: string; code?: string | number }
  return String(body.error_code ?? body.code ?? res.status)
}

// Verifies access tokens only. Uses the publishable key: verification needs no secret, and the service role stays out of it.
const verifier = url && publishableKey ? createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null
const issuer = url ? `${url.replace(/\/$/, '')}/auth/v1` : null

export type VerifiedUser = {
  id: string
  email: string | null
  aal: 'aal1' | 'aal2'
  sessionId: string | null
}

/**
 * Checks a Supabase access token: signature (ES256, against the project's public keys, cached), expiry, issuer, audience
 * and role. Returns the user it belongs to, or null for anything missing, forged, expired or not a signed-in user.
 */
export async function verifyAccessToken(token: string | undefined): Promise<VerifiedUser | null> {
  if (!token || !verifier || !issuer) return null
  const { data, error } = await verifier.auth.getClaims(token)
  if (error || !data?.claims) return null
  const c = data.claims
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (c.iss !== issuer || !aud.includes('authenticated') || c.role !== 'authenticated' || c.is_anonymous === true || typeof c.sub !== 'string') return null
  return {
    id: c.sub,
    email: typeof c.email === 'string' ? c.email : null,
    aal: c.aal === 'aal2' ? 'aal2' : 'aal1',
    sessionId: typeof c.session_id === 'string' ? c.session_id : null,
  }
}

// Profile photos: a private bucket, read through short-lived signed addresses.
export const AVATARS = 'avatars'

/** A profile photo the browser can show for an hour: a signed address for an uploaded photo, or a Google/Facebook picture as is. */
export async function signedPhotoUrl(stored: string | null) {
  if (!stored) return null
  if (/^https:\/\//.test(stored)) return stored
  const { data } = (await supabase?.storage.from(AVATARS).createSignedUrl(stored, 3600)) ?? { data: null }
  return data?.signedUrl ?? null
}
