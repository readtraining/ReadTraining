import { z } from 'zod'

import { sql } from '@readtraining/db'
import { can, roleMay } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import { createTRPCRouter, orgProcedure } from '../../trpc/trpc.mjs'
import { countNew, enquiryChange, enquiryList, enquiryRef, getEnquiry, listEnquiries, saveEnquiry } from '../enquiries/list.mjs'

// A provider's team training enquiries (M5-30): the ones sent from its own course pages and the ones our team passed to it. Only its
// own: anyone else's, or Read Training's, is not found. Reading is `provider.leads.view`; the status and the private note are
// `provider.leads.manage` (owner, admin, sales), and only they are sent the note. ReadTraining staff working in a provider's pages
// never read these (leads aren't in STAFF_VIEWS); a suspended provider reads only (the shared permission table).
const mine = (organisationId: string) => sql`e.provider_id = ${organisationId}::uuid`

// the private note is for the roles that may work on enquiries, by the member's role, so a suspended provider still reads its own
// (stream 2 review #3); never our staff
const seesNote = (actor: Parameters<typeof can>[0], organisationId: string) => {
  const m = actor?.memberships.find((x) => x.organisationId === organisationId && x.status === 'active' && !x.staff)
  return Boolean(m && roleMay(m.role, 'provider.leads.manage'))
}

export const providerEnquiriesRouter = createTRPCRouter({
  list: orgProcedure('provider.leads.view').input(enquiryList).query(({ ctx, input }) => listEnquiries(ctx.db, mine(input.organisationId), input)),
  // the menu's number
  newCount: orgProcedure('provider.leads.view').query(({ ctx, input }) => countNew(ctx.db, mine(input.organisationId))),
  get: orgProcedure('provider.leads.view')
    .input(z.object({ ref: enquiryRef }))
    .query(({ ctx, input }) => getEnquiry(ctx.db, mine(input.organisationId), input.ref, seesNote(ctx.actor, input.organisationId))),
  update: orgProcedure('provider.leads.manage')
    .input(enquiryChange)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        const saved = await saveEnquiry(tx, mine(input.organisationId), input)
        if (saved) await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'provider', organisationId: input.organisationId, action: 'provider.enquiry_updated', targetType: 'enquiry', targetId: saved.ref, metadata: saved.metadata, ip: ctx.ip })
      })
      return getEnquiry(ctx.db, mine(input.organisationId), input.ref, true)
    }),
})
