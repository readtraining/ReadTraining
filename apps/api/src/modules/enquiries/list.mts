import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql, type SQL } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { ENQUIRY_KINDS } from './send.mjs'

// Reading and working on enquiries (M5-30, M5-32), shared by the provider's page (provider.enquiries) and our team's
// (admin.enquiries). `scope` is the caller's own: which enquiries it may see at all; anything outside it is "not found".
// The private note is one column belonging to whoever holds the enquiry: our team while it is Read Training's, then the provider it
// is passed to (passing it on clears it), so neither ever reads the other's. It is sent only when the caller says who asks may
// read it.

export const ENQUIRY_STATUS = ['new', 'contacted', 'won', 'lost'] as const
export const NOTE_MAX = 2000
const PER_PAGE = 10
type Conn = Pick<typeof Db, 'execute'>

// a UK day that exists; anything else (an old or edited address) is ignored, never an error page
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const t = Date.parse(`${v}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
})
export const enquiryList = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(ENQUIRY_STATUS).optional().catch(undefined),
  kind: z.enum(ENQUIRY_KINDS).optional().catch(undefined),
  courseId: z.number().int().positive().max(2_147_483_647).optional().catch(undefined),
  from: day.optional().catch(undefined),
  to: day.optional().catch(undefined),
  page: z.number().int().min(1).max(10000).default(1),
})
export const enquiryRef = z.string().trim().max(40)
export const enquiryChange = z.object({
  ref: enquiryRef,
  status: z.enum(ENQUIRY_STATUS),
  note: z.string().trim().max(NOTE_MAX, `Use ${NOTE_MAX.toLocaleString('en-GB')} characters or fewer.`),
  // the version the person had open (`version` from get): one saved since is never overwritten
  seen: z.string().max(40),
})

const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
const words = (q?: string) => (q ? q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6) : [])
// to the microsecond, as the database keeps it: two saves in the same millisecond are two versions
const VERSION = sql`to_char(e.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`

type Row = {
  id: string; ref: string; kind: (typeof ENQUIRY_KINDS)[number]; status: (typeof ENQUIRY_STATUS)[number]; course_id: number | null; about: string; provider_id: string | null; provider: string | null; provider_slug: string | null
  name: string; email: string; phone: string | null; company: string | null; people: number | null; location: string | null; preferred_dates: string | null; message: string | null; note: string | null; created_at: string; version: string
}
const FIELDS = sql`e.id, e.ref, e.kind, e.status, e.course_id, e.about, e.provider_id, o.name provider, o.slug provider_slug, e.name, e.email, e.phone, e.company, e.people, e.created_at`
const FROM = sql`public.enquiries e left join public.organisations o on o.id = e.provider_id`
const rowOf = (r: Row) => ({
  ref: r.ref,
  kind: r.kind,
  status: r.status,
  about: r.about,
  courseId: r.course_id,
  provider: r.provider_id ? { name: r.provider ?? '', slug: r.provider_slug ?? '' } : null,
  name: r.name,
  email: r.email,
  phone: r.phone,
  company: r.company,
  people: r.people,
  at: new Date(r.created_at).toISOString(),
})

/** The enquiries in `scope`, newest first, 10 a page, by the words typed (name, email, phone, company, reference) and the filters. */
export async function listEnquiries(db: Conn, scope: SQL, input: z.infer<typeof enquiryList>) {
  const found = words(input.q).map((w) => sql`(e.name ilike ${like(w)} or e.email ilike ${like(w)} or coalesce(e.company, '') ilike ${like(w)} or e.ref ilike ${like(w)}
    ${w.replace(/\D/g, '').length >= 4 ? sql`or regexp_replace(coalesce(e.phone, ''), '\\D', '', 'g') like ${like(w.replace(/\D/g, ''))}` : sql``})`)
  const on = sql`(e.created_at at time zone 'Europe/London')::date`
  const where = sql.join([
    scope,
    ...found,
    ...(input.status ? [sql`e.status = ${input.status}`] : []),
    ...(input.kind ? [sql`e.kind = ${input.kind}`] : []),
    ...(input.courseId ? [sql`e.course_id = ${input.courseId}`] : []),
    ...(input.from ? [sql`${on} >= ${input.from}::date`] : []),
    ...(input.to ? [sql`${on} <= ${input.to}::date`] : []),
  ], sql` and `)
  const [rows, [sums], courses] = await Promise.all([
    db.execute<Row>(sql`select ${FIELDS} from ${FROM} where ${where} order by e.created_at desc, e.id limit ${PER_PAGE} offset ${(input.page - 1) * PER_PAGE}`),
    db.execute<{ total: number; everything: number }>(sql`select (select count(*)::int from ${FROM} where ${where}) total, (select count(*)::int from ${FROM} where ${scope}) everything`),
    // the courses these enquiries are about, for the filter
    db.execute<{ id: number; title: string }>(sql`select c.id, c.title from public.courses c where c.id in (select e.course_id from ${FROM} where ${scope}) order by lower(c.title), c.id limit 200`),
  ])
  return { enquiries: rows.map(rowOf), total: sums.total, any: sums.everything > 0, courses, perPage: PER_PAGE }
}

export async function countNew(db: Conn, scope: SQL) {
  const [r] = await db.execute<{ n: number }>(sql`select count(*)::int n from public.enquiries e where ${scope} and e.status = 'new'`)
  return r.n
}

const missing = () => new TRPCError({ code: 'NOT_FOUND', message: 'This enquiry was not found.' })

/** One enquiry in `scope`, with everything sent; its note only for someone who may read it (`note`). */
export async function getEnquiry(db: Conn, scope: SQL, ref: string, note: boolean) {
  const [r] = await db.execute<Row>(sql`select ${FIELDS}, e.location, e.preferred_dates, e.message, ${note ? sql`e.note` : sql`null::text`} note, ${VERSION} version from ${FROM} where ${scope} and e.ref = ${ref}`)
  if (!r) throw missing()
  // wiped: the page says its details were removed (no reply link to the marked address, no follow-up)
  return { ...rowOf(r), location: r.location, preferredDates: r.preferred_dates, message: r.message, note: note ? (r.note ?? '') : null, version: r.version, wiped: isWiped(rowOf(r).email) }
}

/** An enquiry whose details were wiped after 24 months (retention.mts): its email is the marked form. ONE rule for every reader. */
export const isWiped = (email: string | null | undefined) => /^removed\+.+@invalid\.invalid$/.test(email ?? '')
export const WIPED_REFUSED = 'Its details were removed after 24 months, so it can’t be changed or passed on.'

export const ENQUIRY_CHANGED = 'This enquiry was changed somewhere else (in another tab, or by someone else) since you opened it. Your changes are not saved. Copy anything you want to keep, then load the latest version.'
type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]

/** Locks one enquiry in `scope` for a change, refusing one saved since the caller read it. */
export async function lockEnquiry(tx: Tx, scope: SQL, ref: string, seen: string) {
  const [e] = await tx.execute<{ id: string; ref: string; status: string; note: string | null; about: string; kind: string; course_id: number | null; version: string; email: string }>(sql`
    select e.id, e.ref, e.status, e.note, e.about, e.kind, e.course_id, e.email, ${VERSION} version from public.enquiries e where ${scope} and e.ref = ${ref} for update`)
  if (!e) throw missing()
  if (e.version !== seen) throw new TRPCError({ code: 'CONFLICT', message: ENQUIRY_CHANGED })
  // wiped after 24 months (review of M5-44, #1, #2): no status or note saved back, and never passed on
  if (isWiped(e.email)) throw new TRPCError({ code: 'BAD_REQUEST', message: WIPED_REFUSED })
  return e
}

/** Saves the status and note. Answers what changed (null: nothing did, so nothing is written or logged). */
export async function saveEnquiry(tx: Tx, scope: SQL, input: z.infer<typeof enquiryChange>) {
  const e = await lockEnquiry(tx, scope, input.ref, input.seen)
  const note = input.note || null
  const status = input.status !== e.status
  const noted = note !== (e.note ?? null)
  if (!status && !noted) return null
  await tx.execute(sql`update public.enquiries set status = ${input.status}, note = ${note}, updated_at = clock_timestamp() where id = ${e.id}::uuid`)
  // what changed, never the note's words: the log can't be changed, and a note may name the person
  return { ref: e.ref, metadata: { ...(status ? { from: e.status, to: input.status } : {}), ...(noted ? { noteChanged: true } : {}) } }
}
