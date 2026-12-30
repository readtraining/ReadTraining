import { randomInt } from 'node:crypto'

import { sql } from '@readtraining/db'
import { z } from 'zod'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'

// Sending an enquiry (M5-28, brief step 8): team training on a provider's dates (`group`) or at the customer's workplace
// (`onsite`), from a course page, /quote, the basket or the home page. Anyone may send one, signed in or not (enquiries.send, on
// publicFormProcedure: the bot check and the public forms' limit).
//
// The form names a course by its number and nothing else about it is believed: who the enquiry goes to and what it is about are
// read here (routeOf). A provider's own course page → that provider. A shared page (several providers' dates) → Read Training, which
// passes it on (C3). A course that isn't public now, or a made-up number → Read Training, never saying why.
// `about` is never the sender's own words: a course's title, a catalogue subject's name, or "General enquiry". So the emails that
// name it (M5-31) can't be made to carry a stranger's text to any address typed in the form.

export const ENQUIRY_KINDS = ['group', 'onsite'] as const
export const GENERAL_ENQUIRY = 'General enquiry'

const digits = (v: string) => v.replace(/\D/g, '')
// one line: a name or company with line breaks or runs of spaces is tidied, never kept as typed
const line = (max: number, over: string) => z.string().transform((v) => v.trim().replace(/\s+/g, ' ')).pipe(z.string().max(max, over))
const LINK = /:\/\/|\bwww\./i
// an optional field left empty is null, never ''
const orNull = <T extends z.ZodTypeAny>(field: T) => field.nullish().transform((v) => (v ? (v as string) : null))

export const enquiryInput = z.object({
  kind: z.enum(ENQUIRY_KINDS, { errorMap: () => ({ message: 'Choose the kind of training.' }) }),
  // the course the page is about (its number), or none (/quote on its own, the home page)
  courseId: z.number().int().min(1).max(999_999_999).nullish(),
  // with no course: the catalogue subject the home page's form names. Only kept when it is one (routeOf)
  about: z.string().trim().max(120, 'Use 120 characters or fewer.').nullish(),
  name: line(100, 'Use 100 characters or fewer.').refine((v) => v.length > 0, 'Enter your name.').refine((v) => !LINK.test(v), 'Enter your name without a web address.'),
  email: z.string().trim().toLowerCase().max(254, 'Enter a valid email address, like name@company.co.uk.').email('Enter a valid email address, like name@company.co.uk.'),
  phone: orNull(
    z
      .string()
      .trim()
      .max(30, 'Enter a phone number, like 07700 900 982, or leave it empty.')
      .refine((v) => !v || (digits(v).length >= 10 && /^[\d\s()+.-]+$/.test(v)), 'Enter a phone number, like 07700 900 982, or leave it empty.'),
  ),
  company: orNull(line(120, 'Use 120 characters or fewer.').refine((v) => !LINK.test(v), 'Enter the company’s name without a web address.')),
  people: z
    .number({ invalid_type_error: 'Enter how many people need training.', required_error: 'Enter how many people need training.' })
    .int('Enter a whole number of 1 or more.')
    .min(1, 'Enter a whole number of 1 or more.')
    .max(1000, 'Enter 1,000 or fewer. For more, tell us in your message.'),
  location: orNull(line(120, 'Use 120 characters or fewer.')),
  preferredDates: orNull(line(200, 'Use 200 characters or fewer.')),
  message: orNull(z.string().trim().max(2000, 'Use 2,000 characters or fewer.')),
})
export type EnquiryInput = z.infer<typeof enquiryInput>

// ---- who it goes to ----------------------------------------------------------------------------------------------------------
export type CourseFacts = {
  id: number
  kind: 'shared' | 'provider'
  title: string
  status: string
  /** it has been public at some time, so its title is no secret */
  published: boolean
  provider: { id: string; name: string; status: string } | null
  parent: { id: number; title: string; status: string } | null
  /** shown in the catalogue and search (a private or unlisted course is opened from its address only) */
  isPublic: boolean
  listed: boolean
}
export type Route = { courseId: number | null; about: string; provider: { id: string; name: string } | null }

/** Who an enquiry goes to and what it is about, from the course as it stands (null: no course named, or none with that number). */
export function routeOf(course: CourseFacts | null, subject: string | null): Route {
  const none: Route = { courseId: null, about: subject ?? GENERAL_ENQUIRY, provider: null }
  if (!course) return none
  // a course never public is treated as no course at all: its title is told to nobody
  if (!course.published) return none
  if (course.kind === 'shared') return course.status === 'live' ? { courseId: course.id, about: course.title, provider: null } : { ...none, about: course.title }
  // a provider's course on a live shared page: the enquiry is about that page, whichever provider runs it. As the course page decides
  // it (onSharedPage, apps/web/app/course/[slug]/page.jsx): a private or unlisted course, or one whose shared page isn't live, keeps
  // its own one-provider page, so its enquiries go to that provider by the own-page rule below (stream 2 review #1, 22 Dec)
  if (course.parent && course.parent.status === 'live' && course.isPublic && course.listed) return { courseId: course.parent.id, about: course.parent.title, provider: null }
  if (course.status === 'live' && course.provider?.status === 'active') return { courseId: course.id, about: course.title, provider: { id: course.provider.id, name: course.provider.name } }
  return { ...none, about: course.title }
}

// ---- saving it ---------------------------------------------------------------------------------------------------------------
const newRef = () => `EQ-${new Date().getUTCFullYear()}-${randomInt(100_000, 1_000_000)}`

/** The provider's bell: its members who read enquiries, inside the change that gave the enquiry to it. Never the person's name. */
export async function ringProvider(tx: Pick<typeof Db, 'execute'>, provider: { id: string; name: string }, e: { ref: string; about: string; people: number | null }) {
  const people = e.people ? `, ${e.people} ${e.people === 1 ? 'person' : 'people'}` : ''
  await addNotice(tx, await providerRecipients(tx, provider.id, 'provider.leads.view'), { kind: 'provider.enquiry', title: `${provider.name}: new team training enquiry ${e.ref} for ${e.about}${people}`, link: `/provider/enquiries/${e.ref}` })
}

/** Saves an enquiry with its reference. `by`: the signed-in sender, or null. Emails and bells go after the commit (M5-31). */
export async function sendEnquiry(db: typeof Db, input: EnquiryInput, by: string | null, ip: string | null) {
  return db.transaction(async (tx) => {
    // the course is held for the save (for share), so one deleted or paused at this moment is decided one way or the other
    const [c] = input.courseId
      ? await tx.execute<{ id: number; kind: 'shared' | 'provider'; title: string; status: string; published: boolean; is_public: boolean; listed: boolean; provider_id: string | null; provider: string | null; provider_status: string | null; parent_id: number | null; parent_title: string | null; parent_status: string | null }>(sql`
          select c.id, c.kind, c.title, c.status::text status, c.published_at is not null published, c.is_public, c.listed, o.id provider_id, o.name provider, o.status::text provider_status,
            p.id parent_id, p.title parent_title, p.status::text parent_status
          from public.courses c left join public.organisations o on o.id = c.organisation_id left join public.courses p on p.id = c.parent_id
          where c.id = ${input.courseId} for share of c`)
      : []
    const [subject] = !c && input.about ? await tx.execute<{ name: string }>(sql`select name from public.categories where active and lower(name) = lower(${input.about}) limit 1`) : []
    const route = routeOf(
      c
        ? {
            id: c.id, kind: c.kind, title: c.title, status: c.status, published: c.published,
            provider: c.provider_id ? { id: c.provider_id, name: c.provider ?? '', status: c.provider_status ?? '' } : null,
            parent: c.parent_id ? { id: c.parent_id, title: c.parent_title ?? '', status: c.parent_status ?? '' } : null,
            isPublic: c.is_public, listed: c.listed,
          }
        : null,
      subject?.name ?? null,
    )
    // a reference taken at the same moment by another enquiry adds nothing: try the next one
    let saved: { id: string; ref: string } | undefined
    while (!saved) {
      ;[saved] = await tx.execute<{ id: string; ref: string }>(sql`
        insert into public.enquiries (ref, kind, course_id, about, provider_id, name, email, phone, company, people, location, preferred_dates, message)
        values (${newRef()}, ${input.kind}, ${route.courseId}, ${route.about}, ${route.provider?.id ?? null}::uuid, ${input.name}, ${input.email}, ${input.phone}, ${input.company}, ${input.people}, ${input.location}, ${input.preferredDates}, ${input.message})
        on conflict (ref) do nothing returning id, ref`)
    }
    // never the person's details: the log can't be changed, and an enquiry's details are removed one day
    await logActivity(tx, {
      actorUserId: by, actorIdentity: by ? 'student' : 'system', organisationId: route.provider?.id ?? null, action: 'enquiry.sent', targetType: 'enquiry', targetId: saved.ref,
      metadata: { enquiry: input.kind, to: route.provider ? 'provider' : 'us', ...(route.courseId ? { courseId: route.courseId } : {}) }, ip,
    })
    if (route.provider) await ringProvider(tx, route.provider, { ref: saved.ref, about: route.about, people: input.people })
    return { id: saved.id, ref: saved.ref, provider: route.provider?.name ?? null }
  })
}
