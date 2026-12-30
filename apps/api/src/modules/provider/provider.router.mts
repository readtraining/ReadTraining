import { createTRPCRouter } from '../../trpc/trpc.mjs'
import { providerCoursesRouter } from './courses.mjs'
import { providerEnquiriesRouter } from './enquiries.mjs'
import { providerFaqsRouter } from './faqs.mjs'
import { providerLearnersRouter, providerOrdersRouter } from './orders.mjs'
import { providerRefundsRouter } from './refunds.mjs'
import { providerPerformance } from './performance.mjs'
import { providerPayoutsRouter } from './payouts.mjs'
import { providerPlansRouter } from './plans.mjs'
import { providerProfileRouter } from './profile.mjs'
import { providerCohortsRouter, providerVenuesRouter } from './schedule.mjs'
import { providerTeamRouter, teamInviteRouter } from './team.mjs'
import { providerDisputesRouter } from './disputes.mjs'
import { providerMoneyRouter } from './money.mjs'

// The provider workspace (/provider/*): every procedure takes the provider's organisationId and checks the caller's role in it.
export const providerRouter = createTRPCRouter({
  courses: providerCoursesRouter,
  cohorts: providerCohortsRouter,
  venues: providerVenuesRouter,
  plans: providerPlansRouter,
  profile: providerProfileRouter,
  faqs: providerFaqsRouter,
  team: providerTeamRouter,
  // real orders and learners (M4-35)
  orders: providerOrdersRouter,
  refunds: providerRefundsRouter,
  // the finance roles' Disputes list (M5-21)
  disputes: providerDisputesRouter,
  // the finance roles' money pages: all refunds, transactions, payouts, the next payout (Phase 5; the payout account stays `payouts`)
  money: providerMoneyRouter,
  learners: providerLearnersRouter,
  // team training enquiries (M5-30)
  enquiries: providerEnquiriesRouter,
  // the totals for revenue, enrolments and enquiries over a range of days (M5-34)
  performance: providerPerformance,
  // the payout account: Stripe Connect onboarding (M4-46)
  payouts: providerPayoutsRouter,
  // the invited person's side (/provider/join): signed in, not a member yet
  invites: teamInviteRouter,
})
