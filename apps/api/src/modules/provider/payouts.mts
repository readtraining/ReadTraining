import { TRPCError } from '@trpc/server'
import type Stripe from 'stripe'
import { z } from 'zod'

import { sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { requireStripe, stripe } from '../../lib/stripe.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { createTRPCRouter, notForStaff, orgProcedure, refuse } from '../../trpc/trpc.mjs'

// A provider's payout account (M4-46, plan M2): a Stripe Connect account in the provider's own name (Accounts v2: a "recipient"
// with the Express dashboard; Read Training collects the fees and carries the losses, as separate charges and transfers need),
// which Read Training sends each month's share to (M4-47, transfers). Stripe no longer lets a new platform make v1 accounts. The provider fills in its business and bank details in Stripe's own onboarding
// (never on our pages: we hold only the account's id and whether it can be paid, in `stripe_accounts`, which the browser can't
// read). Only the owner sets it up (provider.payoutAccount.manage), once our team has approved the provider (its approval rules:
// packages/permissions BEFORE_APPROVAL), never ReadTraining staff working in the workspace (notForStaff). The owner, admins and the
// roles that view finance see where it stands.
//
// Where it stands is read from Stripe when the owner comes back from onboarding, whenever the Payouts tab opens and before the admin's
// payout run and its preview (refreshPayoutAccounts), and kept in
// `stripe_accounts.payouts_enabled`: true once its stripe_balance.stripe_transfers capability is active (Stripe's own test of
// "can be sent transfers"; M4-47 reads it, and checks Stripe again, before paying). Stripe's account events can keep it too: the
// webhook (stream 1's file) only needs to call syncStripeAccountById. No Stripe call is made inside a database transaction.

type Reader = Pick<typeof Db, 'execute'>

// what the provider sees: not started; Stripe needs details from the provider; Stripe is checking them; Stripe has turned it down;
// or ready to be paid
export type PayoutState = 'none' | 'incomplete' | 'checking' | 'restricted' | 'enabled'
type AccountRow = { stripe_account_id: string; payouts_enabled: boolean }

type V2Account = Stripe.V2.Core.Account
const INCLUDE: Stripe.V2.Core.AccountRetrieveParams.Include[] = ['configuration.recipient', 'requirements']
// the account can be sent transfers (the v2 test for a recipient: not the old payouts_enabled)
const transfersOf = (a: V2Account) => a.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers
export const payable = (a: V2Account) => transfersOf(a)?.status === 'active'
// A new account's transfers are "restricted" until its owner has given Stripe their details (status_details: provide_info), so the
// reason, not the status, says whether it waits on the provider or on Stripe
export const stateOf = (a: V2Account): PayoutState => {
  const t = transfersOf(a)
  if (t?.status === 'active') return 'enabled'
  if (t?.status === 'rejected') return 'restricted'
  if ((t?.status_details ?? []).some((d) => d.resolution === 'provide_info') || (a.requirements?.entries ?? []).length) return 'incomplete'
  return 'checking'
}

/** Keeps a connected account's "can be paid" switch as Stripe has it (the Payouts tab, the return from onboarding, account events). */
export async function syncStripeAccount(db: Reader, account: V2Account): Promise<boolean> {
  const can = payable(account)
  const rows = await db.execute<{ organisation_id: string }>(sql`
    update public.stripe_accounts set payouts_enabled = ${can}, updated_at = now()
    where stripe_account_id = ${account.id} and payouts_enabled is distinct from ${can}
    returning organisation_id`)
  return rows.length > 0
}

/** A provider's payout account as Stripe has it now (for our team's provider page): its state as the provider sees it, kept in step
 * with the database on the way; null when Stripe can't be asked just now (the page then shows what we last knew). */
export async function accountStateNow(db: Reader, accountId: string): Promise<PayoutState | null> {
  if (!stripe) return null
  const account = await stripe.v2.core.accounts.retrieve(accountId, { include: INCLUDE }).catch(() => null)
  if (!account) return null
  await syncStripeAccount(db, account)
  return stateOf(account)
}

/** For the webhook's account events (stream 1 registers it): reads the account from Stripe and keeps it. */
export async function syncStripeAccountById(db: Reader, accountId: string): Promise<boolean> {
  const account = await requireStripe().v2.core.accounts.retrieve(accountId, { include: INCLUDE })
  return syncStripeAccount(db, account)
}

/**
 * Reads payout accounts from Stripe again and keeps what Stripe says, for the admin's payout run and its preview: the saved switch is
 * otherwise only updated when the owner comes back from onboarding or opens the Payouts tab, so an owner who finished Stripe's
 * onboarding and closed the tab would be held as "not set up". `all`: every account of a provider with ledger entries (the run, so a
 * restricted one is held too); otherwise only those not marked ready (the preview, read on every visit). A few at a time; an account
 * Stripe can't be asked about keeps what we last knew (sending a transfer checks Stripe again anyway).
 */
export async function refreshPayoutAccounts(db: Reader, all: boolean, until?: Date): Promise<void> {
  if (!stripe) return
  const rows = await db.execute<{ stripe_account_id: string }>(sql`
    select s.stripe_account_id from public.stripe_accounts s
    where ${all ? sql`exists (select 1 from public.ledger_entries l where l.provider_id = s.organisation_id)` : sql`not s.payouts_enabled`}`)
  for (let i = 0; i < rows.length; i += 8) {
    // the daily job's budget (M5-26): stop when it has passed; an account not reached keeps what we last knew (send checks Stripe again)
    if (until && Date.now() >= until.getTime()) break
    await Promise.all(rows.slice(i, i + 8).map(async (r) => {
      const account = await stripe!.v2.core.accounts.retrieve(r.stripe_account_id, { include: INCLUDE }).catch(() => null)
      if (account) await syncStripeAccount(db, account)
    }))
  }
}

async function rowOf(db: Reader, organisationId: string): Promise<AccountRow | null> {
  const [row] = await db.execute<AccountRow>(sql`select stripe_account_id, payouts_enabled from public.stripe_accounts where organisation_id = ${organisationId}::uuid`)
  return row ?? null
}

const back = (q: string) => `${siteUrl}/provider/settings?tab=payouts&${q}`

export const providerPayoutsRouter = createTRPCRouter({
  // Where the payout account stands, read again from Stripe (and kept), with what Stripe still needs. For the owner, admins and the
  // roles that view finance; `canManage` says whether this person sets it up.
  status: orgProcedure('provider.workspace.open').query(async ({ ctx, input, path }) => {
    const sees = can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId }) || can(ctx.actor, 'provider.payoutAccount.manage', { organisationId: input.organisationId })
    if (!sees) await refuse(ctx, 'provider.finance.view', input.organisationId, path, true)
    const canManage = can(ctx.actor, 'provider.payoutAccount.manage', { organisationId: input.organisationId }) && !ctx.staff
    const row = await rowOf(ctx.db, input.organisationId)
    if (!row) return { state: 'none' as PayoutState, canManage, due: 0, live: stripe !== null }
    // Stripe unreachable: say what we last knew rather than fail the page
    const account = stripe ? await stripe.v2.core.accounts.retrieve(row.stripe_account_id, { include: INCLUDE }).catch(() => null) : null
    if (!account) return { state: (row.payouts_enabled ? 'enabled' : 'incomplete') as PayoutState, canManage, due: 0, live: false }
    if (payable(account) !== row.payouts_enabled) await syncStripeAccount(ctx.db, account)
    return {
      state: stateOf(account),
      canManage,
      // how many things Stripe still asks for (its onboarding lists them)
      due: (account.requirements?.entries ?? []).length,
      live: true,
    }
  }),

  // Start or continue Stripe's onboarding: the account is made once, then a fresh one-use onboarding link is returned for the browser
  // to open. `key` is the page's own (one per visit): Pay-twice safety for the Stripe call (Stripe's idempotency key), and the
  // provider's row is locked while the account is saved, so two tabs keep one account; the other tab's extra one is deleted at once.
  connect: orgProcedure('provider.payoutAccount.manage').input(z.object({ key: z.string().uuid() })).mutation(async ({ ctx, input, path }) => {
    await notForStaff(ctx, 'provider.payoutAccount.manage', input.organisationId, path, 'Setting up the provider’s payout account is the provider’s own decision, so ReadTraining staff can’t do it in their workspace.')
    const s = requireStripe()
    let row = await rowOf(ctx.db, input.organisationId)
    if (!row) {
      const [org] = await ctx.db.execute<{ name: string; slug: string; status: string; email: string | null }>(sql`
        select o.name, o.slug, o.status::text status,
          (select u.email from public.organisation_members m join auth.users u on u.id = m.user_id where m.organisation_id = o.id and m.role = 'owner' and m.status = 'active' limit 1) email
        from public.organisations o where o.id = ${input.organisationId}::uuid and o.type = 'provider'`)
      if (!org || org.status !== 'active') throw new TRPCError({ code: 'FORBIDDEN', message: 'Payouts can be set up once our team has approved your provider account.' })
      const account = await s.v2.core.accounts.create(
        {
          display_name: org.name,
          ...(org.email ? { contact_email: org.email } : {}),
          identity: { country: 'gb' },
          // Express: Stripe collects and checks the provider's details and runs its dashboard; Read Training pays Stripe's fees and
          // carries the losses on its own charges (separate charges and transfers, plan M2)
          dashboard: 'express',
          defaults: { currency: 'gbp', responsibilities: { fees_collector: 'application', losses_collector: 'application' } },
          // only what a marketplace's recipient needs: transfers into its Stripe balance (no card payments of its own)
          configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
          include: INCLUDE,
          metadata: { organisation_id: input.organisationId },
        },
        { idempotencyKey: `connect-${input.organisationId}-${input.key}` },
      )
      row = await ctx.db.transaction(async (tx) => {
        await tx.execute(sql`select 1 from public.organisations where id = ${input.organisationId}::uuid for update`)
        const kept = await rowOf(tx, input.organisationId)
        if (kept) return kept
        await tx.execute(sql`insert into public.stripe_accounts (organisation_id, stripe_account_id) values (${input.organisationId}::uuid, ${account.id})`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'provider', organisationId: input.organisationId, action: 'provider.payout_account_started', targetType: 'organisation', targetId: input.organisationId, metadata: {}, ip: ctx.ip })
        return { stripe_account_id: account.id, payouts_enabled: false }
      })
      // another tab saved its account first: this one was never used, so it goes (after the commit; a failure only leaves an unused
      // test or empty account on Stripe)
      if (row.stripe_account_id !== account.id) await s.v2.core.accounts.close(account.id, { applied_configurations: ['recipient'] }).catch(() => null)
    }
    const link = await s.v2.core.accountLinks.create({
      account: row.stripe_account_id,
      use_case: { type: 'account_onboarding', account_onboarding: { refresh_url: back('refresh=1'), return_url: back('back=1'), collection_options: { fields: 'eventually_due' } } },
    })
    return { url: link.url }
  }),

  // Stripe's own Express dashboard for the provider (payout schedule, bank details, its payouts), once onboarding is done: a
  // one-use sign-in link
  dashboard: orgProcedure('provider.payoutAccount.manage').mutation(async ({ ctx, input, path }) => {
    await notForStaff(ctx, 'provider.payoutAccount.manage', input.organisationId, path)
    const row = await rowOf(ctx.db, input.organisationId)
    if (!row) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Set up payouts first.' })
    const link = await requireStripe()
      .v2.core.accountLinks.create({ account: row.stripe_account_id, use_case: { type: 'account_dashboard', account_dashboard: { refresh_url: back('dashboard=1') } } })
      .catch(() => null)
    if (!link) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Finish setting up payouts with Stripe first.' })
    return { url: link.url }
  }),
})
