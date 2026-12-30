import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { and, courseGuides, courseRevisions, courses, eq, inArray, pricePlans, sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'
import type { AdminAction } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { emailOutbox } from '../../lib/email.mjs'
import { guideProblem, guideSchema, loadGuide } from '../../lib/courseGuide.mjs'
import { notify, ownerOf } from '../../lib/notify.mjs'
import { OWN_REASON_ERROR, ownReasonOk, ownRequestRefused, soleApprover } from '../../lib/soleApprover.mjs'
import { refuseRetired } from '../../lib/retired.mjs'
import { IMAGE_TYPES, MEDIA_PATH } from '../../lib/media.mjs'
import { slugify } from '../../lib/slug.mjs'
import { adminProcedure, createTRPCRouter, limit, refuse } from '../../trpc/trpc.mjs'
import { loadCoursePage, loadListings } from '../catalogue/listings.mjs'
import { includedCourses, includedIds } from '../provider/plans.mjs'
import {
  addCourseImage,
  applyContent,
  bad,
  content,
  courseDetail,
  courseImageUploadUrl,
  courseVersion,
  courseSlug,
  deleteCourse,
  isDated,
  missing,
  notFound,
  placeOn,
  refuseIfChanged,
  refuseLongTitle,
  resolveCatalogue,
  REVIEWED,
  activeTopics,
  seenVersion,
  setCourseImages,
  ukToday,
} from '../provider/courses.mjs'

// Courses for the admin (Milestone 2): the approvals queue (new courses, and changes to live courses), every course in the
// catalogue, and the shared course pages ReadTraining's team writes. Every admin can look; deciding needs the "approve" switch
// and is never done by the person who sent the course or the change; shared pages need the "catalogue" switch and go live when
// published (no approval). Each decision saves the reason (the provider sees it), is logged, and emails the provider's owner.

type Course = typeof courses.$inferSelect
type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
// Where the course is listed follows its subject (placeOn): when a course or a change to it is approved, it goes on
// the shared course page for its subject (or a page of its own when there is none).
async function placeBySubject(tx: Tx, courseId: number) {
  const [c] = await tx.select({ kind: courses.kind, parentId: courses.parentId, subcategoryId: courses.subcategoryId, topicId: courses.topicId }).from(courses).where(eq(courses.id, courseId))
  if (!c || c.kind !== 'provider') return
  const parentId = await placeOn(tx, c)
  if (parentId !== c.parentId) await tx.update(courses).set({ parentId }).where(eq(courses.id, courseId))
}

// The topic is our team's choice, never the provider's (provider.courses create/update don't take one): approving a course, or a
// change to one, whose sub-category has topics in use needs one of them (`topic`), so a course is never listed under the wrong
// topic, or none, by a quick click. A sub-category without topics needs none (and keeps none).
const CHOOSE_TOPIC = 'Choose the topic this course is listed under.'

// The topic choice an approval needs: the topics in use under the sub-category the course will have once approved (a waiting
// change's own, when it moves the course) and the topic it has now (none after such a move), or null when that sub-category has
// none. `ask`: the choice must be made on screen (always for a new course; for a change, only when it has no topic to keep).
async function topicChoice(db: typeof Db, course: Course, change: Record<string, unknown> | null) {
  let subId = course.subcategoryId
  let current = course.topicId
  if (change && typeof change.subcategory === 'string') {
    const [sub] = await db.execute<{ id: string }>(sql`
      select s.id from public.subcategories s join public.categories k on k.id = s.category_id where k.slug = ${String(change.category)} and s.slug = ${change.subcategory}`)
    if (sub?.id !== course.subcategoryId) current = null
    subId = sub?.id ?? null
  }
  const options = await activeTopics(db, subId)
  if (!options.length) return null
  if (!options.some((o) => o.id === current)) current = null
  return { options, current, ask: !change || !current }
}

// Files the course under the topic chosen at approval, under the course's row lock (after a change is applied): one of its
// sub-category's topics in use when it has any (refused without one), none when it has none. Returns the move for the log.
async function fileTopic(tx: Tx, courseId: number, chosen: string | null | undefined, mustChoose: boolean) {
  const [c] = await tx.select({ subcategoryId: courses.subcategoryId, topicId: courses.topicId }).from(courses).where(eq(courses.id, courseId))
  const options = await activeTopics(tx, c.subcategoryId)
  // a change that keeps the course's subject may keep its topic without asking again
  const pick = options.length ? (chosen ?? (mustChoose ? null : c.topicId)) : null
  if (options.length && !options.some((o) => o.id === pick)) throw bad(CHOOSE_TOPIC, 'topic')
  if (pick === c.topicId) return null
  await tx.update(courses).set({ topicId: pick }).where(eq(courses.id, courseId))
  const [from] = c.topicId ? await tx.execute<{ name: string }>(sql`select name from public.topics where id = ${c.topicId}::uuid`) : []
  return { from: from?.name ?? null, to: options.find((o) => o.id === pick)?.name ?? null }
}

type Decision = 'approve' | 'changes' | 'approveChange' | 'rejectChange' | 'pause' | 'resume'

const id = z.number().int().positive()
const iso = (t: string | Date | null) => (t ? new Date(t).toISOString() : null)

const DECISIONS: Record<Decision, { from: Course['status'][]; message: boolean; email: string | null; log: string; messageError?: string }> = {
  approve: { from: ['pending'], message: false, email: 'course-approved', log: 'admin.course_approved' },
  changes: { from: ['pending'], message: true, email: 'course-changes', log: 'admin.course_changes_requested', messageError: 'Enter what the provider needs to change.' },
  approveChange: { from: ['live', 'paused'], message: false, email: 'course-change-approved', log: 'admin.course_change_approved' },
  rejectChange: { from: ['live', 'paused'], message: true, email: 'course-change-rejected', log: 'admin.course_change_rejected', messageError: 'Enter why the change is not approved.' },
  pause: { from: ['live'], message: true, email: 'course-paused', log: 'admin.course_paused', messageError: 'Enter why the course is paused. The provider sees it.' },
  resume: { from: ['paused'], message: false, email: 'course-resumed', log: 'admin.course_resumed' },
}

const CHANGED_SINCE = 'The provider changed this since you opened it. Reload the page to see the latest version.'
const PROVIDER_PAUSED = 'The provider paused this course themselves, so they put it back live from their workspace.'
// when the course (or its change) is no longer waiting: another admin may have decided on it, or the provider withdrawn it
const DECIDED_OR_CHANGED = 'This has just been decided or changed. Reload the page to see where it stands.'
// a course that was waiting is a draft again: the provider took it back (the gear's "Withdraw from review", or an edit)
const WITHDRAWN = 'The provider withdrew this course from review.'
// the course is gone: its provider deleted it (with any change that was waiting), or it never existed
async function goneError(db: Pick<typeof Db, 'execute'>, courseId: number) {
  const [deleted] = await db.execute<{ one: number }>(sql`select 1 one from public.activity_log where action = 'course.deleted' and target_type = 'course' and target_id = ${String(courseId)} limit 1`)
  return deleted ? new TRPCError({ code: 'CONFLICT', message: 'The provider deleted this course, so there is nothing to decide.' }) : notFound()
}
// `seen` is when the version on the admin's screen was sent; anything else (or nothing) is not that version
const notSeen = (seen: string | undefined, sentAt: Date | string | null) => !seen || !sentAt || new Date(seen).getTime() !== new Date(sentAt).getTime()

async function findCourse(db: typeof Db, courseId: number) {
  const [c] = await db.select().from(courses).where(eq(courses.id, courseId))
  if (!c) throw notFound()
  return c
}
// the fields that file a page in the catalogue (a retired entry must never hold a live page)
const PLACEMENT = ['category', 'subcategory', 'topic', 'method', 'level']

async function sharedPage(db: typeof Db, courseId: number) {
  const c = await findCourse(db, courseId)
  if (c.kind !== 'shared') throw notFound()
  return c
}

const logFor = (ctx: { user: { id: string }; ip: string | null }, course: Course, action: string, metadata: Record<string, unknown> = {}) => (tx: Parameters<typeof logActivity>[0]) =>
  logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: course.organisationId, action, targetType: 'course', targetId: String(course.id), metadata, ip: ctx.ip })

// The provider's owner, emailed about a decision once it is saved (lib/notify.mts). Nothing here can fail the decision: an email
// that can't be sent (or an owner who can't be looked up) only comes back as false, and the answer says so.
async function emailOwner(db: typeof Db, course: { id: number; title: string; organisationId: string | null }, key: string, message: string | null, vars: Record<string, string> = {}, action = 'email.course_decision_sent') {
  if (!course.organisationId) return false
  try {
    const { to, provider } = await ownerOf(db, course.organisationId)
    return await notify(db, key, to, { provider, course: course.title, courseId: String(course.id), message: message ?? '', ...vars }, { organisationId: course.organisationId, targetType: 'course', targetId: String(course.id), action })
  } catch (error) {
    console.error(`email ${key}: could not find the provider's owner`, error instanceof Error ? error.message : error)
    return false
  }
}

// A course's web address is made from its title when it is created, so a draft first called "test course" would keep
// /course/test-course. The first time it goes live (approved, or a shared page published) the address is made again from the
// title it has then; once a course has been live its address never changes, so links and search results keep working. An
// address already made from this title (the same words, perhaps with -2 after them) is kept as it is.
async function firstLiveSlug(tx: Tx, course: { slug: string; title: string; publishedAt: Date | null }) {
  if (course.publishedAt) return course.slug
  const words = slugify(course.title, 'course')
  const base = /^\d+$/.test(words) ? `course-${words}` : words // as courseSlug (modules/provider/courses.mts) makes it
  if (course.slug === base || (course.slug.startsWith(`${base}-`) && /^\d+$/.test(course.slug.slice(base.length + 1)))) return course.slug
  return courseSlug(tx, course.title)
}

// The catalogue entries a waiting change would move the course to (by the slugs it holds) that are retired in Catalogue settings,
// as "Name (category)". Checked before the change is applied, so the admin is told which ones instead of the provider's "choose
// from the list".
async function retiredInChange(tx: Tx, change: Record<string, unknown>) {
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const [cat, sub, topic, level] = [text(change.category), text(change.subcategory), text(change.topic), text(change.level)]
  const rows = await tx.execute<{ word: string; name: string }>(sql`
    select 'category' word, k.name from public.categories k where k.slug = ${cat} and not k.active
    union all
    select 'sub-category', s.name from public.subcategories s join public.categories k on k.id = s.category_id where k.slug = ${cat} and s.slug = ${sub} and not s.active
    union all
    select 'topic', t.name from public.topics t join public.subcategories s on s.id = t.subcategory_id join public.categories k on k.id = s.category_id
      where k.slug = ${cat} and s.slug = ${sub} and t.slug = ${topic} and not t.active
    union all
    select 'level', l.name from public.course_levels l where l.slug = ${level} and not l.active`)
  return rows.map((r) => `${r.name} (${r.word})`)
}
const andList = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0])

// a waiting change shown against the live version, field by field, in the editor's shape (catalogue places as slugs)
// What learners will pay, for the admin to check before approving: the self-paced option's price or price plan, and each upcoming
// date's price (Flat: its own, with any was-price; Tiered: its plan's cheapest package), and every plan used, with all its packages.
async function pricingView(db: typeof Db, course: { id: number; kind: string; methods: string[]; closedMethods: string[]; planId: string | null; pricePence: number | null; firstAidPence: number | null }) {
  if (course.kind !== 'provider') return null
  const selfPaced = course.methods.includes('self-paced')
  const dates =
    !course.methods.some(isDated)
      ? []
      : await db.execute<{ id: string; method: string; starts_on: string; ends_on: string; price_pence: number; was_price_pence: number | null; plan_id: string | null; bookable: boolean; venue: string | null; city: string | null; postcode: string | null }>(sql`
          select k.id, k.method, k.starts_on::text, k.ends_on::text, k.price_pence, k.was_price_pence, k.plan_id, k.bookable, v.name venue, v.city, v.postcode
          from public.cohorts k left join public.venues v on v.id = k.venue_id
          where k.course_id = ${course.id} and k.cancelled_at is null and k.ends_on >= ${ukToday()}::date order by k.starts_on`)
  const planIds = [...new Set([selfPaced ? course.planId : null, ...dates.map((k) => k.plan_id)].filter((x): x is string => Boolean(x)))]
  const plans = planIds.length ? await db.select({ id: pricePlans.id, name: pricePlans.name, tiers: pricePlans.tiers, archivedAt: pricePlans.archivedAt }).from(pricePlans).where(inArray(pricePlans.id, planIds)) : []
  // a plan is the provider's, shared by its courses: editing it reaches every date still to run on it and every course using it
  const used = planIds.length
    ? await db.execute<{ id: string; dates: number; courses: number }>(sql`
        select p.id,
               (select count(*)::int from public.cohorts k where k.plan_id = p.id and k.cancelled_at is null and k.ends_on >= ${ukToday()}::date) dates,
               (select count(*)::int from (select k.course_id from public.cohorts k where k.plan_id = p.id and k.cancelled_at is null and k.ends_on >= ${ukToday()}::date
                                           union select c.id from public.courses c where c.plan_id = p.id) s) courses
        from public.price_plans p where p.id in (${sql.join(planIds.map((x) => sql`${x}::uuid`), sql`, `)})`)
    : []
  const usedBy = new Map(used.map((u) => [u.id, { dates: u.dates, courses: u.courses }]))
  // the courses the packages include (any status: our team sees what the provider chose)
  const included = await includedCourses(db, includedIds(plans.map((x) => x.tiers)))
  return {
    courseNames: Object.fromEntries([...included].map(([id, c]) => [id, { name: c.name, firstAid: c.firstAid }])),
    selfPaced: selfPaced ? { pricePence: course.pricePence, planId: course.planId, closed: course.closedMethods.includes('self-paced') } : null,
    // the ways it is taught on dates (classroom, live online), each shown with its own dates, even when it has none yet
    dated: course.methods.filter(isDated),
    // the provider's first aid price per learner who needs it (an SIA classroom course; decided 14 Dec 2026). Their own price: read only
    firstAidPence: course.methods.includes('classroom') ? course.firstAidPence : null,
    dates: dates.map((k) => ({ id: k.id, method: k.method, startsOn: k.starts_on, endsOn: k.ends_on, pricePence: k.price_pence, wasPricePence: k.was_price_pence, planId: k.plan_id, bookable: k.bookable, optionClosed: course.closedMethods.includes(k.method), place: k.venue ? [k.venue, k.city, k.postcode].filter(Boolean).join(', ') : null })),
    plans: plans.map((x) => ({ id: x.id, name: x.name, tiers: x.tiers, archived: Boolean(x.archivedAt), used: usedBy.get(x.id) ?? { dates: 0, courses: 0 } })),
  }
}

async function changeView(db: typeof Db, detail: Awaited<ReturnType<typeof courseDetail>>) {
  const proposed = (detail.pendingChanges?.content ?? null) as Record<string, unknown> | null
  if (!proposed) return null
  const fields = (REVIEWED as readonly string[]).filter((k) => proposed[k] !== undefined && JSON.stringify(proposed[k]) !== JSON.stringify((detail as Record<string, unknown>)[k] ?? (Array.isArray(proposed[k]) ? [] : null)))
  return { since: detail.pendingChanges!.since, fields: fields.map((k) => ({ key: k, now: (detail as Record<string, unknown>)[k] ?? null, proposed: proposed[k] })) }
}

// Who asked for a decision (so they don't decide on it themselves): for a new course, whoever created it, whoever last sent it and
// whoever changed it while it was waiting since then; for a change to a live course, everyone who worked on that change (since the
// course's last decided change).
async function requesters(db: typeof Db, course: Course): Promise<{ course: Set<string>; change: Set<string> }> {
  const [sent] = await db.execute<{ actor: string | null }>(sql`
    select actor_user_id actor from public.activity_log where action = 'course.submitted' and target_type = 'course' and target_id = ${String(course.id)} order by at desc limit 1`)
  const inReview = await db.execute<{ actor: string }>(sql`
    select distinct actor_user_id actor from public.activity_log
    where action = 'course.edited_in_review' and target_type = 'course' and target_id = ${String(course.id)} and actor_user_id is not null
      and at > coalesce((select max(at) from public.activity_log where action = 'course.submitted' and target_type = 'course' and target_id = ${String(course.id)}), 'epoch'::timestamptz)`)
  const editors = await db.execute<{ actor: string }>(sql`
    select distinct actor_user_id actor from public.activity_log
    where action = 'course.change_submitted' and target_type = 'course' and target_id = ${String(course.id)} and actor_user_id is not null
      and at > coalesce((select max(decided_at) from public.course_revisions r where r.course_id = ${course.id} and r.status <> 'pending'), 'epoch'::timestamptz)`)
  return {
    course: new Set([course.createdBy, sent?.actor, ...inReview.map((e) => e.actor)].filter((x): x is string => Boolean(x))),
    change: new Set(editors.map((e) => e.actor)),
  }
}

// Who put the course on its current pause (our team's latest pause): an admin who paused their own course puts it back live
// themselves; one another admin paused waits for another admin.
async function pausedBy(db: typeof Db, courseId: number): Promise<string | null> {
  const [p] = await db.execute<{ actor: string | null }>(sql`
    select actor_user_id actor from public.activity_log where action = 'admin.course_paused' and target_type = 'course' and target_id = ${String(courseId)} order by at desc limit 1`)
  return p?.actor ?? null
}

// A provider's draft isn't shown to our team (not listed, and its page is "not found"): it is their unfinished work until they
// send it for approval.
function notProviderDraft<T extends { kind: string; status: string }>(course: T): T {
  if (course.kind === 'provider' && course.status === 'draft') throw new TRPCError({ code: 'NOT_FOUND' })
  return course
}

export const adminCoursesRouter = createTRPCRouter({
  // How many are waiting (the menu badge and the dashboard), and how many courses there are in each state.
  counts: adminProcedure('admin.courses.view').query(async ({ ctx }) => {
    const [r] = await ctx.db.execute<{ waiting: number; overdue: number; changes: number; live: number; paused: number; draft: number; shared: number }>(sql`
      select (select count(*)::int from public.courses where status = 'pending') + (select count(*)::int from public.course_revisions where status = 'pending') waiting,
             (select count(*)::int from public.courses c where c.status = 'pending' and coalesce((select max(l.at) from public.activity_log l where l.action = 'course.submitted' and l.target_type = 'course' and l.target_id = c.id::text), c.submitted_at) < now() - interval '2 days')
               + (select count(*)::int from public.course_revisions where status = 'pending' and submitted_at < now() - interval '2 days') overdue,
             count(*) filter (where status = 'changes' and kind = 'provider')::int changes, count(*) filter (where status = 'live')::int live,
             count(*) filter (where status = 'paused')::int paused, count(*) filter (where status = 'draft' and kind = 'shared')::int draft, count(*) filter (where kind = 'shared')::int shared
      from public.courses`)
    return r
  }),

  // The approvals queue. Waiting: new courses and changes to live courses, oldest first so nothing waits silently. Changes asked:
  // courses sent back to their provider. Decided: the latest 100 decisions.
  queue: adminProcedure('admin.courses.view')
    .input(z.object({ tab: z.enum(['waiting', 'changes', 'decided']) }))
    .query(async ({ ctx, input }) => {
      // `at`: the version the admin decides on (a course's sent time moves on when the provider changes it while it waits: `seen`);
      // `sent`: when it was sent, which keeps its place in the queue (waiting, oldest first) while the provider improves it
      type Row = { course_id: number; title: string; type: 'new' | 'change'; at: string; sent?: string; note: string | null; outcome: string | null; provider: string | null; provider_status: string | null; method: string | null; methods: string[]; closed_methods: string[]; parent: string | null; requester: string | null }
      const base = sql`(select name from public.organisations o where o.id = c.organisation_id) provider, (select status from public.organisations o where o.id = c.organisation_id) provider_status, c.method, c.methods, c.closed_methods, (select p.title from public.courses p where p.id = c.parent_id) parent`
      const rows =
        input.tab === 'waiting'
          ? await ctx.db.execute<Row>(sql`
              select * from (
                select c.id course_id, c.title, 'new' as type, c.submitted_at at, coalesce((select max(l.at) from public.activity_log l where l.action = 'course.submitted' and l.target_type = 'course' and l.target_id = c.id::text), c.submitted_at) sent, null as note, null as outcome, ${base},
                       case when c.created_by = ${ctx.user.id}::uuid or (select l.actor_user_id from public.activity_log l where l.action = 'course.submitted' and l.target_type = 'course' and l.target_id = c.id::text order by l.at desc limit 1) = ${ctx.user.id}::uuid
                              or exists (select 1 from public.activity_log e where e.action = 'course.edited_in_review' and e.target_type = 'course' and e.target_id = c.id::text and e.actor_user_id = ${ctx.user.id}::uuid
                                           and e.at > coalesce((select max(l.at) from public.activity_log l where l.action = 'course.submitted' and l.target_type = 'course' and l.target_id = c.id::text), 'epoch'::timestamptz))
                         then ${ctx.user.id}::uuid end requester
                from public.courses c where c.status = 'pending'
                union all
                select c.id, c.title, 'change', r.submitted_at, r.submitted_at, null, null, ${base},
                       case when exists (select 1 from public.activity_log l where l.action = 'course.change_submitted' and l.target_type = 'course' and l.target_id = c.id::text and l.actor_user_id = ${ctx.user.id}::uuid
                         and l.at > coalesce((select max(x.decided_at) from public.course_revisions x where x.course_id = c.id and x.status <> 'pending'), 'epoch'::timestamptz)) then ${ctx.user.id}::uuid end
                from public.course_revisions r join public.courses c on c.id = r.course_id where r.status = 'pending'
              ) q order by sent asc`)
          : input.tab === 'changes'
            ? await ctx.db.execute<Row>(sql`select c.id course_id, c.title, 'new' as type, c.decided_at at, c.status_note note, 'changes' as outcome, ${base} from public.courses c where c.status = 'changes' and c.kind = 'provider' order by c.decided_at desc nulls last`)
            : await ctx.db.execute<Row>(sql`
                select * from (
                  select c.id course_id, c.title, 'new' as type, c.decided_at at, null as note, 'approved' as outcome, ${base} from public.courses c where c.kind = 'provider' and c.status in ('live', 'paused') and c.decided_at is not null
                  union all
                  select c.id, c.title, 'change', r.decided_at, r.note, r.status::text, ${base} from public.course_revisions r join public.courses c on c.id = r.course_id where r.status <> 'pending'
                ) q order by at desc nulls last limit 100`)
      // own: the admin asked for it themselves; soleApprover: they may still decide it, with a reason (lib/soleApprover.mts)
      const sole = rows.some((r) => r.requester === ctx.user.id) && (await soleApprover(ctx.db, ctx.actor, ctx.user.id, 'admin.approvals.decide'))
      // the super admin decides their own courses like anyone else's (decided 11 Dec 2026), so they aren't marked as their own here
      const superAdmin = ctx.actor.admin?.isSuper === true
      // the topic each waiting one needs chosen when it is approved (topicChoice), so the list's Approve asks for it
      const choices = input.tab !== 'waiting' ? [] : await Promise.all(rows.map(async (r) => {
        const [course] = await ctx.db.select().from(courses).where(eq(courses.id, r.course_id))
        const [rev] = r.type === 'change' ? await ctx.db.select({ content: courseRevisions.content }).from(courseRevisions).where(and(eq(courseRevisions.courseId, r.course_id), eq(courseRevisions.status, 'pending'))) : []
        return course ? topicChoice(ctx.db, course, (rev?.content as Record<string, unknown> | undefined) ?? null) : null
      }))
      return rows.map((r, n) => ({ topicChoice: choices[n] ?? null, courseId: r.course_id, title: r.title, type: r.type, at: iso(r.at), sent: iso(r.sent ?? r.at), note: r.note, outcome: r.outcome, provider: r.provider, providerStatus: r.provider_status, method: r.method, methods: r.methods, closedMethods: r.closed_methods, parent: r.parent, own: r.requester === ctx.user.id && !superAdmin, soleApprover: r.requester === ctx.user.id && sole }))
    }),

  // Every course, newest change first: shared pages and providers' courses, with search and filters.
  // Every live course, for the admin's pickers: a staff booking (a provider's own course), a coupon's courses and the home page's
  // featured courses (`listed`: it has its own place in the public listings). `fromPence`: the lowest price of a bookable
  // upcoming date, or the self-paced price (of a learning option still taking bookings).
  options: adminProcedure('admin.courses.pick').query(async ({ ctx }) => {
    const [rows, listed] = await Promise.all([
      ctx.db.execute<{ id: number; title: string; kind: 'shared' | 'provider'; provider_id: string | null; provider: string | null; parent: string | null; from_pence: number | null }>(sql`
        select c.id, c.title, c.kind, c.organisation_id provider_id, o.name provider, (select p.title from public.courses p where p.id = c.parent_id) parent,
               least(case when 'self-paced' = any(c.methods) and 'self-paced' <> all(c.closed_methods) then c.price_pence end, (select min(k.price_pence) from public.cohorts k where k.course_id = c.id and k.cancelled_at is null and k.bookable and k.starts_on >= current_date and k.method <> all(c.closed_methods))) from_pence
        from public.courses c left join public.organisations o on o.id = c.organisation_id
        where c.status = 'live' and (c.kind = 'shared' or o.status = 'active')
        order by c.title, o.name`),
      loadListings(ctx.db),
    ])
    const ids = new Set(listed.map((l) => l.id))
    return rows.map((r) => ({ id: r.id, title: r.title, kind: r.kind, providerId: r.provider_id, provider: r.provider, parent: r.parent, fromPence: r.from_pence, listed: ids.has(r.id) }))
  }),
  list: adminProcedure('admin.courses.view')
    .input(z.object({ kind: z.enum(['all', 'shared', 'provider']).default('all'), status: z.enum(['all', 'draft', 'pending', 'changes', 'live', 'paused']).default('all'), q: z.string().trim().max(80).optional() }))
    .query(async ({ ctx, input }) => {
      // a provider's draft is their unfinished work: our team sees it once it is sent for approval (our own draft shared
      // pages are listed)
      const where = [sql`not (c.kind = 'provider' and c.status = 'draft')`]
      if (input.kind !== 'all') where.push(sql`c.kind = ${input.kind}`)
      if (input.status !== 'all') where.push(sql`c.status = ${input.status}`)
      if (input.q) {
        const like = `%${input.q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`
        where.push(sql`(c.title ilike ${like} or c.slug ilike ${like} or c.id::text = ${input.q} or exists (select 1 from public.organisations o where o.id = c.organisation_id and o.name ilike ${like}))`)
      }
      const rows = await ctx.db.execute<{ id: number; title: string; slug: string; kind: string; status: string; method: string | null; methods: string[]; closed_methods: string[]; updated_at: string; provider: string | null; parent: string | null; upcoming: number; from_pence: number | null; providers: number; pending_change: boolean }>(sql`
        select c.id, c.title, c.slug, c.kind, c.status, c.method, c.methods, c.closed_methods, c.updated_at,
               (select name from public.organisations o where o.id = c.organisation_id) provider,
               (select p.title from public.courses p where p.id = c.parent_id) parent,
               (select count(*)::int from public.cohorts k where k.cancelled_at is null and k.ends_on >= current_date and (k.course_id = c.id or k.course_id in (select x.id from public.courses x where x.parent_id = c.id and x.status = 'live'))) upcoming,
               least(case when 'self-paced' = any(c.methods) then c.price_pence end, (select min(k.price_pence) from public.cohorts k where k.cancelled_at is null and k.ends_on >= current_date and (k.course_id = c.id or k.course_id in (select x.id from public.courses x where x.parent_id = c.id and x.status = 'live')))) from_pence,
               (select count(*)::int from public.courses x where x.parent_id = c.id and x.status = 'live') providers,
               exists (select 1 from public.course_revisions r where r.course_id = c.id and r.status = 'pending') pending_change
        from public.courses c where ${sql.join(where, sql` and `)}
        order by c.updated_at desc limit 300`)
      return rows.map((r) => ({ id: r.id, title: r.title, slug: r.slug, kind: r.kind, status: r.status, method: r.method, methods: r.methods, closedMethods: r.closed_methods, updatedAt: iso(r.updated_at), provider: r.provider, parent: r.parent, upcoming: r.upcoming, fromPence: r.from_pence, providers: r.providers, pendingChange: r.pending_change }))
    }),

  // A course as visitors will see it (Preview), whatever its status: a shared page with its live providers' dates; a provider's
  // course with its own dates and, when a change is waiting for approval, that change shown as if approved (as the provider's
  // own Preview shows it), so the admin can check it before deciding.
  preview: adminProcedure('admin.courses.view')
    .input(z.object({ courseId: id }))
    .query(async ({ ctx, input }) => {
      const course = notProviderDraft(await findCourse(ctx.db, input.courseId))
      const [rev] = course.kind === 'provider' ? await ctx.db.select({ content: courseRevisions.content }).from(courseRevisions).where(and(eq(courseRevisions.courseId, course.id), eq(courseRevisions.status, 'pending'))) : []
      return loadCoursePage(ctx.db, '', { id: course.id, pending: (rev?.content as Record<string, unknown> | undefined) ?? null })
    }),

  // One course as the editor shows it, with its provider, a waiting change field by field, and (for a shared page) the
  // providers' courses listed on it.
  get: adminProcedure('admin.courses.view')
    .input(z.object({ courseId: id }))
    .query(async ({ ctx, input }) => {
      const course = notProviderDraft(await findCourse(ctx.db, input.courseId))
      const detail = await courseDetail(ctx.db, course)
      const [provider] = course.organisationId
        ? await ctx.db.execute<{ id: string; name: string; slug: string; status: string }>(sql`select id, name, slug, status from public.organisations where id = ${course.organisationId}::uuid`)
        : []
      const children =
        course.kind === 'shared'
          ? // each provider course on the page with what learners see of it there: its learning options, its dates still to run,
            // the next one, and its lowest price open to booking (a date taking bookings, or the self-paced option's price)
            await ctx.db.execute<{ id: number; title: string; status: string; provider: string; method: string | null; methods: string[]; closed_methods: string[]; upcoming: number; next_on: string | null; from_pence: number | null }>(sql`
              select c.id, c.title, c.status, o.name provider, c.method, c.methods, c.closed_methods,
                     (select count(*)::int from public.cohorts k where k.course_id = c.id and k.cancelled_at is null and k.ends_on >= current_date) upcoming,
                     (select min(k.starts_on)::text from public.cohorts k where k.course_id = c.id and k.cancelled_at is null and k.starts_on >= current_date) next_on,
                     least(
                       (select min(k.price_pence) from public.cohorts k where k.course_id = c.id and k.cancelled_at is null and k.bookable
                          and k.starts_on > current_date and not (k.method = any(c.closed_methods))),
                       case when 'self-paced' = any(c.methods) and not ('self-paced' = any(c.closed_methods)) then c.price_pence end
                     )::int from_pence
              from public.courses c join public.organisations o on o.id = c.organisation_id where c.parent_id = ${course.id} and c.status <> 'draft' order by o.name, c.title`)
          : []
      const asked = await requesters(ctx.db, course)
      const ownCourse = asked.course.has(ctx.user.id)
      const ownChange = Boolean(detail.pendingChanges) && asked.change.has(ctx.user.id)
      const pausedByYou = ownCourse && course.status === 'paused' && Boolean(course.statusNote) && (await pausedBy(ctx.db, course.id)) === ctx.user.id
      return {
        ...detail,
        provider: provider ?? null,
        children: children.map((x) => ({ id: x.id, title: x.title, status: x.status, provider: x.provider, method: x.method, methods: x.methods, closedMethods: x.closed_methods, upcoming: x.upcoming, nextOn: x.next_on, fromPence: x.from_pence })),
        // a shared page's guide (its Course guide step), or null
        guide: course.kind === 'shared' ? await loadGuide(ctx.db, course.id) : null,
        change: await changeView(ctx.db, detail),
        // the topic to choose when approving the course or its waiting change (topicChoice); null when there is nothing to choose
        topicChoice: course.status === 'pending' || detail.pendingChanges ? await topicChoice(ctx.db, course, course.status === 'pending' ? null : ((detail.pendingChanges?.content ?? null) as Record<string, unknown> | null)) : null,
        pricing: await pricingView(ctx.db, course),
        // the admin sent the course (ownCourse) or its waiting change (ownChange) themselves: they decide only as the sole approver,
        // except pausing it, and putting it back live when they paused it (pausedByYou); never the super admin, who decides their own
        // like anyone else's (decided 11 Dec 2026; still logged as their own request)
        ownCourse: ownCourse && !ctx.actor.admin?.isSuper,
        ownChange: ownChange && !ctx.actor.admin?.isSuper,
        pausedByYou,
        soleApprover: (ownCourse || ownChange) && (await soleApprover(ctx.db, ctx.actor, ctx.user.id, 'admin.approvals.decide')),
      }
    }),

  // A decision on a provider's course: approve it, ask for changes, approve or turn down a change to a live course, pause a live
  // course or put it back. The person who sent the course or the change can't decide on it, except pausing their own course (taking
  // it down needs no second look: as the provider they could pause it too) and putting back live one they paused themselves.
  decide: adminProcedure('admin.panel.open')
    .input(z.object({ courseId: id, decision: z.enum(['approve', 'changes', 'approveChange', 'rejectChange', 'pause', 'resume']), message: z.string().trim().max(2000).optional(), ownReason: z.string().trim().max(500).optional(), seen: z.string().datetime().optional(), topic: z.string().uuid().nullable().optional() }))
    .mutation(async ({ ctx, input, path }) => {
      const rule = DECISIONS[input.decision]
      const [course] = await ctx.db.select().from(courses).where(eq(courses.id, input.courseId))
      if (!course) throw await goneError(ctx.db, input.courseId)
      if (course.kind !== 'provider') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Shared course pages are published from the catalogue, not approved.' })
      const isChange = input.decision === 'approveChange' || input.decision === 'rejectChange'
      const [revision] = isChange ? await ctx.db.select().from(courseRevisions).where(and(eq(courseRevisions.courseId, course.id), eq(courseRevisions.status, 'pending'))) : []
      const action: AdminAction = 'admin.approvals.decide'
      // their own course or change (they created it, sent it, or worked on the change): only as the sole approver, with a reason
      // (lib/soleApprover.mts); the super admin at any time, no reason asked (decided 11 Dec 2026), still logged as their own request
      const asked = await requesters(ctx.db, course)
      const selfServe = input.decision === 'pause' || (input.decision === 'resume' && (await pausedBy(ctx.db, course.id)) === ctx.user.id)
      const own = !selfServe && (isChange ? asked.change : asked.course).has(ctx.user.id)
      const superOwn = own && ctx.actor.admin?.isSuper === true
      if (own && !superOwn ? !(await soleApprover(ctx.db, ctx.actor, ctx.user.id, action)) : !can(ctx.actor, action)) {
        // logged as refused either way; an admin who may approve but sent this themselves is told why (a sole approver may have lost
        // the exception since the page loaded: another admin can approve now)
        const why = own && can(ctx.actor, action) ? new TRPCError({ code: 'FORBIDDEN', message: ownRequestRefused(ctx.actor) }) : null
        await refuse(ctx, action, course.organisationId, path).catch((error) => {
          throw why ?? error
        })
      }
      // decided on the version the admin saw (`seen`: when that version was sent): a new course sent again, or a change edited, since
      // the admin opened it is refused. Checked again under the row lock below, for an edit landing at the same moment.
      const onWaiting = input.decision === 'approve' || input.decision === 'changes'
      if (onWaiting && course.status === 'draft') throw new TRPCError({ code: 'CONFLICT', message: WITHDRAWN })
      if (isChange && revision && notSeen(input.seen, revision.submittedAt)) throw new TRPCError({ code: 'CONFLICT', message: CHANGED_SINCE })
      if (onWaiting && notSeen(input.seen, course.submittedAt)) throw new TRPCError({ code: 'CONFLICT', message: CHANGED_SINCE })
      if (own && !superOwn && !ownReasonOk(input.ownReason)) throw bad(OWN_REASON_ERROR, 'ownReason')
      if (!rule.from.includes(course.status) || (isChange && !revision)) throw new TRPCError({ code: 'CONFLICT', message: 'This course has changed since you opened it. Reload the page to see it.' })
      const message = input.message?.trim() || null
      if (rule.message && !message) throw bad(rule.messageError!, 'message')
      // a course only goes live complete: it stays complete while it waits (provider.courses update), but its dates may have passed
      if (input.decision === 'approve') {
        const gaps = await missing(ctx.db, course)
        if (gaps.length) throw new TRPCError({ code: 'CONFLICT', message: `This course is missing ${gaps.join(', ')}. Ask the provider for changes.` })
      }
      if (input.decision === 'approve' || input.decision === 'resume') {
        const [o] = await ctx.db.execute<{ status: string }>(sql`select status from public.organisations where id = ${course.organisationId}::uuid`)
        if (o?.status !== 'active') throw new TRPCError({ code: 'CONFLICT', message: 'This provider isn’t approved yet (or is suspended). Decide on the provider first, on the Providers page.' })
      }
      // our team puts back live only what our team paused (it has their reason); a course the provider paused goes back live from
      // their workspace. Checked again under the row lock below.
      if (input.decision === 'resume' && !course.statusNote) throw new TRPCError({ code: 'CONFLICT', message: PROVIDER_PAUSED })
      const now = new Date()
      const done = await ctx.db.transaction(async (tx) => {
        // the provider's edits lock this row too (lockStatus in modules/provider/courses.mts): whichever comes second sees the other
        const [locked] = await tx.select().from(courses).where(eq(courses.id, course.id)).for('update')
        if (!locked) throw await goneError(tx, course.id)
        if (onWaiting && locked.status === 'draft') throw new TRPCError({ code: 'CONFLICT', message: WITHDRAWN })
        if (!rule.from.includes(locked.status)) throw new TRPCError({ code: 'CONFLICT', message: DECIDED_OR_CHANGED })
        if (onWaiting && notSeen(input.seen, locked.submittedAt)) throw new TRPCError({ code: 'CONFLICT', message: CHANGED_SINCE })
        if (input.decision === 'resume' && !locked.statusNote) throw new TRPCError({ code: 'CONFLICT', message: PROVIDER_PAUSED })
        // again under the lock: a date cancelled or turned off at the same moment (each locks this row first) is seen here
        if (input.decision === 'approve') {
          const gaps = await missing(tx, locked)
          if (gaps.length) throw new TRPCError({ code: 'CONFLICT', message: `This course is missing ${gaps.join(', ')}. Ask the provider for changes.` })
        }
        if (isChange) {
          const [rev] = await tx.select({ status: courseRevisions.status, submittedAt: courseRevisions.submittedAt }).from(courseRevisions).where(eq(courseRevisions.id, revision.id))
          if (rev?.status !== 'pending') throw new TRPCError({ code: 'CONFLICT', message: DECIDED_OR_CHANGED })
          if (notSeen(input.seen, rev.submittedAt)) throw new TRPCError({ code: 'CONFLICT', message: CHANGED_SINCE })
        }
        // the first time a course goes live its address is made again from its title (firstLiveSlug); the log records a new one
        const slug = input.decision === 'approve' ? await firstLiveSlug(tx, locked) : locked.slug
        if (input.decision === 'approve') await tx.update(courses).set({ status: 'live', statusNote: null, decidedAt: now, decidedBy: ctx.user.id, publishedAt: locked.publishedAt ?? now, slug, updatedAt: now }).where(eq(courses.id, course.id))
        if (input.decision === 'changes') await tx.update(courses).set({ status: 'changes', statusNote: message, decidedAt: now, decidedBy: ctx.user.id, updatedAt: now }).where(eq(courses.id, course.id))
        if (input.decision === 'pause') await tx.update(courses).set({ status: 'paused', statusNote: message, updatedAt: now }).where(eq(courses.id, course.id))
        if (input.decision === 'resume') await tx.update(courses).set({ status: 'live', statusNote: null, updatedAt: now }).where(eq(courses.id, course.id))
        if (input.decision === 'approveChange') {
          const change = revision.content as Record<string, unknown>
          // a change into a category, sub-category, topic or level retired since it was sent: said in the admin's words (applying it
          // would only say "choose from the list", the provider's words)
          const retired = await retiredInChange(tx, change)
          const one = retired.length === 1
          if (retired.length) throw new TRPCError({ code: 'CONFLICT', message: `This change moves the course to ${andList(retired)}, which ${one ? 'is' : 'are'} retired in Catalogue settings. Restore ${one ? 'it' : 'them'} there, or turn the change down.` })
          const before = await missing(tx, locked)
          await applyContent(tx, course.id, change)
          await tx.update(courseRevisions).set({ status: 'approved', decidedAt: now, decidedBy: ctx.user.id }).where(eq(courseRevisions.id, revision.id))
          // a published course stays complete: a change that takes away something required (the syllabus, the description…) is
          // refused, naming what the course would be missing
          const [applied] = await tx.select().from(courses).where(eq(courses.id, course.id))
          const lost = (await missing(tx, applied)).filter((gap) => !before.includes(gap))
          if (lost.length) throw new TRPCError({ code: 'CONFLICT', message: `With this change the course would be missing ${andList(lost)}. Turn the change down and say what to add.` })
        }
        // the topic, chosen by the approver (a new course always; a change keeps the course's own when it still fits)
        const topicMoved = input.decision === 'approve' || input.decision === 'approveChange' ? await fileTopic(tx, course.id, input.topic, input.decision === 'approve') : null
        // never live under a retired category, method or level (a change may move it into one retired since it was sent)
        if (input.decision === 'approve' || input.decision === 'resume' || (input.decision === 'approveChange' && locked.status === 'live')) await refuseRetired(tx, course.id, 'admin')
        // a course on a shared course page keeps the page's subject: the shared page may have been chosen after the change was sent
        if (input.decision === 'approve' || input.decision === 'approveChange') await placeBySubject(tx, course.id)
        if (input.decision === 'rejectChange') {
          await tx.update(courseRevisions).set({ status: 'rejected', note: message, decidedAt: now, decidedBy: ctx.user.id }).where(eq(courseRevisions.id, revision.id))
          // the course's version moves on (it would otherwise fall back to before the change, and an editor still showing the
          // change could send it again unwarned)
          await tx.update(courses).set({ updatedAt: now }).where(eq(courses.id, course.id))
        }
        await logFor(ctx, course, rule.log, { from: locked.status, ...(message ? { message } : {}), ...(slug !== locked.slug ? { address: { from: locked.slug, to: slug } } : {}), ...(topicMoved ? { topic: topicMoved } : {}), ...(own ? { ownRequest: true, ...(input.ownReason?.trim() ? { ownReason: input.ownReason.trim() } : {}) } : {}) })(tx)
        // a decision on their own request gets its own line in the log, so it is never missed
        if (own) await logFor(ctx, course, 'admin.own_request_decided', { decision: input.decision, ...(input.ownReason?.trim() ? { reason: input.ownReason.trim() } : {}), ...(superOwn ? { superAdmin: true } : {}) })(tx)
        const [after] = await tx.select({ status: courses.status, title: courses.title }).from(courses).where(eq(courses.id, course.id))
        return after
      })
      // after the commit, and never failing the decision (emailOwner): `emailed` says whether the owner was told, `outbox` that this
      // copy of the site saves emails to its test outbox instead of sending them
      const emailed = rule.email ? await emailOwner(ctx.db, { id: course.id, title: done.title, organisationId: course.organisationId }, rule.email, message) : null
      return { status: done.status, emailed, outbox: emailOutbox() }
    }),

  // ---- shared course pages (the "catalogue" switch) --------------------------------------------------------------------------

  // A new shared page: a title and its place in the catalogue. It starts as a draft; the editor fills in the rest.
  createShared: adminProcedure('admin.catalogue.edit')
    .input(z.object({ title: content.title, category: content.category, subcategory: content.subcategory, topic: content.topic }))
    .mutation(async ({ ctx, input }) => {
      refuseLongTitle(input.title)
      const resolved = await resolveCatalogue(ctx.db, { category: input.category, subcategory: input.subcategory, topic: input.topic ?? null })
      const slug = await courseSlug(ctx.db, input.title)
      return ctx.db.transaction(async (tx) => {
        const [made] = await tx.insert(courses).values({ kind: 'shared', slug, title: input.title, ...resolved, createdBy: ctx.user.id }).returning()
        await logFor(ctx, made, 'admin.shared_course_created', { title: input.title })(tx)
        return { id: made.id }
      })
    }),

  // Save a shared page's editor: its wording and lists change at once (staff write it, so there is no approval), and its search
  // settings.
  updateShared: adminProcedure('admin.catalogue.edit')
    .input(
      z.object({
        courseId: id,
        version: z.string().max(80).optional(),
        ...Object.fromEntries(Object.entries(content).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])),
        seoTitle: z.string().trim().max(60).nullable().optional(),
        seoDescription: z.string().trim().max(320).nullable().optional(),
        seoKeywords: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
        listed: z.boolean().optional(),
        seen: seenVersion,
      }) as z.ZodType<{ courseId: number; seoTitle?: string | null; seoDescription?: string | null; seoKeywords?: string[]; listed?: boolean; seen?: string } & Partial<Record<keyof typeof content, unknown>>>,
    )
    .mutation(async ({ ctx, input }) => {
      const course = await sharedPage(ctx.db, input.courseId)
      const { courseId, seoTitle, seoDescription, seoKeywords, listed, seen, ...rest } = input
      void courseId
      refuseLongTitle(rest.title, course.title)
      if (rest.subcategory !== undefined && rest.category === undefined) throw bad('Choose the category with the sub-category.', 'category')
      if (rest.category !== undefined && rest.subcategory === undefined) throw bad('Choose a sub-category for this category.', 'subcategory')
      if (rest.topic !== undefined && rest.subcategory === undefined) throw bad('Choose the sub-category with the topic.', 'subcategory')
      const reviewed = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== undefined && (REVIEWED as readonly string[]).includes(k)))
      const version = await ctx.db.transaction(async (tx) => {
        // two staff (or two tabs) on the same page: a save over a newer version is refused (lock the row so they take turns)
        await tx.select({ id: courses.id }).from(courses).where(eq(courses.id, course.id)).for('update')
        await refuseIfChanged(tx, course.id, seen)
        if (Object.keys(reviewed).length) await applyContent(tx, course.id, reviewed)
        // a live page moved to another category, sub-category, topic, method or level is live there at once: checked like any step
        // that puts a page live, under a shared lock on its entries, so a retire at the same moment can't leave it filed under a
        // retired one (lib/retired.mts)
        if (course.status === 'live' && PLACEMENT.some((k) => k in reviewed)) await refuseRetired(tx, course.id, 'admin')
        const direct: Partial<typeof courses.$inferInsert> = {}
        if (seoTitle !== undefined) direct.seoTitle = seoTitle || null
        if (seoDescription !== undefined) direct.seoDescription = seoDescription || null
        if (seoKeywords !== undefined) direct.seoKeywords = [...new Set(seoKeywords.map((w) => w.toLowerCase()))]
        if (listed !== undefined) direct.listed = listed
        if (Object.keys(direct).length) await tx.update(courses).set({ ...direct, updatedAt: new Date() }).where(eq(courses.id, course.id))
        await logFor(ctx, course, 'admin.shared_course_updated', { fields: Object.keys(input).filter((k) => k !== 'courseId' && k !== 'seen') })(tx)
        return courseVersion(tx, course.id)
      })
      return { ok: true, pendingChange: false, version }
    }),

  // Save a shared page's guide (lib/courseGuide.mts), the Course guide step: the whole guide at once, checked; null takes it away.
  // Staff write it, so it is live at once. It moves the page's version on, so a save over a newer one is refused, as every save.
  saveGuide: adminProcedure('admin.catalogue.edit')
    .input(z.object({ courseId: id, guide: z.unknown(), seen: seenVersion }))
    .mutation(async ({ ctx, input }) => {
      const course = await sharedPage(ctx.db, input.courseId)
      // checked here rather than as the input, so the message names the field ("Packages › package 2: Write the package name.")
      const parsed = input.guide == null ? null : guideSchema.safeParse(input.guide)
      // the field is the section the problem is in, so the editor opens that section's card
      if (parsed && !parsed.success) throw bad(guideProblem(parsed.error), String(parsed.error.issues[0]?.path[0] ?? '') || undefined)
      const given = parsed?.data ?? null
      const guide = given && Object.values(given).some((v) => v !== undefined && !(Array.isArray(v) && !v.length)) ? given : null
      const version = await ctx.db.transaction(async (tx) => {
        await tx.select({ id: courses.id }).from(courses).where(eq(courses.id, course.id)).for('update')
        await refuseIfChanged(tx, course.id, input.seen)
        const now = new Date()
        if (guide) {
          await tx
            .insert(courseGuides)
            .values({ courseId: course.id, content: guide, updatedAt: now, updatedBy: ctx.user.id })
            .onConflictDoUpdate({ target: courseGuides.courseId, set: { content: guide, updatedAt: now, updatedBy: ctx.user.id } })
        } else await tx.delete(courseGuides).where(eq(courseGuides.courseId, course.id))
        await tx.update(courses).set({ updatedAt: now }).where(eq(courses.id, course.id))
        await logFor(ctx, course, guide ? 'admin.shared_course_guide_saved' : 'admin.shared_course_guide_removed', { sections: guide ? Object.keys(guide).filter((k) => guide[k as keyof typeof guide] !== undefined) : [] })(tx)
        return courseVersion(tx, course.id)
      })
      return { ok: true, version }
    }),

  // Publish a shared page (once nothing required is missing), take it off the site, or put it back. Taking it off hides the
  // providers' live courses on it from the search too, so each of those providers' owners is emailed (after the commit; an email
  // that can't be sent doesn't undo it). The first time a page is published its address is made again from its title.
  setSharedStatus: adminProcedure('admin.catalogue.edit')
    .input(z.object({ courseId: id, status: z.enum(['live', 'paused']), seen: seenVersion }))
    .mutation(async ({ ctx, input }) => {
      const course = await sharedPage(ctx.db, input.courseId)
      const now = new Date()
      const hidden = await ctx.db.transaction(async (tx) => {
        // checked under the row lock: of two at the same moment (a double click, or two admins) one acts, the other is told
        const [page] = await tx.select().from(courses).where(eq(courses.id, course.id)).for('update')
        if (!page) throw notFound()
        if (page.status === input.status) throw new TRPCError({ code: 'CONFLICT', message: input.status === 'live' ? 'This page is already live.' : 'This page is already off the site.' })
        await refuseIfChanged(tx, course.id, input.seen) // what is published is what this editor showed
        if (input.status === 'live') {
          const gaps = await missing(tx, page)
          if (gaps.length) throw bad(`Add ${gaps.join(', ')} before publishing it.`)
        } else if (page.status !== 'live') throw new TRPCError({ code: 'CONFLICT', message: 'Only a live page can be taken off the site.' })
        const slug = input.status === 'live' ? await firstLiveSlug(tx, page) : page.slug
        await tx.update(courses).set({ status: input.status, slug, publishedAt: page.publishedAt ?? (input.status === 'live' ? now : null), updatedAt: now }).where(eq(courses.id, course.id))
        if (input.status === 'live') await refuseRetired(tx, course.id, 'admin') // never live under a retired entry
        // the providers' live courses on the page, which leave the search with it
        const affected = input.status === 'paused' ? await tx.select({ title: courses.title, organisationId: courses.organisationId }).from(courses).where(and(eq(courses.parentId, course.id), eq(courses.status, 'live'))) : []
        await logFor(ctx, course, input.status === 'live' ? 'admin.shared_course_published' : 'admin.shared_course_paused', {
          ...(slug !== page.slug ? { address: { from: page.slug, to: slug } } : {}),
          ...(affected.length ? { providerCourses: affected.length } : {}),
        })(tx)
        return affected
      })
      // one email to each provider's owner, naming their courses on the page
      const byProvider = new Map<string, string[]>()
      for (const c of hidden) if (c.organisationId) byProvider.set(c.organisationId, [...(byProvider.get(c.organisationId) ?? []), c.title])
      const sent = await Promise.all(
        [...byProvider].map(([organisationId, titles]) =>
          emailOwner(ctx.db, { id: course.id, title: andList(titles), organisationId }, 'shared-page-paused', null, { page: course.title }, 'email.shared_page_paused_sent'),
        ),
      )
      return { ok: true, version: await courseVersion(ctx.db, course.id), providers: byProvider.size, emailed: sent.filter(Boolean).length, outbox: emailOutbox() }
    }),

  sharedImageUploadUrl: adminProcedure('admin.catalogue.edit')
    .input(z.object({ courseId: id, contentType: z.enum(Object.keys(IMAGE_TYPES) as [keyof typeof IMAGE_TYPES, ...(keyof typeof IMAGE_TYPES)[]]) }))
    .mutation(async ({ ctx, input }) => {
      await limit(ctx, 'uploadHour')
      await limit(ctx, 'uploadDay')
      return courseImageUploadUrl(await sharedPage(ctx.db, input.courseId), input.contentType)
    }),

  sharedAddImage: adminProcedure('admin.catalogue.edit')
    .input(z.object({ courseId: id, path: z.string().regex(MEDIA_PATH), alt: z.string().trim().max(140).optional(), seen: seenVersion }))
    .mutation(async ({ ctx, input }) => {
      const course = await sharedPage(ctx.db, input.courseId)
      const added = await addCourseImage(ctx.db, course, input.path, input.alt, async (tx) => {
        await tx.select({ id: courses.id }).from(courses).where(eq(courses.id, course.id)).for('update')
        await refuseIfChanged(tx, course.id, input.seen) // changed in another tab since the editor loaded it: nothing is added
        await logFor(ctx, course, 'admin.shared_course_image_added')(tx)
      })
      return { ...added, version: await courseVersion(ctx.db, course.id) }
    }),

  sharedSetImages: adminProcedure('admin.catalogue.edit')
    .input(z.object({ courseId: id, images: z.array(z.object({ id: z.string().uuid(), alt: z.string().trim().max(140) })).max(10), seen: seenVersion }))
    .mutation(async ({ ctx, input }) => {
      const course = await sharedPage(ctx.db, input.courseId)
      const done = await setCourseImages(ctx.db, course, input.images, async (tx, m) => {
        await refuseIfChanged(tx, course.id, input.seen) // changed in another tab since the editor loaded it: nothing is changed
        await logFor(ctx, course, 'admin.shared_course_images_changed', m)(tx)
      })
      return { ...done, version: await courseVersion(ctx.db, course.id) }
    }),

  // Delete a shared page that has never been live and has no provider courses on it.
  removeShared: adminProcedure('admin.catalogue.edit')
    .input(z.object({ courseId: id }))
    .mutation(async ({ ctx, input }) => {
      const course = await sharedPage(ctx.db, input.courseId)
      const [n] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(courses).where(eq(courses.parentId, course.id))
      if (n.n) throw new TRPCError({ code: 'CONFLICT', message: 'Providers’ courses are listed on this page, so it can’t be deleted. Take it off the site instead.' })
      await deleteCourse(ctx.db, course, (tx, m) => logFor(ctx, course, 'admin.shared_course_deleted', m)(tx))
      return { ok: true }
    }),
})
