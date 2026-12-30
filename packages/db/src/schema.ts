import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  serial,
  text,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { anonRole, authenticatedRole, authUsers } from 'drizzle-orm/supabase'

// Every public table has RLS on. The API connects as `postgres` and skips RLS; RLS protects the Data API, which anyone can
// reach with the public key. Policies only ever let a signed-in user READ their own rows; every write goes through the API.
// Triggers, functions and the append-only rules live in the custom migration (0002_auth_profiles.sql).

const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
const me = sql`(select auth.uid())`

export const organisationType = pgEnum('organisation_type', ['business', 'provider'])
export const organisationStatus = pgEnum('organisation_status', ['pending', 'changes_requested', 'active', 'suspended', 'rejected'])
// Provider roles (owner … assistant); business roles are owner and member. A trigger checks the role fits the type.
export const memberRole = pgEnum('member_role', [
  'owner',
  'admin',
  'tutor',
  'course_editor',
  'support',
  'sales',
  'accounts',
  'marketing',
  'assistant',
  'member',
])
export const memberStatus = pgEnum('member_status', ['invited', 'active'])
export const adminPreset = pgEnum('admin_preset', ['full', 'support', 'finance', 'custom'])
export const actorIdentity = pgEnum('actor_identity', ['student', 'business', 'provider', 'admin', 'system'])

// A table only the API reads and writes: its "<table>: API only" policy refuses every row to the Data API roles (anon and
// authenticated have no grants on it either, migration 0025). The API connects as postgres and isn't affected.
const apiOnly = (table: string) => pgPolicy(`${table}: API only`, { as: 'restrictive', for: 'all', to: [anonRole, authenticatedRole], using: sql`false`, withCheck: sql`false` })

// One row per sign-in (created by the auth.users trigger). Email and "verified" stay in auth.users.
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    firstName: text('first_name').notNull().default(''),
    lastName: text('last_name').notNull().default(''),
    avatarUrl: text('avatar_url'),
    dateOfBirth: date('date_of_birth'),
    phone: text('phone'),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city'),
    postcode: text('postcode'),
    marketingOptIn: boolean('marketing_opt_in').notNull().default(false),
    marketingOptInAt: timestamp('marketing_opt_in_at', { withTimezone: true }),
    // when the welcome email went out (sent once, on the first confirmed sign-in; null = not sent yet)
    welcomeSentAt: timestamp('welcome_sent_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [pgPolicy('profiles: read own', { for: 'select', to: authenticatedRole, using: sql`${me} = ${t.id}` })],
).enableRLS()

// A business or a training provider. Providers get a public page at /providers/[slug].
export const organisations = pgTable(
  'organisations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: organisationType('type').notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    mobile: text('mobile'),
    status: organisationStatus('status').notNull().default('pending'),
    // why the status is what it is, from the admin who set it (changes asked for, rejected, suspended); the provider sees it
    statusNote: text('status_note'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    // a provider's own commission in basis points (2500 = 25%); null = the platform default (platform_settings)
    commissionBps: integer('commission_bps'),
    termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
    termsVersion: text('terms_version'),
    // a provider's public profile (Milestone 2): shown on /providers/[slug] once they are approved. logo_path is a file in the
    // public course-media bucket; socials = { facebook?, linkedin?, youtube? } (https links); booking_terms and
    // cancellation_policy are the provider's own terms, shown on their profile and their courses.
    logoPath: text('logo_path'),
    headline: text('headline'),
    bio: text('bio'),
    city: text('city'),
    socials: jsonb('socials').$type<{ facebook?: string; linkedin?: string; youtube?: string }>().notNull().default({}),
    bookingTerms: text('booking_terms'),
    cancellationPolicy: text('cancellation_policy'),
    // VAT (Settings › VAT, provider.profile.saveVat): registered or not, and the number when registered (GB then 9 digits, or 12 with a branch number, or GBGD/GBHA and 3 digits; saved
    // without spaces); not registered means no number
    vatRegistered: boolean('vat_registered').notNull().default(false),
    vatNumber: text('vat_number'),
    // where the provider's order, refund and dispute notices go (Settings › Emails, provider.profile.saveEmails); none set means
    // the account owner's email. Saved now; the notices themselves come with booking and payments.
    orderEmail: text('order_email'),
    refundEmail: text('refund_email'),
    disputeEmail: text('dispute_email'),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organisations_slug_key').on(t.slug),
    index('organisations_created_by_idx').on(t.createdBy),
    check('organisations_commission_range', sql`${t.commissionBps} between 0 and 6000`),
    check('organisations_notice_emails', sql`${t.orderEmail} ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' and ${t.refundEmail} ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' and ${t.disputeEmail} ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'`),
    check('organisations_vat', sql`(${t.vatRegistered} and ${t.vatNumber} ~ '^GB([0-9]{9}|[0-9]{12}|GD[0-4][0-9]{2}|HA[5-9][0-9]{2})$') or (not ${t.vatRegistered} and ${t.vatNumber} is null)`),
    // only the organisation's active owner and admins read the row (its mobile, commission, terms and our status note are private
    // business details); other team members, like a tutor or an assistant, and anyone only invited, get what they need through the API
    pgPolicy('organisations: read where owner or admin', {
      for: 'select',
      to: authenticatedRole,
      using: sql`exists (select 1 from public.organisation_members m where m.organisation_id = ${t.id} and m.user_id = ${me} and m.role in ('owner', 'admin') and m.status = 'active')`,
    }),
  ],
).enableRLS()

export const organisationMembers = pgTable(
  'organisation_members',
  {
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    role: memberRole('role').notNull(),
    // the person's job in the organisation, as they wrote it (a business account's "Your role", e.g. Operations Manager)
    jobTitle: text('job_title'),
    status: memberStatus('status').notNull().default('active'),
    invitedBy: uuid('invited_by').references(() => authUsers.id, { onDelete: 'set null' }),
    // a provider's team invite (Team › Invite): when the latest invite email went out. The person joins at /provider/join
    // (status becomes active); its link works for 24 hours, and Resend sends a new one
    invitedAt: timestamp('invited_at', { withTimezone: true }),
    // when this person last saw the account's status message (a provider's "Your account is approved"…): a message that shows
    // once is gone after it, until the status changes again (organisations.status_changed_at is later)
    statusSeenAt: timestamp('status_seen_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organisationId, t.userId] }),
    index('organisation_members_user_idx').on(t.userId),
    index('organisation_members_invited_by_idx').on(t.invitedBy),
    // exactly one account owner per organisation
    uniqueIndex('organisation_members_one_owner').on(t.organisationId).where(sql`${t.role} = 'owner'`),
    pgPolicy('organisation_members: read own', { for: 'select', to: authenticatedRole, using: sql`${me} = ${t.userId}` }),
  ],
).enableRLS()

// Platform staff. One role with switches (`permissions`) and presets; no Data API access at all (no grants, and its "API only" policy).
export const adminUsers = pgTable(
  'admin_users',
  {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => authUsers.id, { onDelete: 'cascade' }),
  active: boolean('active').notNull().default(true),
  preset: adminPreset('preset').notNull().default('custom'),
  permissions: text('permissions').array().notNull().default(sql`'{}'::text[]`),
  // with the custom preset: whole roles held together (Support and Finance, say), each giving its preset's switches, on top of
  // the switches in `permissions` (packages/permissions adminPermissions)
  roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
  refundLimitPence: integer('refund_limit_pence').notNull().default(10000),
  // the super admin: the platform's owner, a Full admin nobody else can change or remove; at most one (index below)
  isSuper: boolean('is_super').notNull().default(false),
  // an invited admin (Admin › Team or pnpm admin:bootstrap): invited_at is when the latest invite went out, accepted_at when
  // they set their password. While invited and not accepted, the row gives no access. admin_only: the account was made by the
  // invite (no public sign-up), so it is a staff login only and stays out of the learner lists.
  invitedAt: timestamp('invited_at', { withTimezone: true }),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  adminOnly: boolean('admin_only').notNull().default(false),
  createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  },
  (t) => [
    index('admin_users_created_by_idx').on(t.createdBy),
    uniqueIndex('admin_users_one_super').on(t.isSuper).where(sql`${t.isSuper}`),
    check('admin_users_roles', sql`${t.roles} <@ array['support', 'finance']::text[]`),
    apiOnly('admin_users'),
  ],
).enableRLS()

// An admin working in a provider's workspace as ReadTraining staff (Admin › Providers › Open workspace): who, which provider,
// why, and when it started and ended. While one is open (not ended, and used in the last two hours) the API lets that admin
// act as one of the provider's admins, within their own switches (packages/permissions, `staff`). One open at a time per admin.
// `ended_how`: 'ended' (they pressed End), 'idle' (two hours unused), 'replaced' (they opened another provider). `told_at`:
// when the provider's owner was emailed the summary of the changes made in it.
export const staffAccess = pgTable(
  'staff_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminUserId: uuid('admin_user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endedHow: text('ended_how'),
    toldAt: timestamp('told_at', { withTimezone: true }),
  },
  (t) => [
    index('staff_access_admin_idx').on(t.adminUserId),
    index('staff_access_organisation_idx').on(t.organisationId, t.startedAt.desc()),
    uniqueIndex('staff_access_one_open').on(t.adminUserId).where(sql`${t.endedAt} is null`),
    check('staff_access_reason', sql`length(btrim(${t.reason})) between 3 and 300`),
    apiOnly('staff_access'),
  ],
).enableRLS()

// Platform-wide settings an admin changes (for example the default commission), one row per key. Read and written by the API
// only (no grants, and its "API only" policy); a key with no row uses the API's built-in default.
export const platformSettings = pgTable(
  'platform_settings',
  {
    key: text('key').primaryKey(),
    value: jsonb('value').notNull(),
    updatedBy: uuid('updated_by').references(() => authUsers.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
  },
  (t) => [index('platform_settings_updated_by_idx').on(t.updatedBy), apiOnly('platform_settings')],
).enableRLS()

// The site's editable content (Part B, B2): the trust numbers, the homepage's featured courses, testimonials and so on, one row
// per key, each in the shape the API checks for that key. A key with no row uses the website's built-in wording, so the site
// reads the same until an admin changes something. Read publicly through the API; written by admins only (no grants, and its "API only" policy).
export const siteContent = pgTable(
  'site_content',
  {
    key: text('key').primaryKey(),
    value: jsonb('value').notNull(),
    updatedBy: uuid('updated_by').references(() => authUsers.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
  },
  (t) => [index('site_content_updated_by_idx').on(t.updatedBy), apiOnly('site_content')],
).enableRLS()

// Every version of every piece of site content that was ever saved: what an admin can look back at (the legal pages in
// particular: what did the terms say on a given day). Append-only, like the activity log: update, delete and truncate are
// blocked by a trigger (migration 0014). Read and written by the API only.
export const siteContentVersions = pgTable(
  'site_content_versions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    // no foreign key (like the activity log): removing an account must never have to change a history row
    savedBy: uuid('saved_by'),
    savedAt: timestamp('saved_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('site_content_versions_key_idx').on(t.key, t.savedAt.desc()), apiOnly('site_content_versions')],
).enableRLS()

// Append-only record of every action (who, as which identity, what, on what, when). No foreign keys, so deleting a user or
// an organisation never has to change a log row; update, delete and truncate are blocked by triggers. No Data API access.
export const activityLog = pgTable(
  'activity_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    actorUserId: uuid('actor_user_id'),
    actorIdentity: actorIdentity('actor_identity').notNull(),
    organisationId: uuid('organisation_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: jsonb('metadata').notNull().default({}),
    ip: text('ip'),
  },
  (t) => [
    index('activity_log_at_idx').on(t.at.desc()),
    index('activity_log_actor_idx').on(t.actorUserId, t.at.desc()),
    index('activity_log_target_idx').on(t.targetType, t.targetId),
    index('activity_log_action_idx').on(t.action),
    apiOnly('activity_log'),
  ],
).enableRLS()

export const posts = pgTable('posts', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  createdAt: createdAt(),
}, () => [apiOnly('posts')]).enableRLS()

// ---- the course catalogue's one list (brief §4) ---------------------------------------------------------------------------
// Categories > sub-categories > topics, delivery methods and course levels, stored once. The public filters, the provider's
// course form and the admin all read this list through the API, so they can never drift apart. Public reference data: read by
// the API only (no grants, and its "API only" policy), changed only by admins (Part B: Catalogue settings). `position` orders each level;
// `active` = false retires an entry without breaking courses that use it.
// A method's and a level's web address is always its name in lower case with hyphens ("Live online" -> live-online), so the
// name a person sees and the word in the address are the same word; the database refuses anything else.
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('categories_slug_key').on(t.slug), check('categories_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`), apiOnly('categories')],
).enableRLS()

export const subcategories = pgTable(
  'subcategories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('subcategories_category_slug_key').on(t.categoryId, t.slug), check('subcategories_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`), apiOnly('subcategories')],
).enableRLS()

export const topics = pgTable(
  'topics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subcategoryId: uuid('subcategory_id')
      .notNull()
      .references(() => subcategories.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('topics_subcategory_slug_key').on(t.subcategoryId, t.slug), check('topics_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`), apiOnly('topics')],
).enableRLS()

export const deliveryMethods = pgTable(
  'delivery_methods',
  {
    slug: text('slug').primaryKey(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [check('delivery_methods_slug_is_name', sql`${t.slug} = trim(both '-' from lower(regexp_replace(${t.name}, '[^A-Za-z0-9]+', '-', 'g')))`), apiOnly('delivery_methods')],
).enableRLS()

export const courseLevels = pgTable(
  'course_levels',
  {
    slug: text('slug').primaryKey(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [check('course_levels_slug_is_name', sql`${t.slug} = trim(both '-' from lower(regexp_replace(${t.name}, '[^A-Za-z0-9]+', '-', 'g')))`), apiOnly('course_levels')],
).enableRLS()

// ---- courses (Milestone 2) ------------------------------------------------------------------------------------------------
// One table for every course, in two kinds (the shared-listing model):
// - shared: a public course page written by ReadTraining staff (for example "SIA Door Supervisor"). No provider of its own;
//   providers' courses join it, and the page lists them with their dates and the number of providers.
// - provider: a provider's own course, with their content, price and terms. Under a shared page (parent_id) or on its own
//   (parent_id null: it has its own public page). The provider writes it; an admin approves it before it shows.
// A course's id is a whole number from 1000 (orders.course_id, coupons.courses, the home page's featured courses and saved
// baskets hold these numbers; the sample courses before Milestone 2 used 1–52, so the two never mix). Every table here has RLS
// on, no grants and an "API only" policy: the public site and the workspaces read and write only through the API.
// Status: draft → pending (sent for approval) → live, or changes (asked for changes) → pending again; live ↔ paused. A
// content edit to a live course waits in course_revisions while the live version stays up; prices and dates change at once.
export const courseKind = pgEnum('course_kind', ['shared', 'provider'])
export const courseStatus = pgEnum('course_status', ['draft', 'pending', 'changes', 'live', 'paused'])
export const courseModel = pgEnum('course_model', ['bookings', 'enquiries'])
export const courses = pgTable(
  'courses',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity({ startWith: 1000 }),
    kind: courseKind('kind').notNull(),
    // a provider course under a shared page; null = a shared page itself, or a provider course with its own page
    parentId: integer('parent_id').references((): AnyPgColumn => courses.id, { onDelete: 'restrict' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    summary: text('summary'), // the short description under the title (the editor's subtitle)
    description: text('description'), // the long description; a blank line starts a new paragraph
    audience: text('audience'), // who it's for
    entryRequirements: text('entry_requirements'),
    // a line above the syllabus units, and the text above the exam table (both optional; on every kind of course)
    syllabusIntro: text('syllabus_intro'),
    examsIntro: text('exams_intro'),
    outcomes: text('outcomes').array().notNull().default(sql`'{}'::text[]`), // what you'll learn
    features: text('features').array().notNull().default(sql`'{}'::text[]`),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    subcategoryId: uuid('subcategory_id').references(() => subcategories.id, { onDelete: 'restrict' }),
    topicId: uuid('topic_id').references(() => topics.id, { onDelete: 'restrict' }),
    level: text('level').references(() => courseLevels.slug, { onDelete: 'restrict' }),
    // a provider course's learning options: `methods` are the ways it is offered and `method` the primary one, shown
    // first. Classroom and live-online have dates (cohorts); self-paced is "start any time" at price_pence. A shared page has
    // neither.
    method: text('method').references(() => deliveryMethods.slug, { onDelete: 'restrict' }),
    methods: text('methods').array().notNull().default(sql`'{}'::text[]`),
    // the learning options not taking new bookings: they stay in `methods`, their dates already
    // booked still run, and none of them is on sale (a date is on sale only while its own `bookable` is on and its method isn't
    // here). Never the primary, and at least one option stays open.
    closedMethods: text('closed_methods').array().notNull().default(sql`'{}'::text[]`),
    model: courseModel('model').notNull().default('bookings'),
    skillSaver: boolean('skill_saver').notNull().default(false),
    // the course type: a compliance course (true) is one required by law, regulation or an employer's policy (First Aid at Work,
    // Food Hygiene, Door Supervisor); false is learned by choice. Null until answered (courses made before the question). A
    // provider's answer is checked by our team at approval; a shared page's is our team's own, and the one the public sees. It
    // never decides where a course is listed (its topic does, placeOn).
    compliance: boolean('compliance'),
    // false = only people with the link can book (the editor's "private"); listed = shown on ReadTraining's search and pages
    isPublic: boolean('is_public').notNull().default(true),
    listed: boolean('listed').notNull().default(true),
    pricePence: integer('price_pence'), // the self-paced option's price, including any VAT the provider charges; classroom and live-online prices are on each cohort
    // the self-paced option sold in packages: its price plan, whose cheapest package is price_pence; null = one
    // flat price. Classroom and live-online dates choose their own plan (cohorts.plan_id).
    planId: uuid('plan_id').references((): AnyPgColumn => pricePlans.id, { onDelete: 'restrict' }),
    // the provider's own price for first aid (Emergency First Aid at Work), per learner who needs it, on an SIA licence course taught in
    // a classroom (decided 14 Dec 2026, docs/learners-and-first-aid-plan.md): added for each learner who answers "I need a first aid
    // course" on a package that doesn't include first aid. Null: the provider doesn't sell it, and the learner is told to get it
    // before the course. A price like the others, so never reviewed.
    firstAidPence: integer('first_aid_pence'),
    videoUrl: text('video_url'),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    seoKeywords: text('seo_keywords').array().notNull().default(sql`'{}'::text[]`),
    status: courseStatus('status').notNull().default('draft'),
    statusNote: text('status_note'), // the admin's reason when they ask for changes or pause a course; the provider sees it
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => authUsers.id, { onDelete: 'set null' }),
    publishedAt: timestamp('published_at', { withTimezone: true }), // first time it went live ("Newest" sorts by this)
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('courses_slug_key').on(t.slug),
    index('courses_parent_idx').on(t.parentId),
    index('courses_organisation_idx').on(t.organisationId),
    index('courses_status_idx').on(t.status),
    index('courses_category_idx').on(t.categoryId),
    index('courses_subcategory_idx').on(t.subcategoryId),
    index('courses_topic_idx').on(t.topicId),
    index('courses_level_idx').on(t.level),
    index('courses_method_idx').on(t.method),
    index('courses_decided_by_idx').on(t.decidedBy),
    index('courses_created_by_idx').on(t.createdBy),
    check('courses_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    // a shared page belongs to no provider and sits under nothing; a provider course always has its provider
    check('courses_kind_shape', sql`(${t.kind} = 'shared' and ${t.organisationId} is null and ${t.parentId} is null) or (${t.kind} = 'provider' and ${t.organisationId} is not null)`),
    check('courses_price_range', sql`${t.pricePence} is null or ${t.pricePence} between 0 and 10000000`),
    check('courses_first_aid_price', sql`${t.firstAidPence} is null or ${t.firstAidPence} between 100 and 100000`),
    // the options are the three taught ways, and the primary is one of them (a shared page: neither)
    check('courses_methods_taught', sql`${t.methods} <@ array['classroom', 'live-online', 'self-paced']::text[]`),
    check('courses_method_offered', sql`(${t.method} is null and cardinality(${t.methods}) = 0) or ${t.method} = any(${t.methods})`),
    // an option not taking bookings is one of the course's options, never the primary, and never the last one open
    check('courses_closed_methods_offered', sql`${t.closedMethods} <@ ${t.methods}`),
    check('courses_closed_methods_not_primary', sql`${t.method} is null or not (${t.method} = any(${t.closedMethods}))`),
    check('courses_closed_methods_one_open', sql`cardinality(${t.methods}) = 0 or not (${t.methods} <@ ${t.closedMethods})`),
    index('courses_plan_idx').on(t.planId),
    apiOnly('courses'),
  ],
).enableRLS()

// A content edit to a live course, waiting for an admin (at most one per course). `content` holds the edited fields as the
// editor saved them (title, summary, description, units, exams, FAQs…); approving copies them onto the course.
export const courseRevisionStatus = pgEnum('course_revision_status', ['pending', 'approved', 'rejected'])
export const courseRevisions = pgTable(
  'course_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    content: jsonb('content').notNull(),
    status: courseRevisionStatus('status').notNull().default('pending'),
    note: text('note'),
    submittedBy: uuid('submitted_by').references(() => authUsers.id, { onDelete: 'set null' }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow().notNull(),
    decidedBy: uuid('decided_by').references(() => authUsers.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    index('course_revisions_course_idx').on(t.courseId),
    index('course_revisions_submitted_by_idx').on(t.submittedBy),
    index('course_revisions_decided_by_idx').on(t.decidedBy),
    uniqueIndex('course_revisions_one_pending').on(t.courseId).where(sql`${t.status} = 'pending'`),
    apiOnly('course_revisions'),
  ],
).enableRLS()

// A course's syllabus, in order: each unit a title and its text (one topic per line).
export const courseUnits = pgTable(
  'course_units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    body: text('body'),
  },
  (t) => [index('course_units_course_idx').on(t.courseId, t.position), apiOnly('course_units')],
).enableRLS()

// The exam or assessment table, where a course has one: a row per unit with its pass mark and duration (as written).
export const courseExams = pgTable(
  'course_exams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    unit: text('unit').notNull(),
    passMark: text('pass_mark'),
    duration: text('duration'),
    // what the exam is ("72 multiple-choice questions", "Practical assessment"): optional, the exam table's Assessment column
    assessment: text('assessment'),
  },
  (t) => [index('course_exams_course_idx').on(t.courseId, t.position), apiOnly('course_exams')],
).enableRLS()

// A provider's own FAQs (Settings › FAQs, provider.faqs): about booking and training with that provider in general, in order.
// They show on the provider's public profile and on its courses that have their own page, never on a shared course page (which
// never names a provider).
export const providerFaqs = pgTable(
  'provider_faqs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
  },
  (t) => [index('provider_faqs_org_idx').on(t.organisationId, t.position), apiOnly('provider_faqs')],
).enableRLS()

// A course's own FAQs, written for that course only (never shared between courses).
export const courseFaqs = pgTable(
  'course_faqs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
  },
  (t) => [index('course_faqs_course_idx').on(t.courseId, t.position), apiOnly('course_faqs')],
).enableRLS()

// A course's images, in order (the first is the cover): files in the public course-media bucket.
export const courseImages = pgTable(
  'course_images',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    path: text('path').notNull(),
    alt: text('alt'),
  },
  (t) => [index('course_images_course_idx').on(t.courseId, t.position), apiOnly('course_images')],
).enableRLS()

// A shared course page's guide: the sections ReadTraining writes for it beyond a course's own fields (the course at a glance,
// packages, the steps, costs, locations, a closing call to action…), one checked document per page (its shape and rules:
// apps/api/src/lib/courseGuide.mts). Staff edit it in the shared page editor's Course guide step, with no approval; the page and
// the provider courses on it show it. A page without one shows only its own fields.
export const courseGuides = pgTable(
  'course_guides',
  {
    courseId: integer('course_id')
      .primaryKey()
      .references(() => courses.id, { onDelete: 'cascade' }),
    content: jsonb('content').notNull(),
    updatedAt: updatedAt(),
    updatedBy: uuid('updated_by').references(() => authUsers.id, { onDelete: 'set null' }),
  },
  (t) => [index('course_guides_updated_by_idx').on(t.updatedBy), apiOnly('course_guides')],
).enableRLS()

// A provider's venues. lat/lng come from the postcode when the venue is saved, so search can sort by real distance.
export const venues = pgTable(
  'venues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    street: text('street').notNull(),
    city: text('city').notNull(),
    postcode: text('postcode'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('venues_organisation_idx').on(t.organisationId), index('venues_city_idx').on(t.city), apiOnly('venues')],
).enableRLS()

// A provider's price plan: 2 to 4 packages a learner chooses between (Basic, Plus, Pro, Elite by default),
// each with its own full price per delegate. One plan can be used by many dates and courses. It is the provider's own pricing:
// what they save is what learners see, with no review by our team (the course itself is reviewed). Each package in `tiers`:
// { name, pricePence, savePence, tagline, popular, features: [{ title, description, included, value }] }, checked by the API
// (provider/plans.mts). A date or course on a plan has the plan's cheapest price as its own price_pence, kept in step whenever the
// plan is saved. A plan in use is archived, never deleted. Read and written by the API only.
export const pricePlans = pgTable(
  'price_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(), // the provider's own name for it ("Standard course bundle"); learners see the packages' names
    tiers: jsonb('tiers').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('price_plans_organisation_idx').on(t.organisationId),
    index('price_plans_created_by_idx').on(t.createdBy),
    check('price_plans_name_length', sql`char_length(${t.name}) between 1 and 60`),
    check('price_plans_packages_shape', sql`jsonb_typeof(${t.tiers}) = 'array' and jsonb_array_length(${t.tiers}) between 2 and 4`),
    apiOnly('price_plans'),
  ],
).enableRLS()

// One bookable run of a provider course (classroom or live online; self-paced has none). `sessions` = the days, in order:
// [{ date: 'YYYY-MM-DD', end: 'YYYY-MM-DD', from: 'HH:MM', to: 'HH:MM' }]; starts_on/ends_on are the first and last day, for
// search. Classroom needs a venue; live online has a join link (it can be added after the cohort is made). Price includes any VAT the provider charges.
export const cohorts = pgTable(
  'cohorts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    method: text('method')
      .notNull()
      .references(() => deliveryMethods.slug, { onDelete: 'restrict' }),
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'restrict' }),
    joinUrl: text('join_url'),
    sessions: jsonb('sessions').$type<{ date: string; end: string; from: string; to: string }[]>().notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    capacity: integer('capacity').notNull(),
    pricePence: integer('price_pence').notNull(),
    wasPricePence: integer('was_price_pence'),
    // "Tiered" pricing: the price plan whose packages the learner chooses between; price_pence is then its cheapest
    // package (the "From" price), kept in step by the API. Null = "Flat": the date's own price.
    planId: uuid('plan_id').references(() => pricePlans.id, { onDelete: 'restrict' }),
    details: text('details'), // the cohort's structure, shown to learners under the dates
    colour: text('colour'), // its colour on the provider's calendar: a preset name or #rrggbb; null = by type (classroom purple, live online blue)
    tutorUserId: uuid('tutor_user_id').references(() => authUsers.id, { onDelete: 'set null' }),
    bookable: boolean('bookable').notNull().default(true), // the provider can stop new bookings without cancelling
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('cohorts_course_idx').on(t.courseId),
    index('cohorts_method_idx').on(t.method),
    index('cohorts_venue_idx').on(t.venueId),
    index('cohorts_starts_idx').on(t.startsOn),
    index('cohorts_tutor_idx').on(t.tutorUserId),
    index('cohorts_created_by_idx').on(t.createdBy),
    index('cohorts_plan_idx').on(t.planId),
    check('cohorts_method_dated', sql`${t.method} in ('classroom', 'live-online')`),
    // one of the preset names, or a colour the provider picked as #rrggbb (lower case)
    check('cohorts_colour', sql`${t.colour} in ('purple', 'blue', 'green', 'orange', 'red') or ${t.colour} ~ '^#[0-9a-f]{6}$'`),
    check('cohorts_classroom_venue', sql`${t.method} <> 'classroom' or ${t.venueId} is not null`),
    check('cohorts_dates_order', sql`${t.endsOn} >= ${t.startsOn}`),
    check('cohorts_capacity_range', sql`${t.capacity} between 1 and 200`),
    check('cohorts_price_range', sql`${t.pricePence} between 1 and 10000000 and (${t.wasPricePence} is null or ${t.wasPricePence} > ${t.pricePence})`),
    apiOnly('cohorts'),
  ],
).enableRLS()

// ---- coupons (Part B, B3) -------------------------------------------------------------------------------------------------
// Discount codes an admin creates: a percentage or an amount off (pence), an optional start and end, an optional limit on how
// many times it can be used, and what it applies to (everything, some categories by slug, or some courses by course number).
// Codes are stored in capitals and are unique; a used coupon is never deleted (turned off instead), so past orders can still name
// it; one nobody has used can be (admin.coupons.remove).
// `used` counts orders that used it (checkout adds to it once payments are real). Read and written by the API only.
export const couponKind = pgEnum('coupon_kind', ['percent', 'amount'])
export const couponScope = pgEnum('coupon_scope', ['all', 'categories', 'courses'])
export const coupons = pgTable(
  'coupons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    kind: couponKind('kind').notNull(),
    value: integer('value').notNull(), // whole percent (1-100) or pence
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    usageLimit: integer('usage_limit'),
    used: integer('used').notNull().default(0),
    scope: couponScope('scope').notNull().default('all'),
    categories: text('categories').array().notNull().default(sql`'{}'::text[]`),
    courses: integer('courses').array().notNull().default(sql`'{}'::integer[]`),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('coupons_code_key').on(t.code),
    index('coupons_created_by_idx').on(t.createdBy),
    check('coupons_code_format', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9-]{2,29}$'`),
    check('coupons_value_range', sql`(${t.kind} = 'percent' and ${t.value} between 1 and 100) or (${t.kind} = 'amount' and ${t.value} between 1 and 10000000)`),
    check('coupons_dates_order', sql`${t.startsAt} is null or ${t.endsAt} is null or ${t.startsAt} < ${t.endsAt}`),
    check('coupons_limit_positive', sql`${t.usageLimit} is null or ${t.usageLimit} > 0`),
    check('coupons_used_positive', sql`${t.used} >= 0`),
    apiOnly('coupons'),
  ],
).enableRLS()

// Reviews of Read Training, shown on the website (the home page and Customer reviews). Two kinds, in one table so it never has
// to be redesigned:
// - imported: real customers' reviews copied word for word from another site (`origin`, e.g. "Google", and `origin_url`),
//   added by an admin in admin › Customer reviews and created as published;
// - booking: a learner's review of a course they booked (a later milestone): `order_id` (one review per booking), with the
//   course and provider from the order, starting as pending; the provider may reply.
// Any rating from 1 to 5 is kept: refusing a low rating would be suppressing negative reviews (DMCC Act 2024). Which ones the
// site shows is a display choice (published ones), and the site says it shows a selection. `topic` is the catalogue place an
// imported review clearly names ("category/sub-category/topic"), or null. `review_date` is null when the real date isn't
// known (never worked out from "3 weeks ago"); `date_is_approximate` marks a date that is only close. Read and written by
// the API only: no grants, and its "API only" policy.
export const reviewSource = pgEnum('review_source', ['imported', 'booking'])
export const reviewStatus = pgEnum('review_status', ['pending', 'published', 'hidden'])
export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: reviewSource('source').notNull().default('imported'),
    status: reviewStatus('status').notNull().default('pending'),
    reviewerName: text('reviewer_name').notNull(),
    rating: integer('rating').notNull(),
    body: text('body').notNull(),
    reviewDate: date('review_date'),
    dateIsApproximate: boolean('date_is_approximate').notNull().default(false),
    topic: text('topic'),
    orderId: uuid('order_id').references((): AnyPgColumn => orders.id, { onDelete: 'set null' }),
    courseId: integer('course_id').references((): AnyPgColumn => courses.id, { onDelete: 'set null' }),
    providerId: uuid('provider_id').references(() => organisations.id, { onDelete: 'set null' }),
    providerReply: text('provider_reply'),
    providerRepliedAt: timestamp('provider_replied_at', { withTimezone: true }),
    origin: text('origin'),
    originUrl: text('origin_url'),
    onHome: boolean('on_home').notNull().default(false),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('reviews_created_by_idx').on(t.createdBy),
    index('reviews_status_idx').on(t.status, t.reviewDate.desc()),
    uniqueIndex('reviews_order_key').on(t.orderId),
    index('reviews_course_idx').on(t.courseId),
    index('reviews_provider_idx').on(t.providerId),
    check('reviews_rating_range', sql`${t.rating} between 1 and 5`),
    check('reviews_name_length', sql`char_length(${t.reviewerName}) between 1 and 60`),
    check('reviews_body_length', sql`char_length(${t.body}) between 10 and 2000`),
    check('reviews_topic_format', sql`${t.topic} is null or ${t.topic} ~ '^[a-z0-9-]+(/[a-z0-9-]+){0,2}$'`),
    check('reviews_booking_order', sql`${t.orderId} is null or ${t.source} = 'booking'`),
    check('reviews_origin_length', sql`${t.origin} is null or char_length(${t.origin}) between 1 and 40`),
    check('reviews_origin_url', sql`${t.originUrl} is null or (${t.origin} is not null and ${t.originUrl} ~ '^https://' and char_length(${t.originUrl}) <= 500)`),
    check('reviews_reply_length', sql`${t.providerReply} is null or char_length(${t.providerReply}) between 1 and 2000`),
    check('reviews_reply_date', sql`(${t.providerReply} is null) = (${t.providerRepliedAt} is null)`),
    apiOnly('reviews'),
  ],
).enableRLS()

// ---- enquiries (Milestone 5, M5-06) ----------------------------------------------------------------------------------------
// A request for team training, sent from a course page, the basket or the home page (M5-28 makes them). kind: group (a group on
// the course's dates) or onsite (training at the workplace) (plan T5). status: new, contacted, won or lost. kind and status are text
// with checks, so a later change needs no enum value. course_id: the course it came from, emptied if that course is deleted (the
// home page's band sends a subject, not a course); about: the course title or subject as sent, so every enquiry says what it is
// about. provider_id: who it went to, null = Read Training's (client question C3: a shared page's go to Read Training until
// answered); deleted with its provider, never handed to Read Training (architecture review A8). The sender's IP and browser are not
// kept. Who changed the status, passed it on or wrote the note is the activity log's, not columns. Read and written by the API only.
export const enquiries = pgTable(
  'enquiries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // the reference the sender is given (M5-28)
    ref: text('ref').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('new'),
    courseId: integer('course_id').references(() => courses.id, { onDelete: 'set null' }),
    about: text('about').notNull(),
    providerId: uuid('provider_id').references(() => organisations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // kept in lower case, as learners' emails are
    email: text('email').notNull(),
    phone: text('phone'),
    company: text('company'),
    people: integer('people'),
    location: text('location'),
    preferredDates: text('preferred_dates'),
    message: text('message'),
    // our team's or the provider's private note
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('enquiries_ref_key').on(t.ref),
    index('enquiries_provider_idx').on(t.providerId, t.createdAt.desc()),
    index('enquiries_status_idx').on(t.status),
    index('enquiries_course_idx').on(t.courseId),
    check('enquiries_kind', sql`${t.kind} in ('group', 'onsite')`),
    check('enquiries_status', sql`${t.status} in ('new', 'contacted', 'won', 'lost')`),
    check('enquiries_people', sql`${t.people} is null or ${t.people} between 1 and 1000`),
    check('enquiries_email_lower', sql`${t.email} = lower(${t.email})`),
    check('enquiries_filled', sql`length(trim(${t.name})) > 0 and length(trim(${t.about})) > 0 and length(trim(${t.email})) > 0`),
    apiOnly('enquiries'),
  ],
).enableRLS()

// ---- money (Part B, B4) ---------------------------------------------------------------------------------------------------
// Orders, refunds, disputes and payouts, and the ledger every money movement is written to. No payment provider is connected
// yet: orders come from staff bookings (invoice, payment link or free) and test data, and refunds and payouts are RECORDED
// (decided, approved, marked sent) without moving money. When Stripe is connected it writes the same rows.
// Amounts are whole pence. An order keeps the card fee and commission rates it was booked at, so later rate changes never
// rewrite the past. Read and written by the API only (no grants, and its "API only" policy).
// wallet: an order paid in full by wallet credit or a 100% coupon (no card payment, no card fee)
export const paymentMethod = pgEnum('payment_method', ['card', 'bnpl', 'invoice', 'payment_link', 'free', 'wallet'])
// pending: an online checkout waiting for its payment; failed: its payment failed (holds no places, books nothing).
// Staff bookings and the seeded orders are saved straight away as paid.
export const orderStatus = pgEnum('order_status', ['paid', 'part_refunded', 'refunded', 'cancelled', 'pending', 'failed'])
// refunded: the whole payment given back (M15, the last place lost after paying); cancelled: never paid and its hold ended (M4-31).
// Added in a migration of their own (0063) and used by no migration in the same release: the migrations run in one transaction,
// and Postgres can't use an enum value in the transaction that added it.
export const paymentStatus = pgEnum('payment_status', ['pending', 'paid', 'failed', 'refunded', 'cancelled'])
// requested: asked for (by a learner or our team); approved / declined: our team's decision. Milestone 5's refund requests add:
// accepted / rejected: the provider's decision on a learner's request (M5-13; accepted then waits for our team); refunded: the
// money is back (Stripe confirmed, all of it to the wallet, or our team marked the bank transfer paid); failed: Stripe's refund
// failed or was cancelled (M5-16). These four were added in a migration of their own (0081), and no migration in the same release
// names them (the same reason as payment_status above). The rules tying each status to its columns are kept by the API.
// withdrawn: the learner took back their own request while the provider hadn't answered (M5-11, the user's RQ3; 0086, on its own like
// the four before it).
export const refundStatus = pgEnum('refund_status', ['requested', 'approved', 'declined', 'accepted', 'rejected', 'refunded', 'failed', 'withdrawn'])
export const disputeStatus = pgEnum('dispute_status', ['open', 'won', 'lost'])
export const payoutStatus = pgEnum('payout_status', ['draft', 'approved', 'held', 'sent'])
// seven transaction types
export const ledgerType = pgEnum('ledger_type', ['purchase', 'refund', 'cancel', 'dispute', 'charge', 'adjust', 'payout'])
// a wallet entry: credit (an admin's goodwill), spend (a payment) or return (a payment's spend given back)
export const walletKind = pgEnum('wallet_kind', ['credit', 'spend', 'return'])

// One online checkout, paid with one Stripe payment. A basket can hold courses from several providers; each line is its own
// order (its own provider, date and money split), and every order of the basket points here. So the Stripe payment ID is
// unique here, not on orders. amount_pence is what the card is charged, after the discount and the wallet credit used; a
// checkout paid in full by wallet or a 100% coupon charges £0 and has no Stripe payment. While pending, its places are held
// until hold_expires_at.
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // shown on the confirmation page and the receipt
    ref: text('ref').notNull(),
    buyerUserId: uuid('buyer_user_id').references(() => authUsers.id, { onDelete: 'set null' }),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    amountPence: integer('amount_pence').notNull(),
    discountPence: integer('discount_pence').notNull().default(0),
    walletPence: integer('wallet_pence').notNull().default(0),
    status: paymentStatus('status').notNull().default('pending'),
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    // M4-53, written by the checkout (M4-26) and its payment results (M4-28 to M4-31): the buyer's email (a guest has no account),
    // the key that makes Pay pressed twice one payment, Stripe's charge (refunds and disputes name it), when it was paid, and
    // whether Stripe took it in live or test mode (null: a £0 checkout, no Stripe payment)
    buyerEmail: text('buyer_email'),
    idempotencyKey: text('idempotency_key'),
    stripeChargeId: text('stripe_charge_id'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    livemode: boolean('livemode'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('payments_ref_key').on(t.ref),
    uniqueIndex('payments_intent_key').on(t.stripePaymentIntentId),
    uniqueIndex('payments_idempotency_key').on(t.idempotencyKey),
    uniqueIndex('payments_charge_key').on(t.stripeChargeId),
    index('payments_buyer_idx').on(t.buyerUserId),
    // the holds still running, oldest first: what the tidy-up of expired holds reads (M4-31)
    index('payments_pending_hold_idx').on(t.holdExpiresAt).where(sql`${t.status} = 'pending'`),
    check('payments_amounts', sql`${t.amountPence} >= 0 and ${t.discountPence} >= 0 and ${t.walletPence} >= 0`),
    check('payments_pending_hold', sql`${t.status} <> 'pending' or ${t.holdExpiresAt} is not null`),
    apiOnly('payments'),
  ],
).enableRLS()

// A provider's terms as they stood when a booking was made (M4-53, the receipt's snapshot, plan R1): its cancellation and refund
// policy and booking terms, kept once per wording (`hash`, of both texts) and never changed afterwards (0065's trigger). An order
// points to the version its buyer accepted; a provider with no terms of its own has none (ReadTraining's terms applied).
export const providerTerms = pgTable(
  'provider_terms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    hash: text('hash').notNull(),
    cancellationPolicy: text('cancellation_policy'),
    bookingTerms: text('booking_terms'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('provider_terms_version_key').on(t.organisationId, t.hash),
    check('provider_terms_some', sql`coalesce(btrim(${t.cancellationPolicy}), '') <> '' or coalesce(btrim(${t.bookingTerms}), '') <> ''`),
    apiOnly('provider_terms'),
  ],
).enableRLS()

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ref: text('ref').notNull(),
    buyerUserId: uuid('buyer_user_id').references(() => authUsers.id, { onDelete: 'set null' }),
    buyerName: text('buyer_name').notNull(),
    buyerEmail: text('buyer_email').notNull(),
    buyerCompany: text('buyer_company'),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'restrict' }),
    courseId: integer('course_id').notNull(),
    courseTitle: text('course_title').notNull(),
    // the date (cohort) these places are on: what every count of a date's places, and its delete and move, go by. Null for a
    // self-paced place, a "date to be arranged" booking, or an order made before dates were linked (migration 0055). A date with
    // orders can't be deleted (restrict), so a booking never loses its date.
    cohortId: uuid('cohort_id').references(() => cohorts.id, { onDelete: 'restrict' }),
    // the first day as it was booked (kept as the record of what was bought; the date's own days are the cohort's)
    startsOn: date('starts_on'),
    // a place on the course's self-paced option, as booked (no date: delivered 14 days after purchase, plan M10). False with no date
    // is a "date to be arranged" booking, delivered once it is given a date that has passed (decided 10 Dec). Kept on the order, so
    // it never depends on the course's options as they are later (QA: a self-paced place read as "date to be arranged")
    selfPaced: boolean('self_paced').notNull().default(false),
    quantity: integer('quantity').notNull(),
    unitPence: integer('unit_pence').notNull(),
    // what the order's extras cost in all (first aid for the learners who need it, decided 14 Dec 2026; one row each in order_extras).
    // Part of gross_pence, so the card fee, commission, VAT, refunds and payouts take it as part of the booking. Discounts come off
    // the places only (unit × quantity), never off an extra.
    extrasPence: integer('extras_pence').notNull().default(0),
    grossPence: integer('gross_pence').notNull(),
    method: paymentMethod('method').notNull(),
    // no default (QA, 5 Dec): every insert says what it is (the checkout pending, a staff booking paid), so one that forgets can't
    // make a paid order by accident
    status: orderStatus('status').notNull(),
    feeBps: integer('fee_bps').notNull(),
    commissionBps: integer('commission_bps').notNull(),
    bookedBy: uuid('booked_by').references(() => authUsers.id, { onDelete: 'set null' }), // a staff booking: the admin
    // Who booked it (M5-47, plan T1): online (the learner at the checkout), staff (our team) or provider (the provider's own phone
    // booking). Never worked out from payment_id or booked_by: our team's and providers' payment links have a payment too. Where the
    // money is (a Stripe payment or not) stays payment_id's question (howBack, the payout kind, the learner's receipt). No default,
    // like status: every insert says which it is.
    channel: text('channel').notNull(),
    // the hand-entered order's choices (M5-40): send the buyer the confirmation and receipt, and the learners their joining
    // instructions; true = as every booking does today
    sendReceipt: boolean('send_receipt').notNull().default(true),
    sendJoining: boolean('send_joining').notNull().default(true),
    note: text('note'),
    // online checkout (Milestone 4); a staff booking and the orders made before it have none of these (pence fields 0)
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'restrict' }),
    discountPence: integer('discount_pence').notNull().default(0),
    vatPence: integer('vat_pence').notNull().default(0),
    // the coupon used: its row (to count its uses, whatever its code is renamed to) and the code as it was typed (the record);
    // a coupon can only be deleted while unused, and the order then keeps the code
    couponId: uuid('coupon_id').references(() => coupons.id, { onDelete: 'set null' }),
    couponCode: text('coupon_code'),
    packageName: text('package_name'),
    // the other courses its package included, as they were that day (M4-51): [{ id, name, dated }]; a `dated` one is arranged with the
    // learner by the provider after booking (plan B11). Kept with the order, so a plan or course changed later never changes what was bought
    packageIncludes: jsonb('package_includes').$type<{ id: number; name: string; dated: boolean }[]>(),
    // its date's days, times and venue as the buyer saw them at Pay (F2, 16 Dec 2026): a payment arriving after its hold is booked only
    // onto the same ones (checkout/paid.mts); null for self-paced, a date to be arranged, a staff booking or an order made before it
    dateSeen: jsonb('date_seen').$type<{ sessions: { date: string; end: string; from: string; to: string }[]; venueId: string | null }>(),
    // the price a place of the date it was moved to, as it was at the move (system review S4, the architect's R4, 30 Dec): a later move of
    // the same booking compares with this, never a price changed since (checkout/dateChoice.mts moveMoney); null when never moved
    movedUnitPence: integer('moved_unit_pence'),
    buyerPhone: text('buyer_phone'),
    billingLine1: text('billing_line1'),
    billingCity: text('billing_city'),
    billingPostcode: text('billing_postcode'),
    companyRole: text('company_role'),
    companySize: text('company_size'),
    // M4-53. discount_pence is ALL the discount Read Training paid on the line (plan D4: the coupon and Skill Saver; never both on
    // one line, D5); saver_pence is the Skill Saver part of it, so the coupon's is the rest. The buyer paid gross − discount, of
    // which wallet_pence came from their wallet credit (W2: it pays the provider in full, as a card would).
    saverPence: integer('saver_pence').notNull().default(0),
    walletPence: integer('wallet_pence').notNull().default(0),
    // The seller as it stood on the day, for the receipt (plan R1, M9: the provider is the seller): its name, VAT number when
    // registered, and town, and its terms (a saved version, provider_terms). seller_name set and provider_terms_id null: the
    // provider had no terms of its own, so ReadTraining's terms applied. seller_name null: not recorded (staff bookings, older orders).
    sellerName: text('seller_name'),
    sellerVatNumber: text('seller_vat_number'),
    sellerCity: text('seller_city'),
    providerTermsId: uuid('provider_terms_id').references(() => providerTerms.id, { onDelete: 'restrict' }),
    // a staff booking's once-only key (decided 15 Dec 2026, architecture review G5): one per opening of Book for a customer, so pressing
    // Book twice, or again after a timeout, makes one booking; null for an online order (its payment holds the key)
    idempotencyKey: text('idempotency_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('orders_ref_key').on(t.ref),
    uniqueIndex('orders_idempotency_key').on(t.idempotencyKey),
    index('orders_payment_idx').on(t.paymentId),
    index('orders_coupon_idx').on(t.couponId),
    index('orders_provider_idx').on(t.providerId, t.createdAt.desc()),
    index('orders_created_idx').on(t.createdAt.desc()),
    index('orders_buyer_idx').on(t.buyerUserId),
    index('orders_booked_by_idx').on(t.bookedBy),
    index('orders_cohort_idx').on(t.cohortId),
    index('orders_provider_terms_idx').on(t.providerTermsId),
    check('orders_amounts', sql`${t.quantity} between 1 and 500 and ${t.unitPence} >= 0 and ${t.extrasPence} >= 0 and ${t.grossPence} = ${t.unitPence} * ${t.quantity} + ${t.extrasPence}`),
    // 'free': nothing was paid for it (a £0 booking, or one a discount covered in full: M4-26 labels each line by what was paid, QA
    // 5 Dec); a £0 order is always free. (Older test orders covered by a discount but labelled otherwise stay as they were.)
    check('orders_free_nothing_paid', sql`(${t.method} <> 'free' or ${t.grossPence} = ${t.discountPence}) and (${t.grossPence} <> 0 or ${t.method} = 'free')`),
    check('orders_rates', sql`${t.feeBps} between 0 and 2000 and ${t.commissionBps} between 0 and 6000`),
    check('orders_discount_vat', sql`${t.discountPence} between 0 and ${t.grossPence} and ${t.vatPence} >= 0`),
    // an online checkout's order (pending until paid, or failed) always belongs to its payment (QA, 7 Dec). Added NOT VALID in 0067:
    // it holds for every new or changed order, and leaves the test orders made before M4-26 as they were
    check('orders_pending_has_payment', sql`${t.status} not in ('pending', 'failed') or ${t.paymentId} is not null`),
    check('orders_saver_wallet', sql`${t.saverPence} between 0 and ${t.discountPence} and ${t.walletPence} between 0 and ${t.grossPence} - ${t.discountPence}`),
    // an online order always has its payment; not the reverse (a staff or provider payment link has one too)
    check('orders_channel', sql`${t.channel} in ('online', 'staff', 'provider') and (${t.channel} <> 'online' or ${t.paymentId} is not null)`),
    apiOnly('orders'),
  ],
).enableRLS()

// The people an online order's places are for, one row per place (checkout's delegate blocks). Each gets the joining
// instructions, and My Learning shows the booking to a delegate whose account has the same email, so the email is kept in lower
// case. Removed with its order. A staff booking has none.
export const orderDelegates = pgTable(
  'order_delegates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    // the learner's own answer to the SIA first aid question (decided 12 Dec 2026, docs/learners-and-first-aid-plan.md): 'have' a
    // valid Emergency First Aid at Work certificate, or 'need' one; null when it wasn't asked (not an SIA classroom course, a package
    // that includes first aid, or a booking made before the question). A declaration: the provider still checks the certificate.
    firstAid: text('first_aid'),
    createdAt: createdAt(),
  },
  (t) => [
    index('order_delegates_order_idx').on(t.orderId),
    index('order_delegates_email_idx').on(t.email),
    // one person once per order: each place on a date is a different learner (M4-24's rule, now the database's too; emails are kept
    // in small letters, order_delegates_email_lower)
    uniqueIndex('order_delegates_one_email').on(t.orderId, t.email),
    check('order_delegates_filled', sql`btrim(${t.firstName}) <> '' and btrim(${t.lastName}) <> '' and btrim(${t.email}) <> ''`),
    check('order_delegates_email_lower', sql`${t.email} = lower(${t.email})`),
    check('order_delegates_first_aid', sql`${t.firstAid} is null or ${t.firstAid} in ('have', 'need')`),
    apiOnly('order_delegates'),
  ],
).enableRLS()

// What an order's learners bought on top of their places, one row each (decided 14 Dec 2026): today only first aid on an SIA licence
// course, for a learner who needs it, at the provider's price that day. Each has its own reference (the order's, then -FA1, -FA2…),
// for the provider arranging it, the learner and our team, and can be refunded on its own. Its learner: the order's delegate, or
// for a staff booking (no learner names) its place number. Removed with its order.
export const orderExtras = pgTable(
  'order_extras',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    ref: text('ref').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    pricePence: integer('price_pence').notNull(),
    delegateId: uuid('delegate_id').references(() => orderDelegates.id, { onDelete: 'set null' }),
    place: integer('place').notNull(),
    // when our team refunded this extra on its own (a refund decided for its price); the whole order refunded or cancelled covers it too
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('order_extras_ref_key').on(t.ref),
    uniqueIndex('order_extras_one_each').on(t.orderId, t.kind, t.place),
    index('order_extras_delegate_idx').on(t.delegateId),
    check('order_extras_kind', sql`${t.kind} in ('first_aid')`),
    check('order_extras_amounts', sql`${t.pricePence} > 0 and ${t.place} between 1 and 500`),
    apiOnly('order_extras'),
  ],
).enableRLS()

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    amountPence: integer('amount_pence').notNull(),
    reason: text('reason').notNull(),
    // a refund of one learner's first aid on its own (decided 14 Dec 2026): approving it marks that extra refunded; its amount is the
    // extra's price. Null: a refund of the booking (part or all)
    extraId: uuid('extra_id').references((): AnyPgColumn => orderExtras.id, { onDelete: 'restrict' }),
    status: refundStatus('status').notNull().default('requested'),
    requestedBy: uuid('requested_by').references(() => authUsers.id, { onDelete: 'set null' }),
    decidedBy: uuid('decided_by').references(() => authUsers.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    // Milestone 5 (0082). None of the three below has a default: every insert says what it is.
    // kind: refund (asked for, then decided) or cancel (our team's cancellation of a booking, M5-15: always our team's, never one extra)
    kind: text('kind').notNull(),
    // who asked: learner (from their account, M5-11), staff (our team) or system (a refund our rules make, T7, M5-41)
    askedBy: text('asked_by').notNull(),
    // the amount first asked for; amount_pence is the one that counts everywhere (a provider's part accept lowers it, never raises it)
    askedPence: integer('asked_pence').notNull(),
    // the provider's decision on a learner's request (M5-13), kept apart from decided_by / decided_at, which are our team's
    providerReply: text('provider_reply'),
    providerDecidedBy: uuid('provider_decided_by').references(() => authUsers.id, { onDelete: 'set null' }),
    providerDecidedAt: timestamp('provider_decided_at', { withTimezone: true }),
    // How the money goes back, saved ONCE when the refund is approved (M5-15) and read by every retry, the webhook and the emails,
    // never worked out again (what was already given back changes after approval). back_via: stripe (to the card), bank (a
    // transfer our team makes) or none (all of it to the wallet, or nothing was charged); back_outside_pence: what goes back other
    // than to the wallet (0 exactly when none). NULL on an approved refund = settled by hand before refunds were automatic (Milestone
    // 4's rule M13): shown as refunded, and never picked by a retry, which takes only back_via 'stripe' with no stripe_refund_id.
    backVia: text('back_via'),
    backOutsidePence: integer('back_outside_pence'),
    stripeRefundId: text('stripe_refund_id'),
    // when a send of its card part last set off for Stripe (admin/refundSend.mts sendRefund's claim, only when it is really going to call
    // Stripe): a refund being sent right now can't be matched to a Stripe dashboard refund (system review C6 safeguard, 30 Dec), since
    // Stripe's list can't show a call still on its way. Never cleared: after 10 minutes it no longer counts. Null when never sent
    sendStartedAt: timestamp('send_started_at', { withTimezone: true }),
    // when the money was back, whichever the way: Stripe confirmed (M5-16), our team marked the bank transfer paid (the activity log
    // says who), or at approval when nothing goes outside
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    // Stripe's reason when its refund failed or was cancelled (M5-16)
    failureReason: text('failure_reason'),
    createdAt: createdAt(),
  },
  // The checks name no refund status (the four added in 0081 can't be named in the same release); the rules tying a status to its
  // columns are kept by the API, as is "one open request per order" (under the order's row lock).
  (t) => [
    index('refunds_order_idx').on(t.orderId),
    index('refunds_status_idx').on(t.status, t.createdAt.desc()),
    index('refunds_requested_by_idx').on(t.requestedBy),
    index('refunds_decided_by_idx').on(t.decidedBy),
    index('refunds_provider_decided_by_idx').on(t.providerDecidedBy),
    index('refunds_extra_idx').on(t.extraId),
    uniqueIndex('refunds_stripe_refund_key').on(t.stripeRefundId),
    check('refunds_amount_positive', sql`${t.amountPence} > 0`),
    check('refunds_kind', sql`${t.kind} in ('refund', 'cancel')`),
    check('refunds_asked_by', sql`${t.askedBy} in ('learner', 'staff', 'system')`),
    check('refunds_asked', sql`${t.askedPence} > 0 and ${t.amountPence} <= ${t.askedPence}`),
    check('refunds_cancel', sql`${t.kind} <> 'cancel' or (${t.extraId} is null and ${t.askedBy} = 'staff')`),
    // only a learner's request goes to the provider; the reply and who decided only with when (who is set null when an account closes)
    check('refunds_provider', sql`${t.providerDecidedAt} is null or ${t.askedBy} = 'learner'`),
    check('refunds_provider_decision', sql`(${t.providerReply} is null and ${t.providerDecidedBy} is null) or ${t.providerDecidedAt} is not null`),
    check('refunds_back', sql`(${t.backVia} is null) = (${t.backOutsidePence} is null) and (${t.backVia} is null or (${t.backVia} in ('stripe', 'bank', 'none') and ${t.backOutsidePence} between 0 and ${t.amountPence} and (${t.backVia} = 'none') = (${t.backOutsidePence} = 0)))`),
    // coalesce: with back_via null, "= 'stripe'" is unknown, which a check lets through
    check('refunds_stripe', sql`(${t.stripeRefundId} is null and ${t.failureReason} is null) or coalesce(${t.backVia} = 'stripe', false)`),
    apiOnly('refunds'),
  ],
).enableRLS()

export const disputes = pgTable(
  'disputes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    amountPence: integer('amount_pence').notNull(),
    reason: text('reason').notNull(),
    evidenceDue: date('evidence_due').notNull(),
    status: disputeStatus('status').notNull().default('open'),
    openedBy: uuid('opened_by').references(() => authUsers.id, { onDelete: 'set null' }),
    closedBy: uuid('closed_by').references(() => authUsers.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    // Stripe's dispute (dp_…) when Stripe told us of it (architecture review M3, 15 Dec 2026): one Stripe dispute covers a whole
    // payment, so each of its orders gets a record with the same id; null for one our team recorded by hand
    stripeDisputeId: text('stripe_dispute_id'),
    // Stripe's side of it (M5-05), only on a record with Stripe's id. stripe_status: Stripe's own status (needs_response, under_review,
    // won, lost, warning_closed…: text, as Stripe can add more); our status above is the one our rules read. stripe_reason: Stripe's
    // reason code (fraudulent, product_not_received…); reason above stays the readable sentence. stripe_fee_pence: Stripe's dispute fee,
    // SHARED across the dispute's records like the amount (one Stripe dispute covers a whole payment, one record per order), so they add
    // up to exactly Stripe's fee and each provider is charged only its share; filled when Stripe sends it (M5-19). Null on records made
    // before these columns.
    stripeStatus: text('stripe_status'),
    stripeReason: text('stripe_reason'),
    stripeFeePence: integer('stripe_fee_pence'),
    createdAt: createdAt(),
  },
  (t) => [
    index('disputes_order_idx').on(t.orderId),
    index('disputes_status_idx').on(t.status, t.evidenceDue),
    index('disputes_opened_by_idx').on(t.openedBy),
    index('disputes_closed_by_idx').on(t.closedBy),
    // one record per order of a Stripe dispute; any number by hand (no Stripe id: nulls don't clash). Starts with the Stripe id, so a
    // dispute is still found by it quickly. M5-19 attaches Stripe's id to an open hand record instead of making a second one
    uniqueIndex('disputes_stripe_order_key').on(t.stripeDisputeId, t.orderId),
    // a Stripe dispute is recorded on every booking it covers, at £0 when nothing was left to give back (J1-d, M19-b, 21 Dec 2026): so its
    // fee is shared, our team's money buttons wait for it, and a lost one settles a refund still owed; one our team opens is never £0
    check('disputes_amount', sql`${t.amountPence} > 0 or (${t.amountPence} = 0 and ${t.stripeDisputeId} is not null)`),
    check('disputes_stripe_fields', sql`${t.stripeDisputeId} is not null or (${t.stripeStatus} is null and ${t.stripeReason} is null and ${t.stripeFeePence} is null)`),
    check('disputes_stripe_fee', sql`${t.stripeFeePence} is null or ${t.stripeFeePence} >= 0`),
    apiOnly('disputes'),
  ],
).enableRLS()

export const payouts = pgTable(
  'payouts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ref: text('ref').notNull(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'restrict' }),
    periodEnd: date('period_end').notNull(), // covers everything in the ledger up to the end of this UK day
    amountPence: integer('amount_pence').notNull(),
    heldBackPence: integer('held_back_pence').notNull().default(0), // kept back for open refund requests and disputes
    status: payoutStatus('status').notNull().default('draft'),
    holdReason: text('hold_reason'),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    approvedBy: uuid('approved_by').references(() => authUsers.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    sentBy: uuid('sent_by').references(() => authUsers.id, { onDelete: 'set null' }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    // when Send with Stripe claimed it (architecture review M1, 15 Dec 2026): from then until it is sent, or Stripe refuses it, a refund
    // or dispute leaves it as it is (its money may already be on its way) and it can't be held; null otherwise
    sendingAt: timestamp('sending_at', { withTimezone: true }),
    // M4-47: how it is paid. transfer: a Stripe transfer to the provider's payout account (its online bookings' share); recorded:
    // paid another way and recorded here (staff bookings, and every payout made before Stripe)
    kind: text('kind').notNull().default('recorded'),
    // the Stripe transfer that paid it (a transfer payout once sent)
    stripeTransferId: text('stripe_transfer_id'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payouts_ref_key').on(t.ref),
    uniqueIndex('payouts_stripe_transfer_key').on(t.stripeTransferId),
    check('payouts_kind', sql`${t.kind} in ('transfer', 'recorded')`),
    check('payouts_transfer_id', sql`${t.stripeTransferId} is null or (${t.kind} = 'transfer' and ${t.status} = 'sent')`),
    index('payouts_provider_idx').on(t.providerId, t.createdAt.desc()),
    index('payouts_status_idx').on(t.status),
    index('payouts_created_by_idx').on(t.createdBy),
    index('payouts_approved_by_idx').on(t.approvedBy),
    index('payouts_sent_by_idx').on(t.sentBy),
    check('payouts_amounts', sql`${t.amountPence} > 0 and ${t.heldBackPence} >= 0`),
    // approved by someone other than its maker, except the super admin (decided 11 Dec 2026): a trigger, as a check can't read
    // admin_users (migration 0074, private.payouts_second_approver)
    apiOnly('payouts'),
  ],
).enableRLS()

// M4-47: what each payout pays, one ledger entry each (a booking's purchase, a refund, cancellation or lost dispute on it, an
// adjustment or charge): an entry is paid out once (its own unique key), so a booking is never paid twice and a refund made after
// its booking was paid out is taken off the next payout. The entry's share is copied at the time, as the payout's record.
// Read and written by the API only.
export const payoutItems = pgTable(
  'payout_items',
  {
    payoutId: uuid('payout_id')
      .notNull()
      .references(() => payouts.id, { onDelete: 'restrict' }),
    ledgerEntryId: bigint('ledger_entry_id', { mode: 'number' })
      .notNull()
      .references(() => ledgerEntries.id, { onDelete: 'restrict' }),
    providerPence: integer('provider_pence').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('payout_items_entry_key').on(t.ledgerEntryId), index('payout_items_payout_idx').on(t.payoutId), apiOnly('payout_items')],
).enableRLS()

// The ledger: one row per money movement, never changed or removed (a trigger blocks it), so a provider's balance and every
// payout can be rebuilt from it. Like the activity log it has no foreign keys. Signs are from the provider's side:
// `providerPence` is what the provider gains (negative for refunds, charges and payouts); `commissionPence` and `feePence` are
// ReadTraining's commission and the payment fee on the same movement.
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    type: ledgerType('type').notNull(),
    providerId: uuid('provider_id').notNull(),
    orderId: uuid('order_id'),
    refundId: uuid('refund_id'),
    disputeId: uuid('dispute_id'),
    payoutId: uuid('payout_id'),
    grossPence: integer('gross_pence').notNull().default(0),
    feePence: integer('fee_pence').notNull().default(0),
    commissionPence: integer('commission_pence').notNull().default(0),
    providerPence: integer('provider_pence').notNull(),
    // M4-53: the part of gross Read Training paid as a discount (plan D4), with the same sign as gross. The provider's split is on
    // the full price (gross); the money that moved is gross − discount (a purchase: what the buyer paid; a refund: what they got back).
    discountPence: integer('discount_pence').notNull().default(0),
    note: text('note'),
    createdBy: uuid('created_by'),
  },
  (t) => [
    index('ledger_provider_idx').on(t.providerId, t.at.desc()),
    index('ledger_order_idx').on(t.orderId),
    index('ledger_payout_idx').on(t.payoutId),
    index('ledger_at_idx').on(t.at.desc()),
    check('ledger_split_adds_up', sql`${t.grossPence} = ${t.feePence} + ${t.commissionPence} + ${t.providerPence} or ${t.type} in ('charge', 'adjust', 'payout')`),
    check('ledger_discount', sql`${t.discountPence} = 0 or (${t.type} in ('purchase', 'refund', 'cancel', 'dispute') and (${t.discountPence} between 0 and ${t.grossPence} or ${t.discountPence} between ${t.grossPence} and 0))`),
    apiOnly('ledger_entries'),
  ],
).enableRLS()

// A learner's wallet: one row per movement of credit, never changed or removed (a trigger blocks it, as for the ledger), and the
// balance is the sum of their rows. Plus is credit (an admin adding it, a spend given back), minus is a spend at checkout. A spend
// belongs to one checkout (`payment_id`: a basket of several orders is one payment) and, when it is for one order, that order. No
// foreign keys, like the ledger: closing an account never has to change a row.
export const walletEntries = pgTable(
  'wallet_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    userId: uuid('user_id').notNull(),
    amountPence: integer('amount_pence').notNull(),
    // M4-53: credit (an admin's goodwill, W1), spend (taken when a payment starts, W6) or return (a spend given back when its
    // payment fails or its hold runs out, W6)
    kind: walletKind('kind').notNull(),
    orderId: uuid('order_id'),
    paymentId: uuid('payment_id'),
    note: text('note'),
    createdBy: uuid('created_by'),
  },
  (t) => [
    index('wallet_user_idx').on(t.userId, t.at.desc()),
    index('wallet_payment_idx').on(t.paymentId),
    check('wallet_amount_not_zero', sql`${t.amountPence} <> 0`),
    // a spend takes money out, a credit or return puts it in; a spend and a return belong to a payment
    check('wallet_kind_sign', sql`(${t.kind} = 'spend') = (${t.amountPence} < 0) and (${t.kind} = 'credit' or ${t.paymentId} is not null)`),
    // a payment spends from the wallet once, and its whole spend is given back once (two webhooks or tidy-ups at once can't double it)
    uniqueIndex('wallet_payment_spend_key').on(t.paymentId).where(sql`${t.kind} = 'spend'`),
    uniqueIndex('wallet_payment_return_key').on(t.paymentId).where(sql`${t.kind} = 'return' and ${t.orderId} is null`),
    apiOnly('wallet_entries'),
  ],
).enableRLS()

// ---- online checkout support (Milestone 4) ------------------------------------------------------------------------------------
// A signed-in learner's basket, kept between visits and browsers (one row each; the lines as the basket holds them).
export const savedBaskets = pgTable(
  'saved_baskets',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    items: jsonb('items').notNull().default(sql`'[]'::jsonb`),
    updatedAt: updatedAt(),
  },
  () => [apiOnly('saved_baskets')],
).enableRLS()

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    link: text('link'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_user_idx').on(t.userId, t.createdAt.desc()),
    // a page of our own site: starts with one "/", never "//" or a backslash (lib/safeNext.js's rule)
    check('notifications_link_own_site', sql`${t.link} is null or (${t.link} ~ '^/' and ${t.link} !~ '^//' and position(E'\\\\' in ${t.link}) = 0)`),
    apiOnly('notifications'),
  ],
).enableRLS()

// Every Stripe webhook event handled, by its ID: the webhook writes it first, so an event Stripe sends again is never handled twice.
export const stripeEvents = pgTable(
  'stripe_events',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  () => [apiOnly('stripe_events')],
).enableRLS()

// Stripe IDs live in their own API-only tables, never on profiles or organisations: those two are the tables the browser can read
// (its own row), and RLS can't hide a column. A provider's Stripe connected account (Express), which its payouts go to.
export const stripeAccounts = pgTable(
  'stripe_accounts',
  {
    organisationId: uuid('organisation_id')
      .primaryKey()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    stripeAccountId: text('stripe_account_id').notNull(),
    // Stripe's account.updated: whether it can receive payouts yet (onboarding finished and checked)
    payoutsEnabled: boolean('payouts_enabled').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('stripe_accounts_account_key').on(t.stripeAccountId), apiOnly('stripe_accounts')],
).enableRLS()

// A learner's Stripe customer, which their saved cards belong to.
export const stripeCustomers = pgTable(
  'stripe_customers',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    stripeCustomerId: text('stripe_customer_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('stripe_customers_customer_key').on(t.stripeCustomerId), apiOnly('stripe_customers')],
).enableRLS()

// ---- Skill Saver levels -----------------------------------------------------------------------------------------------------
// The highest Skill Saver level a learner has reached (2 or 3; Level 1 is every signed-in learner and isn't stored). A level is
// kept for life: the API raises it when a learner's completed courses reach a higher one, and before an admin changes the rules
// it saves everyone's level under the old ones, so a rule change never moves anyone down. Goes with the login. API only.
export const skillSaverLevels = pgTable(
  'skill_saver_levels',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    level: smallint('level').notNull(),
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('skill_saver_levels_level', sql`${t.level} between 2 and 3`), apiOnly('skill_saver_levels')],
).enableRLS()

// ---- account closure requests ------------------------------------------------------------------------------------------------
// A person asking us to close their account and delete their personal data (UK GDPR: answered within one month). Staff do the
// closing; this keeps the request and what became of it. No foreign key to the login, on purpose: the record outlives the
// account it closed (as activity_log does). One open request per person. API only: no grants, and a policy refusing every row.
export const closureStatus = pgEnum('closure_status', ['open', 'withdrawn', 'done'])
export const accountClosureRequests = pgTable(
  'account_closure_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    email: text('email').notNull(), // the address when they asked, so the reply can still go out once the login is gone
    reason: text('reason'),
    status: closureStatus('status').notNull().default('open'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }), // when it was withdrawn or done
    closedBy: uuid('closed_by'), // the admin who closed the account (null when they withdrew it themselves)
  },
  (t) => [
    uniqueIndex('account_closure_one_open').on(t.userId).where(sql`${t.status} = 'open'`),
    index('account_closure_status_idx').on(t.status, t.requestedAt),
    check('account_closure_reason_length', sql`${t.reason} is null or char_length(${t.reason}) <= 1000`),
    apiOnly('account_closure_requests'),
  ],
).enableRLS()

export type Profile = typeof profiles.$inferSelect
export type Organisation = typeof organisations.$inferSelect
export type OrganisationMember = typeof organisationMembers.$inferSelect
export type AdminUser = typeof adminUsers.$inferSelect
export type ActivityLogEntry = typeof activityLog.$inferSelect
export type NewActivityLogEntry = typeof activityLog.$inferInsert
export type Category = typeof categories.$inferSelect
export type DeliveryMethod = typeof deliveryMethods.$inferSelect
export type Course = typeof courses.$inferSelect
export type Cohort = typeof cohorts.$inferSelect
export type Venue = typeof venues.$inferSelect
export type Coupon = typeof coupons.$inferSelect
export type Order = typeof orders.$inferSelect
export type LedgerEntry = typeof ledgerEntries.$inferSelect
export type AccountClosureRequest = typeof accountClosureRequests.$inferSelect
export type Post = typeof posts.$inferSelect
export type NewPost = typeof posts.$inferInsert
