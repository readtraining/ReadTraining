import { afterAnswer } from '../../lib/notify.mjs'
import { createTRPCRouter, publicFormProcedure } from '../../trpc/trpc.mjs'
import { afterEnquiry } from './emails.mjs'
import { enquiryInput, sendEnquiry } from './send.mjs'

// Enquiries from the public site (M5-28). `send` answers with the reference the server saved and who will reply: the provider's
// name, or null for Read Training. The provider's own list is provider.enquiries, our team's admin.enquiries.
export const enquiriesRouter = createTRPCRouter({
  send: publicFormProcedure.input(enquiryInput).mutation(async ({ ctx, input }) => {
    const by = ctx.user && (await ctx.loadIdentity()).live ? ctx.user.id : null
    const { id, ref, provider } = await sendEnquiry(ctx.db, input, by, ctx.ip)
    afterAnswer(() => afterEnquiry(ctx.db, id)) // the emails, after the commit: the sender doesn't wait for them
    return { ref, provider }
  }),
})
