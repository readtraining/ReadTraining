import { TRPCError } from '@trpc/server'
import type Stripe from 'stripe'
import { z } from 'zod'

import { logActivity } from '../../lib/activity.mjs'
import { requireStripe } from '../../lib/stripe.mjs'
import { customerFor, savedCustomer } from '../../lib/stripeCustomer.mjs'
import { createTRPCRouter, limit, protectedProcedure } from '../../trpc/trpc.mjs'

// The signed-in learner's saved cards (M4-43, plan C1–C2; the brief's Payment Methods): kept by Stripe on their own Stripe customer
// (lib/stripeCustomer.mts), read from Stripe when shown (brand, last 4 digits, expiry, the name on it); we store none of it.
//   - list: their cards, the default one marked;
//   - setup: the secret for Stripe's "save a card without paying" (a SetupIntent), which the page confirms in Stripe's own card
//     field with the name on the card; a few an hour per person (the page can't be used to try stolen cards);
//   - setDefault / remove: only a card on their own customer (anyone else's is "not found"); removing the default makes another
//     card the default, if there is one;
//   - checkoutSession: the secret that lets the checkout's payment form (Stripe's Payment Element) show their saved cards and offer
//     to save a new one (a CustomerSession); Pay makes Stripe's payment for the same customer (checkout/start.mts).
// Each change is logged without any card detail (routine: one's own account).

const pmId = z.string().regex(/^pm_[A-Za-z0-9]+$/)
const NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: 'That card isn’t on your account. Reload the page.' })

export type SavedCard = { id: string; brand: string; last4: string; expMonth: number; expYear: number; name: string | null; isDefault: boolean }

const BRANDS: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' }
/** A card as the page shows it (no number: brand, last 4 digits, expiry, name). */
export const cardOf = (pm: Stripe.PaymentMethod, defaultId: string | null): SavedCard => ({
  id: pm.id,
  brand: BRANDS[pm.card?.brand ?? ''] ?? 'Card',
  last4: pm.card?.last4 ?? '',
  expMonth: pm.card?.exp_month ?? 0,
  expYear: pm.card?.exp_year ?? 0,
  name: pm.billing_details?.name ?? null,
  isDefault: pm.id === defaultId,
})

const defaultOf = (c: Stripe.Customer | Stripe.DeletedCustomer) =>
  !c.deleted && c.invoice_settings?.default_payment_method ? (typeof c.invoice_settings.default_payment_method === 'string' ? c.invoice_settings.default_payment_method : c.invoice_settings.default_payment_method.id) : null

// a card on this learner's own customer, or "not found" (never anyone else's, whatever id is sent)
async function ownCard(s: Stripe, customer: string, id: string) {
  const pm = await s.paymentMethods.retrieve(id).catch(() => null)
  const of = typeof pm?.customer === 'string' ? pm.customer : pm?.customer?.id
  if (!pm || of !== customer) throw NOT_FOUND()
  return pm
}

export const cardsRouter = createTRPCRouter({
  list: protectedProcedure.query(async ({ ctx }) => {
    const customer = await savedCustomer(ctx.db, ctx.user.id)
    if (!customer) return { cards: [] as SavedCard[] }
    const s = requireStripe()
    // a customer gone at Stripe has no cards; any other failure (Stripe unreachable) is said, never shown as "No saved cards" (QA review)
    const gone = (e: unknown) => (e as { code?: string })?.code === 'resource_missing'
    let c: Stripe.Customer | Stripe.DeletedCustomer
    let list: Stripe.ApiList<Stripe.PaymentMethod>
    try {
      ;[c, list] = await Promise.all([s.customers.retrieve(customer), s.customers.listPaymentMethods(customer, { type: 'card', limit: 50 })])
    } catch (e) {
      if (gone(e)) return { cards: [] as SavedCard[] }
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t load your saved cards just now. Try again in a moment.' })
    }
    if (c.deleted) return { cards: [] as SavedCard[] }
    const def = defaultOf(c)
    // the default first, then the newest
    return { cards: list.data.map((pm) => cardOf(pm, def)).sort((a, b) => Number(b.isDefault) - Number(a.isDefault)) }
  }),

  setup: protectedProcedure.mutation(async ({ ctx }) => {
    await limit(ctx, 'cardAdd')
    const customer = await customerFor(ctx.db, ctx.user.id)
    const intent = await requireStripe().setupIntents.create({ customer, allowed_payment_method_types: ['card'], usage: 'on_session', metadata: { user_id: ctx.user.id } })
    if (!intent.client_secret) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t start adding the card. Please try again.' })
    return { clientSecret: intent.client_secret }
  }),

  // logged once Stripe has saved it (the page calls this after Stripe's confirm): the card is read back from Stripe, never sent
  added: protectedProcedure.input(z.object({ id: pmId })).mutation(async ({ ctx, input }) => {
    const customer = await savedCustomer(ctx.db, ctx.user.id)
    if (!customer) throw NOT_FOUND()
    const s = requireStripe()
    await ownCard(s, customer, input.id)
    // the first card becomes the default
    const c = await s.customers.retrieve(customer)
    if (!defaultOf(c)) await s.customers.update(customer, { invoice_settings: { default_payment_method: input.id } })
    await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'account.card_added', targetType: 'account', targetId: ctx.user.id, metadata: {}, ip: ctx.ip })
    return { ok: true }
  }),

  setDefault: protectedProcedure.input(z.object({ id: pmId })).mutation(async ({ ctx, input }) => {
    const customer = await savedCustomer(ctx.db, ctx.user.id)
    if (!customer) throw NOT_FOUND()
    const s = requireStripe()
    await ownCard(s, customer, input.id)
    await s.customers.update(customer, { invoice_settings: { default_payment_method: input.id } })
    await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'account.card_default', targetType: 'account', targetId: ctx.user.id, metadata: {}, ip: ctx.ip })
    return { ok: true }
  }),

  remove: protectedProcedure.input(z.object({ id: pmId })).mutation(async ({ ctx, input }) => {
    const customer = await savedCustomer(ctx.db, ctx.user.id)
    if (!customer) throw NOT_FOUND()
    const s = requireStripe()
    await ownCard(s, customer, input.id)
    const c = await s.customers.retrieve(customer)
    const wasDefault = defaultOf(c) === input.id
    await s.paymentMethods.detach(input.id)
    if (wasDefault) {
      const [next] = (await s.customers.listPaymentMethods(customer, { type: 'card', limit: 1 })).data
      await s.customers.update(customer, { invoice_settings: { default_payment_method: next?.id ?? '' } })
    }
    await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'account.card_removed', targetType: 'account', targetId: ctx.user.id, metadata: {}, ip: ctx.ip })
    return { ok: true }
  }),

  checkoutSession: protectedProcedure.mutation(async ({ ctx }) => {
    const customer = await customerFor(ctx.db, ctx.user.id)
    const session = await requireStripe().customerSessions.create({
      customer,
      components: { payment_element: { enabled: true, features: { payment_method_redisplay: 'enabled', payment_method_save: 'enabled', payment_method_save_usage: 'on_session', payment_method_remove: 'disabled' } } },
    })
    return { clientSecret: session.client_secret }
  }),
})
