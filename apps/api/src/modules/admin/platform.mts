import { stripeSetup } from '../../lib/stripe.mjs'
import { createTRPCRouter, adminProcedure } from '../../trpc/trpc.mjs'

// Platform settings (Part B, B3): which outside services are connected. The keys are environment variables (the root .env
// locally, Vercel's settings when deployed) and never leave the server: this says only whether each one is set, so the screen
// can show "Connected" or "Not connected" and which settings a developer needs to add.
const SERVICES = [
  { key: 'auth', name: 'Sign-in and database', purpose: 'Accounts, sign-in emails and all saved data (Supabase).', vars: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL'], used: 'now' },
  { key: 'email', name: 'Email sending', purpose: 'The emails the platform sends itself, such as welcome and provider decisions.', vars: ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM'], used: 'now' },
  { key: 'stripe', name: 'Card payments', purpose: 'Taking payments, refunds and provider payouts (Stripe).', vars: ['STRIPE_SECRET_KEY', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET'], used: 'now' },
  { key: 'zoom', name: 'Live online classes', purpose: 'Creating the meeting links for live online courses (Zoom).', vars: ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET'], used: 'later' },
  { key: 'botcheck', name: 'Bot check', purpose: 'Stopping automated sign-ups and form spam (Cloudflare Turnstile).', vars: ['TURNSTILE_SECRET_KEY', 'NEXT_PUBLIC_TURNSTILE_SITE_KEY'], used: 'now' },
  { key: 'helpdesk', name: 'Help desk', purpose: 'Sending contact-form messages to the support team’s help desk tool.', vars: ['HELPDESK_API_KEY'], used: 'later' },
] as const

// Stripe's keys are also checked for which Stripe they are (test or live, never mixed): the mode is shown, or why it is off.
function stripeNote(): { problem: string | null; note: string | null } {
  const { mode, problem } = stripeSetup()
  if (problem) return { problem, note: problem }
  const publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim()
  if (publishable && mode !== 'off' && !publishable.startsWith(`pk_${mode}_`)) {
    const p = `The publishable key isn’t a ${mode} key like the secret key: both must come from the same Stripe mode.`
    return { problem: p, note: p }
  }
  // the webhook (modules/stripe/webhook.mts) refuses every event without its signing secret
  const webhook = process.env.STRIPE_WEBHOOK_SECRET?.trim()
  if (webhook && !webhook.startsWith('whsec_')) {
    const p = 'STRIPE_WEBHOOK_SECRET must be the webhook’s signing secret (whsec_…).'
    return { problem: p, note: p }
  }
  return { problem: null, note: mode === 'test' ? 'Test mode: no real money moves.' : mode === 'live' ? 'Live mode: real payments.' : null }
}

export const platformRouter = createTRPCRouter({
  services: adminProcedure('admin.platform.view').query(() =>
    SERVICES.map((s) => {
      const missing = s.vars.filter((v) => !process.env[v]?.trim())
      const extra = s.key === 'stripe' ? stripeNote() : { problem: null, note: null }
      return { ...s, vars: [...s.vars], connected: missing.length === 0 && !extra.problem, missing, note: extra.note }
    }),
  ),
})
