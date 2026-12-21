import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { afterAnswer } from '../../lib/notify.mjs'
import { adminProcedure, createTRPCRouter } from '../../trpc/trpc.mjs'
import { afterEnquiry } from '../enquiries/emails.mjs'
import { countNew, enquiryChange, enquiryList, enquiryRef, getEnquiry, listEnquiries, lockEnquiry, saveEnquiry } from '../enquiries/list.mjs'
import { ringProvider } from '../enquiries/send.mjs'

// Read Training's own enquiries (M5-32, C3): the ones about a shared course page (several providers' dates) or no course at all. Our team
// (the `orders.book` switch) answers one, or passes it to a provider, whose it then is: it leaves our list for "Passed to a provider",
// where it is read only, never with the provider's note. An enquiry sent straight to a provider is the provider's, never shown here.
const OURS = sql`e.provider_id is null`
// passed on is read from the log line the pass wrote (indexed by target), so no column has to say it
const PASSED = sql`(e.provider_id is not null and exists (select 1 from public.activity_log l where l.target_type = 'enquiry' and l.target_id = e.ref and l.action = 'admin.enquiry_passed'))`
const BOTH = sql`(${OURS} or ${PASSED})`

type Conn = Pick<typeof Db, 'execute'>
// Who an enquiry can be passed to: for one about a live shared page, the active providers with a live public course on it (the ones the
// page lists); for any other, or when nobody runs that page's course now, any active provider.
async function candidates(db: Conn, courseId: number | null) {
  const on = courseId
    ? await db.execute<{ id: string; name: string; city: string | null }>(sql`
        select o.id, o.name, o.city from public.organisations o where o.type = 'provider' and o.status = 'active' and exists (
          select 1 from public.courses c join public.courses p on p.id = c.parent_id where c.organisation_id = o.id and p.id = ${courseId} and p.status = 'live' and c.status = 'live' and c.is_public and c.listed)
        order by lower(o.name), o.id`)
    : []
  if (on.length) return { onPage: true, providers: [...on] }
  return { onPage: false, providers: [...(await db.execute<{ id: string; name: string; city: string | null }>(sql`select o.id, o.name, o.city from public.organisations o where o.type = 'provider' and o.status = 'active' order by lower(o.name), o.id`))] }
}

// Locks the enquiry, then reads it: a colleague passing it on at this moment has finished by the time we look, and whoever came second
// is told who has it.
async function stillOurs(tx: Conn, ref: string) {
  await tx.execute(sql`select 1 from public.enquiries where ref = ${ref} for update`)
  const [now] = await tx.execute<{ provider: string }>(sql`select o.name provider from public.enquiries e join public.organisations o on o.id = e.provider_id where ${PASSED} and e.ref = ${ref}`)
  if (now) throw new TRPCError({ code: 'CONFLICT', message: `This enquiry was already passed to ${now.provider}.` })
}

export const adminEnquiriesRouter = createTRPCRouter({
  list: adminProcedure('admin.enquiries.view')
    .input(enquiryList.extend({ view: z.enum(['passed']).optional().catch(undefined) }))
    .query(async ({ ctx, input }) => {
      const [list, [all]] = await Promise.all([
        listEnquiries(ctx.db, input.view === 'passed' ? PASSED : OURS, input),
        // "nothing yet" is said only when neither view has any
        ctx.db.execute<{ any: boolean }>(sql`select exists (select 1 from public.enquiries e where ${BOTH}) any`),
      ])
      return { ...list, any: all.any }
    }),
  // the menu's number and the Dashboard's queue: ours, not answered yet
  counts: adminProcedure('admin.enquiries.view').query(async ({ ctx }) => ({ waiting: await countNew(ctx.db, OURS) })),
  get: adminProcedure('admin.enquiries.view')
    .input(z.object({ ref: enquiryRef }))
    .query(async ({ ctx, input }) => {
      const e = await getEnquiry(ctx.db, BOTH, input.ref, true)
      return e.provider ? { ...e, note: null } : e // the provider's note stays the provider's
    }),
  update: adminProcedure('admin.enquiries.manage')
    .input(enquiryChange)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        await stillOurs(tx, input.ref)
        const saved = await saveEnquiry(tx, OURS, input)
        if (saved) await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: null, action: 'admin.enquiry_updated', targetType: 'enquiry', targetId: saved.ref, metadata: saved.metadata, ip: ctx.ip })
      })
      return getEnquiry(ctx.db, OURS, input.ref, true)
    }),
  providers: adminProcedure('admin.enquiries.manage')
    .input(z.object({ ref: enquiryRef }))
    .query(async ({ ctx, input }) => {
      const [e] = await ctx.db.execute<{ course_id: number | null }>(sql`select e.course_id from public.enquiries e where ${OURS} and e.ref = ${input.ref}`)
      if (!e) throw new TRPCError({ code: 'NOT_FOUND', message: 'This enquiry was not found.' })
      return candidates(ctx.db, e.course_id)
    }),
  // Gives it to a provider: theirs from then on, new again for them, without our note (deleted: it was ours, and the log, which can't
  // be changed, never holds one). They get the bell and an email, the person who asked is told who will reply.
  pass: adminProcedure('admin.enquiries.manage')
    .input(z.object({ ref: enquiryRef, providerId: z.string().uuid('Choose a provider.'), seen: z.string().max(40) }))
    .mutation(async ({ ctx, input }) => {
      const done = await ctx.db.transaction(async (tx) => {
        await stillOurs(tx, input.ref)
        const e = await lockEnquiry(tx, OURS, input.ref, input.seen)
        // the provider is held for the save, so one suspended at this moment is decided one way or the other
        const [p] = await tx.execute<{ id: string; name: string }>(sql`select id, name from public.organisations where id = ${input.providerId}::uuid and type = 'provider' and status = 'active' for share`)
        if (!p || !(await candidates(tx, e.course_id)).providers.some((x) => x.id === p.id)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This provider can’t take the enquiry now. Choose another.' })
        const [saved] = await tx.execute<{ people: number | null }>(sql`update public.enquiries set provider_id = ${p.id}::uuid, note = null, status = 'new', updated_at = clock_timestamp() where id = ${e.id}::uuid returning people`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: p.id, action: 'admin.enquiry_passed', targetType: 'enquiry', targetId: e.ref, metadata: { passedTo: p.name }, ip: ctx.ip })
        await ringProvider(tx, p, { ref: e.ref, about: e.about, people: saved.people })
        return { id: e.id, provider: p.name }
      })
      afterAnswer(() => afterEnquiry(ctx.db, done.id))
      return { provider: done.provider }
    }),
})
