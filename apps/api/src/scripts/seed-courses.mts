// Sample courses for a DEVELOPMENT or test database, so the public catalogue, the course pages, the provider workspace and the
// admin's approvals have real-looking records before providers type in their own (Milestone 2). It adds three sample providers
// ("… (sample)", no logins), their venues, five shared course pages written as the team would, the providers' courses on them
// (classroom, live online, self-paced) with dates over the next ten weeks, three courses with their own page, one course waiting
// for approval and one draft. Images are the template's sample pictures. Never part of the migrations. On the live project it
// runs only with --live-review (the client's review of Milestone 2, decided 27 October 2026): then it adds just the ten popular
// shared course pages and their providers' courses, no extra, waiting or draft examples. Remove them before a public launch.
// The shared course pages are ReadTraining's own pages, with real words (SIA Door Supervisor has the
// client's), so --remove never deletes them: it takes out only the sample providers, their courses, dates, venues and pictures.
// A shared page with no live provider course is hidden from the site, and shows again when a real provider lists a course on it.
//
//   pnpm --filter @readtraining/api seed:courses            add them (once; it stops if they are already there)
//   pnpm --filter @readtraining/api seed:courses --remove   remove the sample providers and their courses (the shared pages stay)
//   pnpm live --filter @readtraining/api seed:courses --live-review   the review set on the live project (--remove takes the samples out)
//   pnpm live --filter @readtraining/api seed:courses --content       update the words of the courses already there
//   pnpm live --filter @readtraining/api seed:courses --prices        update the prices of their dates
//   pnpm live --filter @readtraining/api seed:courses --plans         give the sample providers their price plans (packages)
//   pnpm live --filter @readtraining/api seed:courses --dates         fresh dates for the sample courses' ways whose dates have passed
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { and, categories, cohorts, courseExams, courseFaqs, courseImages, courses, courseUnits, eq, inArray, organisations, pricePlans, sql, subcategories, topics, venues } from '@readtraining/db'

import { db } from '../lib/db.mjs'
import { logActivity } from '../lib/activity.mjs'
import { COURSE_MEDIA } from '../lib/media.mjs'
import { deadOrderOf, unlinkCourseDeadOrders } from '../lib/bookings.mjs'
import { cheapest, type Tier } from '../modules/provider/plans.mjs'
import { supabase } from '../lib/supabase.mjs'

const env = process.env
const live = !env.DATABASE_URL || env.DATABASE_URL === env.LIVE_DATABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL === env.LIVE_SUPABASE_URL || /readtraining-live/.test(env.DATABASE_URL) || env.VERCEL_ENV === 'production'
const review = process.argv.includes('--live-review')
// only rewrite the details of the shared pages (and the sample providers' courses on them) that are already there
const contentOnly = process.argv.includes('--content')
// only set the prices of the sample providers' dates that are already there (from OFFERS below)
const pricesOnly = process.argv.includes('--prices')
// only give the sample providers already there their price plans (data/sample-price-plans.json) and put their courses on them
const plansOnly = process.argv.includes('--plans')
// only give the sample providers' courses already there new dates for a way whose dates have all passed (from OFFERS below)
const datesOnly = process.argv.includes('--dates')
// --prices and --dates only look up the sample providers and venues already there (nothing is added but their prices or dates)
const lookupOnly = pricesOnly || datesOnly
if (live && !review && !contentOnly && !pricesOnly && !plansOnly && !datesOnly && !process.argv.includes('--remove')) {
  console.error('seed:courses is for development and test databases only. For the client review on live, add --live-review.')
  process.exit(1)
}
if (live) console.log('LIVE project: sample courses for the review (remove them before a public launch with --remove).')
if (!supabase) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed in .env (the sample pictures are uploaded).')
  process.exit(1)
}

const PROVIDERS = [
  { slug: 'harbour-training-group-sample', name: 'Harbour Training Group (sample)', headline: 'Security and first aid training across the North West', city: 'Manchester' },
  { slug: 'kestrel-safety-training-sample', name: 'Kestrel Safety Training (sample)', headline: 'Construction and health and safety courses in the Midlands and London', city: 'Birmingham' },
  { slug: 'apex-skills-academy-sample', name: 'Apex Skills Academy (sample)', headline: 'Hospitality, business and online learning', city: 'London' },
]
const SHARED_SLUGS = ['sia-door-supervisor', 'emergency-first-aid-at-work', 'cscs-green-card', 'iosh-managing-safely', 'level-2-food-hygiene', 'sia-door-supervisor-refresher-training', 'sia-cctv-operator-training', 'citb-smsts', 'citb-sssts', 'personal-licence-aplh']

const remove = process.argv.includes('--remove')
const provRows = await db.select({ id: organisations.id }).from(organisations).where(inArray(organisations.slug, PROVIDERS.map((p) => p.slug)))
// every stored file under a folder of the course pictures (each course has its own folder)
async function filesUnder(folder: string) {
  const out: string[] = []
  const { data } = await supabase!.storage.from(COURSE_MEDIA).list(folder, { limit: 1000 })
  for (const f of data ?? []) {
    if (f.id) out.push(`${folder}/${f.name}`)
    else out.push(...(await filesUnder(`${folder}/${f.name}`)))
  }
  return out
}
if (remove) {
  const orgIds = provRows.map((p) => p.id)
  if (orgIds.length) {
    // money records are kept: a sample provider with an order or payout (a staff booking made while trying it out) stays, and is
    // sorted out by hand first. A failed or abandoned checkout took no money and doesn't count (as remove-test-content)
    const ids = sql.join(orgIds.map((o) => sql`${o}::uuid`), sql`, `)
    const [m] = await db.execute<{ orders: number; payouts: number }>(sql`
      select (select count(*)::int from public.orders r where (r.provider_id in (${ids}) or r.course_id in (select id from public.courses where organisation_id in (${ids}))) and not ${deadOrderOf('r')}) orders,
             (select count(*)::int from public.payouts p where p.provider_id in (${ids})) payouts`)
    if (m.orders || m.payouts) {
      console.error(`The sample providers have ${m.orders} orders and ${m.payouts} payouts. Money records are kept, so nothing was removed.`)
      process.exit(1)
    }
    const files = (await Promise.all(orgIds.map((o) => filesUnder(`${o}/courses`)))).flat()
    // all or nothing, each provider's removal logged with it: its courses (their dates, units, exams, FAQs and picture rows go
    // with them), venues, any price plans made on it while it was tried out, then the provider (its team rows go with it)
    await db.transaction(async (tx) => {
      for (const o of orgIds) {
        // its failed or abandoned checkouts let go of its dates first, then go with it (an order points at its provider); never
        // one with a refund or dispute attached
        const [held] = await tx.execute<{ n: number }>(sql`
          select count(*)::int n from public.orders r where r.provider_id = ${o}::uuid and ${deadOrderOf('r')}
            and (exists (select 1 from public.refunds f where f.order_id = r.id) or exists (select 1 from public.disputes d where d.order_id = r.id))`)
        if (held.n) throw new Error(`A sample provider has ${held.n} unpaid checkout${held.n === 1 ? '' : 's'} with a refund or dispute recorded. Sort those out in the admin first; nothing was removed.`)
        for (const c of await tx.select({ id: courses.id }).from(courses).where(eq(courses.organisationId, o))) await unlinkCourseDeadOrders(tx, c.id)
        await tx.execute(sql`delete from public.orders r where r.provider_id = ${o}::uuid and ${deadOrderOf('r')}`)
        const gone = await tx.delete(courses).where(eq(courses.organisationId, o)).returning({ id: courses.id })
        await tx.delete(venues).where(eq(venues.organisationId, o))
        await tx.delete(pricePlans).where(eq(pricePlans.organisationId, o))
        const [org] = await tx.delete(organisations).where(eq(organisations.id, o)).returning({ name: organisations.name, slug: organisations.slug })
        await logActivity(tx, { actorIdentity: 'system', organisationId: o, action: 'system.test_content_removed', targetType: 'organisation', targetId: o, metadata: { name: org?.name, slug: org?.slug, courses: gone.length, by: 'seed:courses --remove' } })
      }
    })
    // the pictures' files, once the rows are gone
    if (files.length) await supabase.storage.from(COURSE_MEDIA).remove(files)
  }
  // the shared course pages stay, with their words and pictures: hidden until a real provider lists a course on one
  const pages = await db.select({ slug: courses.slug }).from(courses).where(sql`${courses.slug} in ${SHARED_SLUGS} and ${courses.kind} = 'shared'`)
  console.log(`Removed ${orgIds.length} sample providers and their courses. The ${pages.length} shared course pages stay (hidden until a real provider lists a course on one): ${pages.map((p) => p.slug).join(', ')}.`)
  process.exit(0)
}
// --plans: the sample providers' price plans (packages), as made on the development database (data/sample-price-plans.json):
// each plan is added to its provider (or, when one of that name is there, its packages are set again), then the provider's
// courses named with it go on it: their upcoming dates, or the self-paced option. A date or course on a plan is priced at the
// plan's cheapest package, as when a provider picks it (plans.mts). Only the three sample providers are touched, so --remove
// takes it all out with them. Run it again any time: nothing is added twice.
//   pnpm live --filter @readtraining/api seed:courses --plans
if (plansOnly) {
  type SamplePlan = { provider: string; name: string; tiers: Tier[]; dateCourses: string[]; selfPacedCourses: string[] }
  const plans = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'data', 'sample-price-plans.json'), 'utf8')) as SamplePlan[]
  const counts = await db.transaction(async (tx) => {
    const n = { plans: 0, dates: 0, selfPaced: 0, skipped: [] as string[] }
    for (const p of plans) {
      if (!PROVIDERS.some((x) => x.slug === p.provider)) continue
      const [org] = await tx.select({ id: organisations.id }).from(organisations).where(eq(organisations.slug, p.provider))
      if (!org) {
        n.skipped.push(`${p.name} (${p.provider} is not on this database)`)
        continue
      }
      const [had] = await tx.select({ id: pricePlans.id }).from(pricePlans).where(and(eq(pricePlans.organisationId, org.id), eq(pricePlans.name, p.name)))
      const planId = had
        ? (await tx.update(pricePlans).set({ tiers: p.tiers, archivedAt: null, updatedAt: new Date() }).where(eq(pricePlans.id, had.id)).returning({ id: pricePlans.id }))[0].id
        : (await tx.insert(pricePlans).values({ organisationId: org.id, name: p.name, tiers: p.tiers }).returning({ id: pricePlans.id }))[0].id
      n.plans++
      const from = cheapest(p.tiers)
      for (const slug of p.dateCourses) {
        const [c] = await tx.select({ id: courses.id }).from(courses).where(and(eq(courses.slug, slug), eq(courses.organisationId, org.id)))
        if (!c) {
          n.skipped.push(`${slug} (not on this database)`)
          continue
        }
        const done = await tx.update(cohorts).set({ planId, ...from, updatedAt: new Date() }).where(sql`${cohorts.courseId} = ${c.id} and ${cohorts.cancelledAt} is null and ${cohorts.endsOn} >= current_date`).returning({ id: cohorts.id })
        n.dates += done.length
      }
      for (const slug of p.selfPacedCourses) {
        const done = await tx.update(courses).set({ planId, pricePence: from.pricePence, updatedAt: new Date() }).where(sql`${courses.slug} = ${slug} and ${courses.organisationId} = ${org.id} and 'self-paced' = any(${courses.methods})`).returning({ id: courses.id })
        if (done.length) n.selfPaced++
        else n.skipped.push(`${slug} (not on this database, or not self-paced)`)
      }
    }
    return n
  })
  console.log(`Price plans: ${counts.plans} added or updated; ${counts.dates} upcoming dates and ${counts.selfPaced} self-paced courses put on them.`)
  if (counts.skipped.length) console.log(`Left out: ${counts.skipped.join('; ')}.`)
  process.exit(0)
}
if (provRows.length && !contentOnly && !lookupOnly) {
  console.log('The sample courses are already there. Run with --remove first to add them again (or --content to update their details).')
  process.exit(0)
}

// ---- catalogue places ---------------------------------------------------------------------------------------------------
const place = async (cat: string, sub: string, topic?: string) => {
  const [c] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, cat))
  const [s] = c ? await db.select({ id: subcategories.id }).from(subcategories).where(sql`${subcategories.slug} = ${sub} and ${subcategories.categoryId} = ${c.id}`) : []
  if (!c || !s) throw new Error(`The catalogue list has no ${cat} › ${sub}. Run the catalogue migrations first.`)
  const [tp] = topic ? await db.select({ id: topics.id }).from(topics).where(sql`${topics.slug} = ${topic} and ${topics.subcategoryId} = ${s.id}`) : []
  if (topic && !tp) throw new Error(`The catalogue list has no ${cat} › ${sub} › ${topic}.`)
  return { categoryId: c.id, subcategoryId: s.id, topicId: tp?.id ?? null }
}

// ---- pictures: the template's sample cards, uploaded to the course's folder -----------------------------------------------
const here = dirname(fileURLToPath(import.meta.url))
const card = (n: number) => readFileSync(join(here, '../../../web/public/assets/img/coursesCards', `${n}.png`))
async function picture(courseId: number, folder: string, n: number, alt: string) {
  const path = `${folder}/${randomUUID()}.png`
  // three tries: a slow connection can drop one upload
  let error: { message: string } | null = null
  for (let i = 0; i < 3; i++) {
    ;({ error } = await supabase!.storage.from(COURSE_MEDIA).upload(path, card(n), { contentType: 'image/png', upsert: true }))
    if (!error) break
  }
  if (error) throw new Error(`Picture upload failed: ${error.message}`)
  await db.insert(courseImages).values({ courseId, position: 0, path, alt })
}

// ---- dates ----------------------------------------------------------------------------------------------------------------
const DAY = 86400000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
// the first weekday on or after `days` from today
const weekday = (days: number) => {
  let t = Date.now() + days * DAY
  while ([0, 6].includes(new Date(t).getUTCDay())) t += DAY
  return t
}
// a run of `len` consecutive weekdays from `start`
const run = (start: number, len: number, from = '09:30', to = '16:30') => {
  const out: { date: string; end: string; from: string; to: string }[] = []
  let t = start
  while (out.length < len) {
    if (![0, 6].includes(new Date(t).getUTCDay())) out.push({ date: iso(t), end: iso(t), from, to })
    t += DAY
  }
  return out
}

type Content = { seoTitle?: string; seoDescription?: string; summary: string; description: string; audience: string; entry: string; outcomes: string[]; features: string[]; units: [string, string][]; exams?: [string, string, string][]; faqs: [string, string][] }
async function writeContent(courseId: number, c: Content) {
  await db.update(courses).set({ summary: c.summary, description: c.description, audience: c.audience, entryRequirements: c.entry, outcomes: c.outcomes, features: c.features }).where(eq(courses.id, courseId))
  await db.insert(courseUnits).values(c.units.map(([title, body], i) => ({ courseId, position: i, title, body })))
  if (c.exams?.length) await db.insert(courseExams).values(c.exams.map(([unit, passMark, duration], i) => ({ courseId, position: i, unit, passMark, duration })))
  await db.insert(courseFaqs).values(c.faqs.map(([question, answer], i) => ({ courseId, position: i, question, answer })))
}

// ---- the shared pages ----------------------------------------------------------------------------------------------------
const SHARED: { slug: string; title: string; cat: string; sub: string; topic?: string; level: string; img: number; content: Content }[] = [
  {
    slug: 'sia-door-supervisor', title: 'SIA Door Supervisor', cat: 'security', sub: 'sia-licence-training', topic: 'door-supervisor', level: 'beginner', img: 1,
    content: {
      seoTitle: 'SIA Door Supervisor Course | Book Dates Across the UK',
      seoDescription: 'Book your SIA Door Supervisor training with approved UK providers. 6-day Level 2 course, dates nationwide, no booking fee, flexible payment and group bookings for businesses.',
      summary: 'Compare and book SIA Door Supervisor training with approved providers near you. Earn the Level 2 qualification you need to apply for your SIA Door Supervisor licence, and start working in clubs, bars, events, retail and corporate security.',
      description: "In the UK, anyone working as a door supervisor, or carrying out manned guarding at licensed premises, must hold a licence from the Security Industry Authority (SIA), the government body that regulates private security. Before you can apply, you need to pass an SIA-approved training qualification.\n\nThis 6-day course leads to the Level 2 Award for Door Supervisors in the Private Security Industry (SCQF Level 6 in Scotland), awarded by Ofqual-regulated awarding bodies. You'll learn the law, conflict management, searching, arrest procedures, safeguarding vulnerable people and safe physical intervention skills, through a mix of classroom teaching, role-play and hands-on practice.\n\nPass your assessments, apply to the SIA, and you'll be ready to work in one of the UK's busiest and most flexible industries.",
      audience: '',
      entry: "Check you meet these SIA requirements before your course starts: training providers must turn away learners who don't.\n\nYou must be at least 18 to take the course and apply for a licence.\n\nYou need a valid Emergency First Aid at Work (EFAW) certificate, or an equivalent, with at least 12 months left on it when your course starts. If you don't have one, add a first aid course to your booking.\n\nYou must be able to read, write, speak and understand English well enough to work safely. Your provider will check this before or at the start of training.\n\nBring original identity documents on day one, for example a passport or driving licence plus a proof of address. The exact list is in your booking confirmation.\n\nA criminal record doesn't automatically stop you getting a licence: the SIA assesses each case. Use the SIA's online criminal record indicator on GOV.UK before you book, or talk to our team. You also need the right to work in the UK.",
      outcomes: ['The law that applies to door supervisors and the private security industry', 'Conflict management: assessing risk and calming tension', 'Searching people and property correctly', 'Arrest procedures and your powers of arrest', 'Safeguarding vulnerable people, with terrorism and drugs awareness', 'Safe physical intervention skills to protect yourself and others'],
      features: ['Classroom, full-time', 'Level 2 Award (Ofqual regulated)', '4 exams + practical assessments', 'Licence valid 3 years', 'Same-day results at most centres', 'Free mock exams and study guide', 'Minimum age 18', '£204 SIA licence fee'],
      units: [['Principles of working in the private security industry', 'How the private security industry works and the role of the SIA\nLaws that apply to licensable security activity\nHealth and safety and safe working practices\nFire safety awareness and emergency procedures\nCommunication skills and customer care\nTerrorism awareness and keeping vulnerable people safe'], ['Principles of working as a door supervisor', 'The role and responsibilities of a door supervisor\nCivil and criminal law, and your powers of arrest\nSearching people and property correctly\nDrugs awareness and handling drug-related incidents\nRecording incidents and preserving crime scenes\nLicensing law and social responsibility\nAdmission policies, crowd safety and emergency procedures'], ['Application of conflict management', 'Recognising and assessing risk in conflict situations\nCommunication techniques to de-escalate tension\nProblem-solving to resolve conflict safely\nReflecting and learning after an incident'], ['Application of physical intervention skills', 'When physical intervention is lawful, and its risks\nReducing the risk of harm to everyone involved\nNon-aggressive techniques to protect yourself and others\nNon-pain-compliant holding, standing and escorting methods\nGood practice and reporting after an intervention']],
      exams: [['Principles of working in the private security industry', '70% (51/72)', '110 mins'], ['Principles of working as a door supervisor', '70% (35/50)', '75 mins'], ['Application of conflict management', '70% (14/20)', '30 mins'], ['Application of physical intervention skills', '80% (24/30)', '45 mins'], ['Practical assessments: searching, conflict management and physical intervention', 'Observed by trainer', 'On course']],
      faqs: [['How long is the SIA Door Supervisor course?', 'The course runs over 6 consecutive days in a classroom, usually from around 8am to 6pm. Some providers set pre-course reading or e-learning too.'], ['Can I take the Door Supervisor course online?', 'No. The SIA requires the physical intervention and practical elements to be delivered face to face, so the course is classroom-based. You can use our free online mock tests before and during the course.'], ['What happens if I fail an exam?', 'You can resit. Resit arrangements and any fees depend on the provider, so check the details of your chosen date before you book: many providers include free resits.'], ['How much is the SIA licence and how long does it last?', "The SIA licence application fee is £204 (from 1 April 2026), paid directly to the SIA. A Door Supervisor licence lasts 3 years. To renew, you'll need to complete the Door Supervisor refresher training."], ['Can I change or cancel my booking?', "Yes. Changes and cancellations follow your training provider's booking and cancellation terms, which you can read before you book."]],
    },
  },
  {
    slug: 'emergency-first-aid-at-work', title: 'Emergency First Aid at Work', cat: 'first-aid', sub: 'workplace-first-aid', topic: 'emergency-first-aid-at-work', level: 'beginner', img: 5,
    content: {
      summary: 'A one-day course that qualifies you as an emergency first aider at work, valid for three years.',
      description: 'Emergency First Aid at Work (EFAW) teaches what to do in the first minutes of an emergency at work, until help arrives.\n\nYou practise CPR on manikins, use a defibrillator, and learn to deal with bleeding, choking, burns and shock. It meets the Health and Safety Executive guidance for workplaces with lower risks.',
      audience: 'Anyone named as an emergency first aider at work, and people who need the qualification for an SIA licence.',
      entry: 'None. You need to be able to kneel on the floor to practise CPR.',
      outcomes: ['Give CPR to an adult', 'Use a defibrillator', 'Help someone who is choking', 'Control bleeding', 'Treat burns and shock', 'Put someone in the recovery position'],
      features: ['1 day', 'Valid 3 years', 'HSE guidance'],
      units: [['The role of the first aider', 'What a first aider does\nKeeping yourself safe'], ['Life support', 'CPR\nUsing a defibrillator\nRecovery position'], ['Injuries', 'Bleeding\nBurns\nShock\nMinor injuries']],
      exams: [['Practical assessment', 'Pass', 'Through the day'], ['Multiple-choice questions', '70%', '20 minutes']],
      faqs: [['Does this count for an SIA licence?', 'Yes. The SIA accepts this qualification for door supervisor and security guard licences.']],
    },
  },
  {
    slug: 'cscs-green-card', title: 'CSCS Green Card (Level 1 Health and Safety)', cat: 'construction', sub: 'cscs-cards', topic: 'labourer', level: 'beginner', img: 9,
    content: {
      summary: 'The Level 1 health and safety award you need for a CSCS Labourer (Green) card, in one day.',
      description: 'This course leads to the Level 1 Award in Health and Safety in a Construction Environment. With it, and a pass in the CITB Health, Safety and Environment test, you can apply for the CSCS Labourer card.\n\nYou learn the main risks on a building site and how to work safely.',
      audience: 'People starting work as labourers on construction sites.',
      entry: 'None. Bring photo ID.',
      outcomes: ['Spot the main hazards on a building site', 'Work safely at height and with tools', 'Know your rights and duties', 'Report accidents and near misses'],
      features: ['1 day', 'Leads to the CSCS Green Card'],
      units: [['Health and safety on site', 'The law\nRisk assessments\nAccidents and reporting'], ['Common hazards', 'Working at height\nManual handling\nNoise and dust']],
      exams: [['Multiple-choice paper', '80%', '30 minutes']],
      faqs: [['Do I also need the HS&E test?', 'Yes. CSCS asks for this award and a pass in the CITB Health, Safety and Environment test.']],
    },
  },
  {
    slug: 'iosh-managing-safely', title: 'IOSH Managing Safely', cat: 'health-and-safety', sub: 'iosh-and-nebosh', topic: 'iosh-managing-safely', level: 'intermediate', img: 3,
    content: {
      summary: 'The leading health and safety certificate for managers and supervisors, over four days or live online.',
      description: 'IOSH Managing Safely gives managers what they need to handle health and safety in their team: assessing risks, controlling them, investigating incidents and measuring how well things work.\n\nThe course ends with a short exam and a workplace risk assessment project.',
      audience: 'Managers and supervisors in any sector.',
      entry: 'None.',
      outcomes: ['Assess and control risks', 'Understand your legal responsibilities', 'Investigate incidents', 'Measure health and safety performance'],
      features: ['4 days', 'IOSH certificate'],
      units: [['Introducing managing safely', ''], ['Assessing risks', ''], ['Controlling risks', ''], ['Understanding your responsibilities', ''], ['Understanding hazards', ''], ['Investigating incidents', ''], ['Measuring performance', '']],
      exams: [['Multiple-choice and short-answer exam', '60%', '45 minutes'], ['Risk assessment project', 'Pass', 'Two weeks after the course']],
      faqs: [['Does the certificate expire?', 'No, but IOSH recommends a refresher every three years.']],
    },
  },
  {
    slug: 'level-2-food-hygiene', title: 'Level 2 Food Hygiene and Safety', cat: 'hospitality', sub: 'food-safety', topic: 'level-2-food-hygiene', level: 'beginner', img: 8,
    content: {
      summary: 'Food hygiene for anyone who handles food at work, online at your own pace.',
      description: 'This online course covers the food safety knowledge expected of food handlers in catering, retail and manufacturing.\n\nWork through it at your own pace and take the test online when you are ready.',
      audience: 'Food handlers in kitchens, cafés, shops and factories.',
      entry: 'None.',
      outcomes: ['Keep food safe from contamination', 'Store and cook food at safe temperatures', 'Keep yourself and your workplace clean', 'Know the law on food safety'],
      features: ['Self-paced', 'Certificate on completion'],
      units: [['Food safety law', ''], ['Contamination and how to stop it', ''], ['Temperature control', ''], ['Cleaning and personal hygiene', '']],
      exams: [['Online multiple-choice test', '75%', '30 minutes']],
      faqs: [['How long do I have?', 'You can take as long as you need. Most learners finish in about three hours.']],
    },
  },
  // the courses with a mock test on the site (data/testPrep.js mockTestCourses picks them by topic)
  {
    slug: 'sia-door-supervisor-refresher-training', title: 'SIA Door Supervisor Refresher Training', cat: 'security', sub: 'sia-refresher', topic: 'door-supervisor-refresher', level: 'beginner', img: 2,
    content: {
      summary: 'The refresher training you need before you renew an SIA door supervisor licence.',
      description: 'Door supervisors renewing their licence must complete refresher training first.\n\nThe course refreshes the law and good practice, covers terror threats and how to respond to them, and updates your physical intervention skills. You also need a valid first aid certificate.',
      audience: 'Licensed door supervisors whose licence is due for renewal.',
      entry: 'A current or recently expired SIA door supervisor licence, photo ID and a valid Emergency First Aid at Work certificate.',
      outcomes: ['Apply the current law in your role', 'Recognise and respond to terror threats', 'Use physical intervention safely', 'Keep yourself and the public safe'],
      features: ['Licence renewal', 'Physical intervention included'],
      units: [['Principles of terror threat awareness', 'Threat levels\nSpotting hostile planning\nWhat to do'], ['Physical intervention refresher', 'Safe holds and escorts\nReducing the risk of harm']],
      exams: [['Multiple-choice paper', '70%', '30 minutes'], ['Physical intervention (practical)', 'Pass', '45 minutes']],
      faqs: [['Do I need a first aid certificate?', 'Yes. You need a valid Emergency First Aid at Work certificate before you can take the refresher.']],
    },
  },
  {
    slug: 'sia-cctv-operator-training', title: 'SIA CCTV Operator Training', cat: 'security', sub: 'sia-licence-training', topic: 'cctv-operator', level: 'beginner', img: 10,
    content: {
      summary: 'The Level 2 qualification you need for an SIA public space surveillance (CCTV) licence.',
      description: 'This course leads to the Level 2 Award for CCTV Operators (Public Space Surveillance), the qualification the SIA asks for before it issues a CCTV licence.\n\nYou learn how CCTV control rooms work, the laws on surveillance and privacy, and how to operate cameras and record incidents properly.',
      audience: 'People who want to work in CCTV control rooms for councils, shopping centres, transport hubs and venues.',
      entry: 'You must be 18 or over and bring photo ID on the first day.',
      outcomes: ['Explain how the private security industry works', 'Use CCTV equipment correctly', 'Follow the law on surveillance and personal data', 'Record and report incidents', 'Work with the police and other services'],
      features: ['SIA licence-linked', 'Practical assessment'],
      units: [['Principles of working in the private security industry', ''], ['Principles and practices of working as a CCTV operator', ''], ['Practical operation of CCTV equipment', '']],
      exams: [['Principles of working in the private security industry', '70%', '75 minutes'], ['Working as a CCTV operator', '70%', '60 minutes'], ['Practical CCTV assessment', 'Pass', '30 minutes']],
      faqs: [['How long is the licence valid?', 'An SIA CCTV licence lasts three years.']],
    },
  },
  {
    slug: 'citb-smsts', title: 'CITB Site Management Safety Training Scheme (SMSTS)', cat: 'construction', sub: 'site-safety', topic: 'citb-smsts', level: 'advanced', img: 12,
    content: {
      summary: 'The five-day CITB course for site managers who plan, organise and control construction work safely.',
      description: 'SMSTS covers the law and good practice a site manager needs to run a safe site.\n\nIt includes risk assessments, method statements, the Construction (Design and Management) Regulations and how to lead a site team safely, with an exam on the last day.',
      audience: 'Site managers, project managers, supervisors moving into management, and construction business owners.',
      entry: 'None, but you should already work in a supervisory role on site. Bring photo ID.',
      outcomes: ['Apply the main construction health and safety law', 'Write and check risk assessments and method statements', 'Plan safe work on site', 'Lead and monitor your site team'],
      features: ['5 days', 'CITB certificate valid 5 years'],
      units: [['Health and safety law', ''], ['Managing risk', ''], ['The CDM Regulations', ''], ['Site hazards and controls', ''], ['Leading a safe site', '']],
      exams: [['Multiple-choice and short-answer exam', 'Set by CITB', 'On the last day']],
      faqs: [['How long is SMSTS valid?', 'Five years. You take a two-day refresher before it runs out.']],
    },
  },
  {
    slug: 'citb-sssts', title: 'CITB Site Supervisor Safety Training Scheme (SSSTS)', cat: 'construction', sub: 'site-safety', topic: 'citb-sssts', level: 'intermediate', img: 11,
    content: {
      summary: 'The two-day CITB course for supervisors who look after safety on site.',
      description: 'SSSTS gives supervisors the knowledge to work safely and keep their team safe.\n\nYou learn the law, how to spot and control hazards and how to brief your team, with an exam at the end of the second day.',
      audience: 'Supervisors, foremen and team leaders on construction sites.',
      entry: 'None. Bring photo ID.',
      outcomes: ['Understand your duties as a supervisor', 'Spot and control common site hazards', 'Run toolbox talks', 'Check that work is done safely'],
      features: ['2 days', 'CITB certificate valid 5 years'],
      units: [['Legal duties', ''], ['Hazards on site', ''], ['Briefing your team', '']],
      exams: [['Multiple-choice exam', 'Set by CITB', 'End of day 2']],
      faqs: [['How long is SSSTS valid?', 'Five years, then a one-day refresher.']],
    },
  },
  {
    slug: 'personal-licence-aplh', title: 'Personal Licence (Level 2 Award for Personal Licence Holders)', cat: 'hospitality', sub: 'licensing', topic: 'aplh', level: 'beginner', img: 7,
    content: {
      summary: 'The one-day qualification that is the first step to a personal licence to sell alcohol.',
      description: 'In England and Wales you need a personal licence to authorise the sale of alcohol, and this qualification is the first step.\n\nYou learn the Licensing Act, the licensing objectives, the duties of a licence holder and the rules on selling to children. After passing, you apply to your local council.',
      audience: 'Pub, bar, shop and restaurant managers, and anyone who will authorise alcohol sales.',
      entry: 'You must be 18 or over and bring photo ID.',
      outcomes: ['Explain the four licensing objectives', 'Know the duties of a personal licence holder', 'Refuse sales to children and drunk customers', 'Know the penalties for breaking the law'],
      features: ['1 day', 'Exam on the day'],
      units: [['Licensing law and the objectives', ''], ['Duties of a licence holder', ''], ['Protecting children and the public', '']],
      exams: [['Multiple-choice exam', '28 of 40', '40 minutes']],
      faqs: [['What happens after I pass?', 'You apply to your local council with your certificate, a basic criminal record check and photos.']],
    },
  },
]
// --content: rewrite the words of the shared pages that are already there (summary, description, who it's for, entry,
// outcomes, features, units, exams, FAQs and the search-engine words), and of the sample providers' courses on them, from
// SHARED below. Nothing is added or removed: no courses, dates, venues or pictures; a real provider's course is never touched.
//   pnpm live --filter @readtraining/api seed:courses --content
if (contentOnly) {
  const sampleOrgs = (await db.select({ id: organisations.id }).from(organisations).where(inArray(organisations.slug, PROVIDERS.map((p) => p.slug)))).map((o) => o.id)
  let pages = 0
  let offers = 0
  for (const s of SHARED) {
    const [page] = await db.select({ id: courses.id }).from(courses).where(sql`${courses.slug} = ${s.slug} and ${courses.kind} = 'shared'`)
    if (!page) continue
    const mine = sampleOrgs.length ? await db.select({ id: courses.id }).from(courses).where(and(eq(courses.parentId, page.id), inArray(courses.organisationId, sampleOrgs))) : []
    for (const id of [page.id, ...mine.map((m) => m.id)]) {
      await db.delete(courseUnits).where(eq(courseUnits.courseId, id))
      await db.delete(courseExams).where(eq(courseExams.courseId, id))
      await db.delete(courseFaqs).where(eq(courseFaqs.courseId, id))
      await writeContent(id, s.content)
    }
    await db.update(courses).set({ seoTitle: s.content.seoTitle ?? `${s.title} course`, seoDescription: s.content.seoDescription ?? s.content.summary }).where(eq(courses.id, page.id))
    pages++
    offers += mine.length
  }
  console.log(`Updated the details of ${pages} shared course pages and ${offers} sample provider courses on them.`)
  process.exit(0)
}

// ---- providers and venues -------------------------------------------------------------------------------------------------
const orgs: Record<string, string> = {}
for (const p of PROVIDERS) {
  if (lookupOnly) {
    const [o] = await db.select({ id: organisations.id }).from(organisations).where(eq(organisations.slug, p.slug))
    if (o) orgs[p.slug] = o.id
    continue
  }
  const [o] = await db
    .insert(organisations)
    .values({ type: 'provider', name: p.name, slug: p.slug, status: 'active', headline: p.headline, city: p.city, bio: `${p.name.replace(' (sample)', '')} is a sample provider. Its courses show how real providers' courses look while the site is being reviewed.`, bookingTerms: 'Pay in full when you book. Your place is confirmed by email.', cancellationPolicy: 'Cancel up to 14 days before the start for a full refund. After that, you can move to another date once for free.' })
    .returning({ id: organisations.id })
  orgs[p.slug] = o.id
}
const [harbour, kestrel, apex] = PROVIDERS.map((p) => orgs[p.slug])
const venue = async (org: string, name: string, street: string, city: string, postcode: string, lat: number, lng: number) =>
  lookupOnly
    ? (org ? (await db.select({ id: venues.id }).from(venues).where(and(eq(venues.organisationId, org), eq(venues.name, name))))[0]?.id : undefined)
    : (await db.insert(venues).values({ organisationId: org, name, street, city, postcode, lat, lng }).returning({ id: venues.id }))[0].id
const V = {
  man: await venue(harbour, 'Harbour Manchester Centre', '1 Piccadilly', 'Manchester', 'M1 1AE', 53.4835, -2.2312),
  liv: await venue(harbour, 'Harbour Liverpool Rooms', '12 Hanover Street', 'Liverpool', 'L1 3DN', 53.4031, -2.9857),
  bir: await venue(kestrel, 'Kestrel Birmingham', '5 Colmore Row', 'Birmingham', 'B3 2BJ', 52.4815, -1.8992),
  ldnK: await venue(kestrel, 'Kestrel London Bridge', '20 Tooley Street', 'London', 'SE1 2PF', 51.5048, -0.0853),
  ldnA: await venue(apex, 'Apex Clerkenwell', '30 St John Street', 'London', 'EC1M 4AY', 51.5213, -0.1022),
  lds: await venue(apex, 'Apex Leeds', '8 Park Row', 'Leeds', 'LS1 5HD', 53.7987, -1.5469),
}

const sharedIds: Record<string, number> = {}
for (const s of lookupOnly ? [] : SHARED) {
  const [kept] = await db.select({ id: courses.id }).from(courses).where(sql`${courses.slug} = ${s.slug} and ${courses.kind} = 'shared'`)
  if (kept) {
    // a page --remove kept (someone else's course sits on it): reuse it, and give it its picture back if the file is gone
    sharedIds[s.slug] = kept.id
    const imgs = await db.select({ id: courseImages.id, path: courseImages.path }).from(courseImages).where(eq(courseImages.courseId, kept.id))
    const present = new Set(await filesUnder(`shared/courses/${kept.id}`))
    const gone = imgs.filter((i) => !present.has(i.path))
    if (gone.length) await db.delete(courseImages).where(inArray(courseImages.id, gone.map((i) => i.id)))
    if (imgs.length === gone.length) await picture(kept.id, `shared/courses/${kept.id}`, s.img, s.title)
    continue
  }
  const [c] = await db
    .insert(courses)
    .values({ kind: 'shared', slug: s.slug, title: s.title, ...(await place(s.cat, s.sub, s.topic)), level: s.level, status: 'live', publishedAt: new Date(Date.now() - 30 * DAY), seoTitle: s.content.seoTitle ?? `${s.title} course`, seoDescription: s.content.seoDescription ?? s.content.summary })
    .returning({ id: courses.id })
  sharedIds[s.slug] = c.id
  await writeContent(c.id, s.content)
  await picture(c.id, `shared/courses/${c.id}`, s.img, s.title)
}

// ---- providers' courses --------------------------------------------------------------------------------------------------
// `method` is the course's primary learning option and `also` its other ones; a date is taught the primary way unless it says
// (`method`). `price` is the self-paced option's price.
type Method = 'classroom' | 'live-online' | 'self-paced'
type Offer = { org: string; title: string; slug: string; shared?: string; cat: string; sub: string; topic?: string; level: string; method: Method; also?: Method[]; img: number; status?: 'live' | 'pending' | 'draft'; price?: number; dates?: { start: number; len: number; venue?: string; price: number; was?: number; cap?: number; method?: 'classroom' | 'live-online' }[]; content?: Content; skillSaver?: boolean }
const sharedContent = (slug: string) => SHARED.find((s) => s.slug === slug)!.content
const OFFERS: Offer[] = [
  { org: harbour, title: 'SIA Door Supervisor (Manchester and Liverpool)', slug: 'harbour-sia-door-supervisor', shared: 'sia-door-supervisor', cat: 'security', sub: 'sia-licence-training', topic: 'door-supervisor', level: 'beginner', method: 'classroom', img: 1, skillSaver: true, dates: [{ start: 7, len: 6, venue: V.man, price: 26499 }, { start: 21, len: 6, venue: V.liv, price: 24999, was: 29999 }, { start: 42, len: 6, venue: V.man, price: 26499 }] },
  { org: kestrel, title: 'SIA Door Supervisor (Birmingham and London)', slug: 'kestrel-sia-door-supervisor', shared: 'sia-door-supervisor', cat: 'security', sub: 'sia-licence-training', topic: 'door-supervisor', level: 'beginner', method: 'classroom', img: 2, dates: [{ start: 10, len: 6, venue: V.bir, price: 25999 }, { start: 28, len: 6, venue: V.ldnK, price: 26999 }] },
  { org: harbour, title: 'Emergency First Aid at Work', slug: 'harbour-emergency-first-aid-at-work', shared: 'emergency-first-aid-at-work', cat: 'first-aid', sub: 'workplace-first-aid', topic: 'emergency-first-aid-at-work', level: 'beginner', method: 'classroom', img: 5, dates: [{ start: 5, len: 1, venue: V.man, price: 7900, was: 9500 }, { start: 12, len: 1, venue: V.liv, price: 7500 }, { start: 26, len: 1, venue: V.man, price: 7900 }] },
  { org: apex, title: 'Emergency First Aid at Work (live online)', slug: 'apex-emergency-first-aid-at-work-online', shared: 'emergency-first-aid-at-work', cat: 'first-aid', sub: 'workplace-first-aid', topic: 'emergency-first-aid-at-work', level: 'beginner', method: 'live-online', img: 6, dates: [{ start: 8, len: 1, price: 6900 }, { start: 22, len: 1, price: 6900 }] },
  { org: kestrel, title: 'CSCS Green Card course', slug: 'kestrel-cscs-green-card', shared: 'cscs-green-card', cat: 'construction', sub: 'cscs-cards', topic: 'labourer', level: 'beginner', method: 'classroom', img: 9, dates: [{ start: 6, len: 1, venue: V.bir, price: 9900 }, { start: 13, len: 1, venue: V.ldnK, price: 10900 }, { start: 34, len: 1, venue: V.bir, price: 9900 }] },
  { org: kestrel, title: 'IOSH Managing Safely', slug: 'kestrel-iosh-managing-safely', shared: 'iosh-managing-safely', cat: 'health-and-safety', sub: 'iosh-and-nebosh', topic: 'iosh-managing-safely', level: 'intermediate', method: 'classroom', img: 3, dates: [{ start: 14, len: 4, venue: V.bir, price: 49500, was: 54500 }, { start: 49, len: 4, venue: V.ldnK, price: 52500 }] },
  { org: apex, title: 'IOSH Managing Safely (live online)', slug: 'apex-iosh-managing-safely-online', shared: 'iosh-managing-safely', cat: 'health-and-safety', sub: 'iosh-and-nebosh', topic: 'iosh-managing-safely', level: 'intermediate', method: 'live-online', img: 4, dates: [{ start: 9, len: 4, price: 44900 }, { start: 37, len: 4, price: 44900 }] },
  { org: apex, title: 'Level 2 Food Hygiene and Safety (online)', slug: 'apex-level-2-food-hygiene', shared: 'level-2-food-hygiene', cat: 'hospitality', sub: 'food-safety', topic: 'level-2-food-hygiene', level: 'beginner', method: 'self-paced', img: 8, price: 1999 },
  { org: harbour, title: 'SIA Door Supervisor Refresher', slug: 'harbour-sia-door-supervisor-refresher', shared: 'sia-door-supervisor-refresher-training', cat: 'security', sub: 'sia-refresher', topic: 'door-supervisor-refresher', level: 'beginner', method: 'classroom', img: 2, dates: [{ start: 9, len: 1, venue: V.man, price: 14900 }, { start: 30, len: 1, venue: V.liv, price: 13900 }] },
  { org: harbour, title: 'SIA CCTV Operator', slug: 'harbour-sia-cctv-operator', shared: 'sia-cctv-operator-training', cat: 'security', sub: 'sia-licence-training', topic: 'cctv-operator', level: 'beginner', method: 'classroom', img: 10, dates: [{ start: 16, len: 4, venue: V.man, price: 19900 }, { start: 44, len: 4, venue: V.liv, price: 19900 }] },
  { org: kestrel, title: 'CITB SMSTS', slug: 'kestrel-citb-smsts', shared: 'citb-smsts', cat: 'construction', sub: 'site-safety', topic: 'citb-smsts', level: 'advanced', method: 'classroom', img: 12, dates: [{ start: 20, len: 5, venue: V.bir, price: 54900 }, { start: 41, len: 5, venue: V.ldnK, price: 57900 }] },
  { org: kestrel, title: 'CITB SSSTS', slug: 'kestrel-citb-sssts', shared: 'citb-sssts', cat: 'construction', sub: 'site-safety', topic: 'citb-sssts', level: 'intermediate', method: 'classroom', img: 11, dates: [{ start: 11, len: 2, venue: V.bir, price: 27900 }, { start: 32, len: 2, venue: V.ldnK, price: 29900 }] },
  { org: apex, title: 'Personal Licence (APLH)', slug: 'apex-personal-licence-aplh', shared: 'personal-licence-aplh', cat: 'hospitality', sub: 'licensing', topic: 'aplh', level: 'beginner', method: 'classroom', img: 7, dates: [{ start: 7, len: 1, venue: V.ldnA, price: 12900 }, { start: 24, len: 1, venue: V.lds, price: 11900 }] },
  // with their own page
  { org: apex, title: 'Barista Skills Masterclass', slug: 'barista-skills-masterclass', cat: 'hospitality', sub: 'barista-and-coffee', level: 'beginner', method: 'classroom', img: 11, dates: [{ start: 11, len: 1, venue: V.ldnA, price: 13500 }, { start: 25, len: 1, venue: V.lds, price: 12500 }], content: { summary: 'Hands-on espresso, milk texturing and latte art in one day.', description: 'Learn to pull a great espresso, steam milk properly and pour latte art, on commercial machines, in small groups.', audience: 'New baristas, café owners and coffee lovers.', entry: 'None.', outcomes: ['Dial in an espresso', 'Texture milk for different drinks', 'Pour a heart and a rosetta', 'Keep the machine clean'], features: ['1 day', 'Small groups'], units: [['Espresso', 'Grind, dose and extraction'], ['Milk', 'Steaming and texture'], ['Latte art', 'Hearts, tulips and rosettas']], faqs: [['Do I need my own equipment?', 'No. Everything is provided.']] } },
  { org: apex, title: 'Digital Marketing Essentials', slug: 'digital-marketing-essentials-live', cat: 'marketing', sub: 'digital-marketing', level: 'beginner', method: 'live-online', also: ['self-paced'], price: 14900, img: 12, dates: [{ start: 15, len: 2, price: 24900, was: 29900 }], content: { summary: 'Search, social media and email marketing for beginners, live online over two days.', description: 'A practical introduction to the main digital marketing channels, with a plan you can use straight away.', audience: 'Small business owners and new marketing assistants.', entry: 'None.', outcomes: ['Plan a simple digital marketing campaign', 'Improve how your site shows in search', 'Use social media to reach customers', 'Measure what works'], features: ['2 days', 'Live online'], units: [['Planning', ''], ['Search', ''], ['Social media', ''], ['Email and measuring', '']], faqs: [['What do I need?', 'A computer with a camera and a good internet connection.']] } },
  { org: harbour, title: 'Conflict Management for Security Staff', slug: 'conflict-management-for-security-staff', cat: 'security', sub: 'conflict-management', level: 'beginner', method: 'self-paced', img: 7, price: 3900, content: { summary: 'Reduce risk and calm confrontation in front-line security roles, online at your own pace.', description: 'An online course on recognising, reducing and managing conflict at work.', audience: 'Security officers, door supervisors and front-line staff.', entry: 'None.', outcomes: ['Recognise the signs of conflict', 'Calm a situation with words', 'Keep a safe distance', 'Report incidents'], features: ['Self-paced', 'About 3 hours'], units: [['Understanding conflict', ''], ['Reducing conflict', ''], ['After an incident', '']], faqs: [['Is this the SIA conflict unit?', 'No. It is a refresher, not part of an SIA licence qualification.']] } },
  // for the admin's approvals and the provider workspace
  { org: kestrel, title: 'Asbestos Awareness (Category A)', slug: 'kestrel-asbestos-awareness', cat: 'construction', sub: 'site-safety', topic: 'asbestos-awareness', level: 'beginner', method: 'classroom', also: ['live-online'], img: 10, status: 'pending', dates: [{ start: 18, len: 1, venue: V.bir, price: 5900 }, { start: 25, len: 1, price: 4900, method: 'live-online' }], content: { summary: 'Spot materials that may contain asbestos and avoid disturbing them.', description: 'A half-day awareness course for anyone who could come across asbestos at work.', audience: 'Tradespeople and maintenance staff.', entry: 'None.', outcomes: ['Know where asbestos may be found', 'Understand the health risks', 'Know what to do if you find it', 'Follow the law'], features: ['Half a day'], units: [['What asbestos is', ''], ['Where it is found', ''], ['What to do', '']], faqs: [['Is this enough to remove asbestos?', 'No. Removal needs a licensed contractor.']] } },
  { org: harbour, title: 'Paediatric First Aid (draft)', slug: 'harbour-paediatric-first-aid', cat: 'first-aid', sub: 'paediatric-first-aid', level: 'intermediate', method: 'classroom', img: 4, status: 'draft' },
]
// --prices: the sample providers' courses already there get the prices (and was-prices) in OFFERS on their dates, matched in
// date order (the dates were added in that order). Nothing else changes: not the dates themselves, their places or anything else.
//   pnpm live --filter @readtraining/api seed:courses --prices
if (pricesOnly) {
  let dates = 0
  let offers = 0
  for (const o of OFFERS) {
    if (!o.org || !o.dates?.length) continue
    const [c] = await db.select({ id: courses.id }).from(courses).where(and(eq(courses.slug, o.slug), eq(courses.organisationId, o.org)))
    if (!c) continue
    const rows = await db.execute<{ id: string }>(sql`select id from ${cohorts} where course_id = ${c.id} and cancelled_at is null order by starts_on, created_at`)
    for (const [i, d] of o.dates.entries()) {
      if (!rows[i]) break
      await db.update(cohorts).set({ pricePence: d.price, wasPricePence: d.was ?? null }).where(eq(cohorts.id, rows[i].id))
      dates++
    }
    offers++
  }
  console.log(`Updated the prices of ${dates} dates on ${offers} sample provider courses.`)
  process.exit(0)
}

// a sample course's date (`d.start` weekdays from today), as OFFERS has it
const addDate = async (courseId: number, o: (typeof OFFERS)[number], d: NonNullable<(typeof OFFERS)[number]['dates']>[number]) => {
  const method = d.method ?? o.method
  const sessions = run(weekday(d.start), d.len, method === 'live-online' ? '10:00' : '09:30', method === 'live-online' ? '16:00' : '16:30')
  await db.insert(cohorts).values({ courseId, method, venueId: d.venue ?? null, joinUrl: method === 'live-online' ? 'https://zoom.us/j/0000000000' : null, sessions, startsOn: sessions[0].date, endsOn: sessions[sessions.length - 1].end, capacity: d.cap ?? 12, pricePence: d.price, wasPricePence: d.was ?? null })
}

// --dates: the sample providers' courses already there get their dates in OFFERS again, counted from today, for each way (classroom,
// live online) that has no date still to come, so every sample way can be tried with dates. Ways with dates to come are left alone.
//   pnpm --filter @readtraining/api seed:courses --dates
if (datesOnly) {
  let added = 0
  let refreshed = 0
  for (const o of OFFERS) {
    if (!o.org || !o.dates?.length) continue
    const [c] = await db.select({ id: courses.id }).from(courses).where(and(eq(courses.slug, o.slug), eq(courses.organisationId, o.org)))
    if (!c) continue
    const upcoming = await db.execute<{ method: string }>(sql`select distinct method from ${cohorts} where course_id = ${c.id} and cancelled_at is null and starts_on > (now() at time zone 'Europe/London')::date`)
    const has = new Set(upcoming.map((r) => r.method))
    const stale = o.dates.filter((d) => !has.has(d.method ?? o.method))
    for (const d of stale) await addDate(c.id, o, d)
    added += stale.length
    if (stale.length) refreshed++
  }
  console.log(`Added ${added} dates to ${refreshed} sample provider courses whose dates had passed.`)
  process.exit(0)
}

// the live review gets only the providers' live courses on the ten shared pages (no extra, waiting or draft examples)
const ADD = review ? OFFERS.filter((o) => o.shared && (o.status ?? 'live') === 'live') : OFFERS
for (const o of ADD) {
  const status = o.status ?? 'live'
  const [c] = await db
    .insert(courses)
    .values({ kind: 'provider', organisationId: o.org, parentId: o.shared ? sharedIds[o.shared] : null, slug: o.slug, title: o.title, ...(await place(o.cat, o.sub, o.topic)), level: o.level, method: o.method, methods: [o.method, ...(o.also ?? [])], pricePence: o.price ?? null, skillSaver: o.skillSaver ?? false, status, submittedAt: status === 'draft' ? null : new Date(Date.now() - 3 * DAY), publishedAt: status === 'live' ? new Date(Date.now() - 20 * DAY) : null, decidedAt: status === 'live' ? new Date(Date.now() - 20 * DAY) : null })
    .returning({ id: courses.id })
  if (status !== 'draft') await writeContent(c.id, o.content ?? sharedContent(o.shared!))
  await picture(c.id, `${o.org}/courses/${c.id}`, o.img, o.title)
  for (const d of o.dates ?? []) await addDate(c.id, o, d)
}
console.log(`Added ${PROVIDERS.length} sample providers, ${SHARED.length} shared course pages and ${ADD.length} providers' courses.`)
process.exit(0)
