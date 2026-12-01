import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { and, eq, like, or, organisationMembers, organisations, sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import { logActivity, logDenied } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { freeSlug, slugify as slugifyText } from '../../lib/slug.mjs'
import { createTRPCRouter, limit, orgProcedure, protectedProcedure, publicProcedure, refuse } from '../../trpc/trpc.mjs'
import { mediaUrl } from '../../lib/media.mjs'
import { notify, notifyApprovers, personOf } from '../../lib/notify.mjs'
import { refuseTakenProviderName } from '../../lib/providerName.mjs'
import { loadProviderCourses, loadProviderDirectory } from '../catalogue/listings.mjs'
import { providerTermsVersion } from '../content/content.router.mjs'
import { loadProviderFaqs } from '../provider/faqs.mjs'
import { PRIVATE_ROLES } from '../provider/profile.mjs'

// One login, several identities: every account is a student; a provider and a business are organisations the
// person belongs to. These procedures add an identity, open a workspace (the server-side check behind every /provider and
// /business page), log a switch between identities, and read a provider's public profile.

// The provider terms a new provider accepts: the date the provider terms (/provider-terms) were last updated. Once an admin has
// saved the provider terms in the admin it is their date (providerTermsVersion); until then this built-in one.
export const PROVIDER_TERMS_VERSION = '2026-10-16'

const slugify = (s: string) => slugifyText(s, 'provider')

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
// The account of this type the person owns, read under a lock held until the transaction ends: two "create" requests from the
// same person at the same moment (a double click, two tabs) take turns, so the second finds the account the first one made.
async function ownedUnderLock(tx: Tx, userId: string, type: 'provider' | 'business') {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`readtraining.org.create:${type}:${userId}`}))`)
  const [row] = await tx
    .select({ id: organisations.id, status: organisations.status })
    .from(organisationMembers)
    .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(and(eq(organisationMembers.userId, userId), eq(organisationMembers.role, 'owner'), eq(organisationMembers.status, 'active'), eq(organisations.type, type)))
  return row ?? null
}

const phone = z
  .string()
  .trim()
  .refine((v) => /^\+?[\d\s()-]+$/.test(v) && v.replace(/\D/g, '').length >= 10 && v.replace(/\D/g, '').length <= 15, 'Enter a phone number, like 07700 900 982.')
const orgName = (label: string) =>
  z
    .string()
    .trim()
    .min(2, `Enter your ${label}.`)
    .max(100, `Your ${label} must be 100 characters or fewer.`)
    .refine((v) => /[\p{L}\p{N}]/u.test(v), `Enter your ${label}.`)

export const organisationsRouter = createTRPCRouter({
  // Become a provider (from the student account): company or instructor name, mobile number, the provider terms. Someone whose
  // application was not approved can apply again: that same application reopens with the new details and waits for a decision
  // (no second provider, and its history stays with it).
  createProvider: protectedProcedure
    .input(
      z.object({
        name: orgName('company or instructor name'),
        mobile: phone,
        acceptTerms: z.literal(true, { errorMap: () => ({ message: 'Agree to the provider terms to continue.' }) }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await limit(ctx, 'providerApply')
      const termsVersion = await providerTermsVersion(ctx.db, PROVIDER_TERMS_VERSION)
      const { org, again } = await ctx.db.transaction(async (tx) => {
        // a double click (or two tabs) sends this twice at once: the second waits here, then finds the first one's account
        const own = await ownedUnderLock(tx, ctx.user.id, 'provider')
        if (own && own.status !== 'rejected') throw new TRPCError({ code: 'CONFLICT', message: 'You already have a provider account. Use Switch account to open it.' })
        await refuseTakenProviderName(tx, input.name, own?.id)
        if (own) {
          const [reopened] = await tx
            .update(organisations)
            .set({ name: input.name, mobile: input.mobile, status: 'pending', statusNote: null, statusChangedAt: new Date(), termsAcceptedAt: new Date(), termsVersion })
            .where(and(eq(organisations.id, own.id), eq(organisations.type, 'provider'), eq(organisations.status, 'rejected')))
            .returning({ id: organisations.id, slug: organisations.slug, name: organisations.name })
          if (!reopened) throw new TRPCError({ code: 'CONFLICT', message: 'Your provider account has changed. Reload the page.' })
          await logActivity(tx, {
            actorUserId: ctx.user.id,
            actorIdentity: 'student',
            organisationId: reopened.id,
            action: 'provider.reapplied',
            targetType: 'organisation',
            targetId: reopened.id,
            metadata: { termsVersion },
            ip: ctx.ip,
          })
          return { org: reopened, again: true }
        }
        const base = slugify(input.name)
        const taken = await tx
          .select({ slug: organisations.slug })
          .from(organisations)
          .where(or(eq(organisations.slug, base), like(organisations.slug, `${base}-%`)))
        const slug = freeSlug(base, taken.map((t) => t.slug))
        const [created] = await tx
          .insert(organisations)
          .values({ type: 'provider', name: input.name, slug, mobile: input.mobile, status: 'pending', termsAcceptedAt: new Date(), termsVersion, createdBy: ctx.user.id })
          .returning({ id: organisations.id, slug: organisations.slug, name: organisations.name })
        await tx.insert(organisationMembers).values({ organisationId: created.id, userId: ctx.user.id, role: 'owner' })
        await logActivity(tx, {
          actorUserId: ctx.user.id,
          actorIdentity: 'student',
          organisationId: created.id,
          action: 'provider.created',
          targetType: 'organisation',
          targetId: created.id,
          metadata: { termsVersion },
          ip: ctx.ip,
        })
        return { org: created, again: false }
      })
      // the applicant is told it arrived, and the admins who approve are told it is waiting
      const me = await personOf(ctx.db, ctx.user.id)
      const target = { organisationId: org.id, targetType: 'organisation', targetId: org.id }
      await notify(ctx.db, 'provider-received', me, { provider: org.name }, { ...target, action: 'email.application_received_sent' })
      await notifyApprovers(ctx.db, again ? 'admin-provider-updated' : 'admin-new-provider', { provider: org.name, slug: org.slug, applicant: me?.label ?? '', message: '' }, { ...target, action: 'email.approvers_told' }, ctx.user.id)
      return org
    }),

  // Create a business account: company name, your role, phone. Ready straight away.
  createBusiness: protectedProcedure
    .input(z.object({ companyName: orgName('company name'), jobTitle: z.string().trim().min(2, 'Enter your role, like Operations Manager.').max(80, 'Your role must be 80 characters or fewer.'), phone }))
    .mutation(async ({ ctx, input }) => {
      await limit(ctx, 'businessCreate')
      const created = await ctx.db.transaction(async (tx) => {
        if (await ownedUnderLock(tx, ctx.user.id, 'business')) throw new TRPCError({ code: 'CONFLICT', message: 'You already have a business account. Use Switch account to open it.' })
        const base = slugify(input.companyName)
        const taken = await tx.select({ slug: organisations.slug }).from(organisations).where(or(eq(organisations.slug, base), like(organisations.slug, `${base}-%`)))
        const slug = freeSlug(base, taken.map((t) => t.slug))
        const [created] = await tx
          .insert(organisations)
          .values({ type: 'business', name: input.companyName, slug, mobile: input.phone, status: 'active', createdBy: ctx.user.id })
          .returning({ id: organisations.id, slug: organisations.slug, name: organisations.name })
        await tx.insert(organisationMembers).values({ organisationId: created.id, userId: ctx.user.id, role: 'owner', jobTitle: input.jobTitle })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', organisationId: created.id, action: 'business.created', targetType: 'organisation', targetId: created.id, ip: ctx.ip })
        return created
      })
      await notify(ctx.db, 'business-ready', await personOf(ctx.db, ctx.user.id), { business: created.name }, { organisationId: created.id, targetType: 'organisation', targetId: created.id, action: 'email.business_ready_sent' })
      return created
    }),

  // Delete a business account that was never used (made by mistake, or to try it out): only by its owner, and only while nobody
  // else is on it. It goes with its membership; the owner's own login and learner account stay. Logged (the log keeps no link).
  deleteBusiness: protectedProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .mutation(async ({ ctx, input, path }) => {
      const mine = ctx.actor.memberships.find((m) => m.organisationId === input.organisationId && m.type === 'business')
      if (!mine || !can(ctx.actor, 'business.settings.edit', { organisationId: input.organisationId })) await refuse(ctx, 'business.settings.edit', input.organisationId, path)
      return ctx.db.transaction(async (tx) => {
        const [org] = await tx.select({ name: organisations.name, type: organisations.type }).from(organisations).where(eq(organisations.id, input.organisationId)).for('update')
        if (!org || org.type !== 'business') throw new TRPCError({ code: 'NOT_FOUND', message: 'That business account no longer exists.' })
        const [others] = await tx.execute<{ n: number }>(sql`select count(*)::int n from public.organisation_members where organisation_id = ${input.organisationId}::uuid and user_id <> ${ctx.user.id}::uuid`)
        if (others.n) throw new TRPCError({ code: 'BAD_REQUEST', message: `${org.name} has ${others.n} other ${others.n === 1 ? 'person' : 'people'} on it, so it can't be deleted. Remove them from the team first.` })
        await tx.delete(organisations).where(eq(organisations.id, input.organisationId))
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'business', organisationId: null, action: 'business.deleted', targetType: 'organisation', targetId: input.organisationId, metadata: { name: org.name }, ip: ctx.ip })
        return { ok: true }
      })
    }),

  // The person's own provider application when it was not approved: its name and the team's reason, for the page that offers
  // to apply again. null when there is none.
  myRejectedApplication: protectedProcedure.query(async ({ ctx }) => {
    const own = ctx.actor.memberships.find((m) => m.type === 'provider' && m.role === 'owner' && m.organisationStatus === 'rejected')
    if (!own) return null
    const [org] = await ctx.db
      .select({ name: organisations.name, reason: organisations.statusNote })
      .from(organisations)
      .where(and(eq(organisations.id, own.organisationId), eq(organisations.status, 'rejected')))
    return org ?? null
  }),

  // The check behind every /provider and /business page, on every request: which of the person's organisations of that type
  // to open (the one asked for, or their first), and whether the shared permission table lets them in. A refusal is logged
  // with the page that was asked for.
  openWorkspace: protectedProcedure
    .input(z.object({ type: z.enum(['provider', 'business']), organisationId: z.string().uuid().optional(), path: z.string().max(300) }))
    .query(async ({ ctx, input }) => {
      // an admin editing a provider as ReadTraining staff does it from the admin's own pages, never in the provider's workspace
      const mine = ctx.actor.memberships.filter((m) => m.type === input.type && m.status === 'active' && m.organisationStatus !== 'rejected' && !m.staff)
      // the one chosen in Switch account; otherwise the one they own, otherwise their first
      const chosen = (input.organisationId && mine.find((m) => m.organisationId === input.organisationId)) || mine.find((m) => m.role === 'owner') || mine[0]
      const action = input.type === 'provider' ? 'provider.workspace.open' : 'business.workspace.open'
      if (!chosen || !can(ctx.actor, action, { organisationId: chosen.organisationId })) {
        await logDenied(ctx.db, {
          actorUserId: ctx.user.id,
          actorIdentity: 'student',
          organisationId: input.organisationId ?? null,
          attempted: action,
          targetType: 'page',
          targetId: input.path,
          ip: ctx.ip,
          read: true,
        })
        throw new TRPCError({ code: 'FORBIDDEN' })
      }
      const [org] = await ctx.db
        .select({ id: organisations.id, name: organisations.name, slug: organisations.slug, status: organisations.status, statusNote: organisations.statusNote, statusChangedAt: organisations.statusChangedAt, logoPath: organisations.logoPath })
        .from(organisations)
        .where(eq(organisations.id, chosen.organisationId))
      // a provider made active in the last 30 days: approved, or back from a suspension (the workspace says so once)
      let welcome: 'approved' | 'reinstated' | null = null
      if (input.type === 'provider' && org.status === 'active' && org.statusChangedAt && Date.now() - new Date(org.statusChangedAt).getTime() < 30 * 86_400_000) {
        const [last] = await ctx.db.execute<{ action: string }>(sql`
          select action from public.activity_log where organisation_id = ${org.id}::uuid and action in ('admin.provider_approved', 'admin.provider_reinstated') order by at desc limit 1`)
        welcome = last?.action === 'admin.provider_reinstated' ? 'reinstated' : last ? 'approved' : null
      }
      // userId: the browser's permission checks need it for "their own" rules (a tutor's own dates)
      // our team's status note is for the owner and admins only (a tutor or an assistant sees the status, not the note)
      const statusNote = PRIVATE_ROLES.includes(chosen.role) ? org.statusNote : null
      // whether this person has already seen the message for the account's current status (one that shows once is then gone)
      const [member] = await ctx.db
        .select({ seenAt: organisationMembers.statusSeenAt })
        .from(organisationMembers)
        .where(and(eq(organisationMembers.organisationId, org.id), eq(organisationMembers.userId, ctx.user.id)))
      const statusSeen = Boolean(member?.seenAt && (!org.statusChangedAt || new Date(member.seenAt) >= new Date(org.statusChangedAt)))
      // logoUrl: the account's logo (the sidebar's account card shows it instead of the initials)
      const { logoPath, ...shown } = org
      return { ...shown, logoUrl: mediaUrl(logoPath), statusNote, statusChangedAt: org.statusChangedAt ? new Date(org.statusChangedAt).toISOString() : null, statusSeen, welcome, type: input.type, role: chosen.role, userId: ctx.user.id }
    }),

  // The person has seen the account's status message (shown once on the provider dashboard): it won't show to them again until
  // the status changes. Their own row only; nothing to log, as it changes no one's access or records.
  statusSeen: protectedProcedure.input(z.object({ organisationId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    await ctx.db
      .update(organisationMembers)
      .set({ statusSeenAt: new Date() })
      .where(and(eq(organisationMembers.organisationId, input.organisationId), eq(organisationMembers.userId, ctx.user.id), eq(organisationMembers.status, 'active')))
    return { ok: true }
  }),

  // After the ReadTraining team asked for changes: the provider says they're done (with an optional note for the team), and
  // the account goes back to waiting for a decision. Only the owner and admins: they are the ones who read our team's message
  // (PRIVATE_ROLES).
  resubmit: orgProcedure('provider.review.send')
    .input(z.object({ organisationId: z.string().uuid(), reply: z.string().trim().max(1000, 'Keep your note to 1,000 characters or fewer.').optional() }))
    .mutation(async ({ ctx, input }) => {
      await limit(ctx, 'providerApply')
      const reply = input.reply?.trim() || null
      const updated = await ctx.db.transaction(async (tx) => {
        const [row] = await tx
          .update(organisations)
          .set({ status: 'pending', statusNote: null, statusChangedAt: new Date() })
          .where(and(eq(organisations.id, input.organisationId), eq(organisations.type, 'provider'), eq(organisations.status, 'changes_requested')))
          .returning({ id: organisations.id, name: organisations.name, slug: organisations.slug })
        if (!row) throw new TRPCError({ code: 'CONFLICT', message: 'Your account is not waiting for changes any more. Reload the page.' })
        await logActivity(tx, {
          actorUserId: ctx.user.id,
          actorIdentity: 'provider',
          organisationId: input.organisationId,
          action: 'provider.resubmitted',
          targetType: 'organisation',
          targetId: input.organisationId,
          metadata: reply ? { reply } : {},
          ip: ctx.ip,
        })
        return row
      })
      const me = await personOf(ctx.db, ctx.user.id)
      await notifyApprovers(ctx.db, 'admin-provider-updated', { provider: updated.name, slug: updated.slug, applicant: me?.label ?? '', message: reply ?? '' }, { organisationId: updated.id, targetType: 'organisation', targetId: updated.id, action: 'email.approvers_told' }, ctx.user.id)
      return { status: 'pending' as const }
    }),

  // Switch account: logs which identity the person moved to (the page they land on checks access itself).
  switchIdentity: protectedProcedure
    .input(z.object({ to: z.enum(['student', 'provider', 'business', 'admin']), organisationId: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (input.to === 'admin' && !ctx.actor.admin?.active) throw new TRPCError({ code: 'FORBIDDEN' })
      if (input.to !== 'student' && input.to !== 'admin' && !ctx.actor.memberships.some((m) => m.type === input.to && m.organisationId === input.organisationId && m.status === 'active'))
        throw new TRPCError({ code: 'FORBIDDEN' })
      await logActivity(ctx.db, {
        actorUserId: ctx.user.id,
        actorIdentity: input.to,
        organisationId: input.organisationId ?? null,
        action: 'identity.switched',
        targetType: input.to === 'student' || input.to === 'admin' ? 'account' : 'organisation',
        targetId: input.organisationId ?? ctx.user.id,
        metadata: { to: input.to },
        ip: ctx.ip,
      })
      return { ok: true }
    }),

  // A provider's public profile (/providers/[slug]): only an approved (active) provider has one. A provider waiting for review
  // (or asked for changes), rejected, suspended or removed has none, so words our team hasn't checked are never public: null, an
  // ordinary answer (not an error), so the website's saved copy of a profile that has gone is replaced by "not found". The
  // provider sees their own profile in their workspace (provider.profile), not here.
  providerProfile: publicProcedure.input(z.object({ slug: z.string().max(80) })).query(async ({ ctx, input }) => {
    const [org] = await ctx.db.select().from(organisations).where(and(eq(organisations.type, 'provider'), eq(organisations.slug, input.slug)))
    if (!org || org.status !== 'active') return null
    return {
      name: org.name,
      slug: org.slug,
      approved: true,
      since: org.createdAt,
      headline: org.headline ?? '',
      bio: org.bio ?? '',
      city: org.city ?? '',
      socials: org.socials,
      logoUrl: mediaUrl(org.logoPath),
      bookingTerms: org.bookingTerms ?? '',
      cancellationPolicy: org.cancellationPolicy ?? '',
      courses: await loadProviderCourses(ctx.db, org.id),
      faqs: await loadProviderFaqs(ctx.db, org.id),
    }
  }),

  // The public directory of providers (/providers): every approved provider with a live course, A to Z, with its town, headline,
  // logo, how many courses it runs, in which categories and the towns its upcoming dates are in (`towns`, so a search for a
  // town finds the providers that run courses there, not only those based there).
  providerDirectory: publicProcedure.query(async ({ ctx }) => {
    const list = await loadProviderDirectory(ctx.db)
    const rows = await ctx.db.execute<{ slug: string; towns: string[] }>(sql`
      select o.slug, array_agg(distinct v.city order by v.city) towns
      from public.organisations o
      join public.courses c on c.organisation_id = o.id and c.kind = 'provider' and c.status = 'live' and c.is_public and c.listed
      join public.cohorts k on k.course_id = c.id and k.cancelled_at is null and k.bookable and k.starts_on >= current_date and k.method <> all(c.closed_methods)
      join public.venues v on v.id = k.venue_id and coalesce(v.city, '') <> ''
      where o.type = 'provider' and o.status = 'active'
      group by o.slug`)
    const towns = new Map(rows.map((r) => [r.slug, r.towns]))
    return list.map((p) => ({ ...p, towns: towns.get(p.slug) ?? [] }))
  }),
})
