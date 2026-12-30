import { coursePath } from "@/lib/routes";
import { guideOf } from "@/lib/courseGuide";

// The real catalogue (API catalogue.listings / catalogue.course) in the shapes the public pages read: the listing card and the
// filters (toCatalogueCourse), and the course page (toCourseDetail). Prices arrive in pence and include any VAT the provider charges; the pages work in
// pounds. Nothing the courses don't have yet (ratings, reviews, learner numbers) is made up. Plain functions, safe in the browser and on the server.

const pounds = (p) => (p == null ? null : p / 100);
const paragraphs = (text) => (text || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const lines = (text) => (text || "").split("\n").map((l) => l.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
const today = () => new Date().toISOString().slice(0, 10);
const NEW_DAYS = 21;
const isNew = (iso) => Boolean(iso) && Date.now() - Date.parse(iso) < NEW_DAYS * 86400000;

// A listing, as the catalogue's filters, sorting and cards read a course.
export function toCatalogueCourse(l) {
  return {
    id: l.id,
    slug: l.slug,
    kind: l.kind,
    title: l.title,
    description: l.summary,
    subject: l.category || "",
    sub: l.subcategory || "",
    topic: l.topic || "",
    level: l.level || "",
    methods: l.methods,
    primary: l.primary ?? null, // the main learning option, when its providers share one (the card lists it first, as the page does)
    venues: l.venues.map((v) => ({ city: v.city, postcode: v.postcode || "", lat: v.lat, lng: v.lng })),
    // every price it can be booked at (a date's, with its way of study and venue; a self-paced course's), for the search's "From"
    // on a method or town page (lib/catalogueFilters.js priceWhere)
    prices: (l.prices || []).map((p) => ({ method: p.method, venue: p.venue == null ? null : p.venue, price: pounds(p.pence), wasPrice: pounds(p.wasPence) })),
    providers: l.providers,
    popularity: l.popularity,
    upcoming: l.upcoming,
    full: Boolean(l.full), // every date full: the card says so instead of a price
    price: pounds(l.fromPence),
    wasPrice: pounds(l.wasPence),
    duration: l.duration,
    validity: "",
    addedAt: (l.publishedAt || "").slice(0, 10),
    imageSrc: l.imageUrl || "",
    imageAlt: l.imageAlt || l.title,
    detailsHref: coursePath(l.slug),
    nextDate: l.nextDate,
    skillSaver: l.skillSaver,
    badge: isNew(l.publishedAt) ? "New" : "",
  };
}

// A link to one YouTube or Vimeo video as its player's address; null for anything else (a channel, a playlist, another site), so
// the page never shows a player that can't play. The API refuses the same links with the same rules (videoEmbed in
// apps/api/src/modules/provider/courses.mts): keep the two the same.
// YouTube: watch?v= (in any place among the parameters), youtu.be/<id>, /embed/, /shorts/, /live/, /v/, on www. or m.
// Vimeo: vimeo.com/<id>, an unlisted vimeo.com/<id>/<hash> (the hash goes to the player as ?h=), /channels/<name>/<id>,
// /showcase|album/<name>/video/<id>, /groups/<name>/videos/<id>, player.vimeo.com/video/<id>.
const YT_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
const VIMEO_HASH = /^[\da-f]{6,20}$/i;
export function videoEmbed(link) {
  let url;
  try {
    url = new URL(String(link || "").trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "youtube.com" || host === "youtu.be") {
    const id = host === "youtu.be" ? (path.length === 1 ? path[0] : null) : path[0] === "watch" && path.length === 1 ? url.searchParams.get("v") : ["embed", "shorts", "live", "v"].includes(path[0]) && path.length === 2 ? path[1] : null;
    // "videoseries" is 11 letters too: /embed/videoseries?list= is a playlist
    return id && YT_ID.test(id) && id !== "videoseries" ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  }
  let id = null;
  let hash = url.searchParams.get("h");
  if (host === "player.vimeo.com") id = path[0] === "video" && path.length === 2 ? path[1] : null;
  else if (host === "vimeo.com") {
    if (path.length <= 2 && VIMEO_ID.test(path[0] || "")) [id, hash] = [path[0], path[1] || hash];
    else if (path[0] === "video" && path.length === 2) id = path[1];
    else if (path[0] === "channels" && path.length === 3) id = path[2];
    else if (["showcase", "album"].includes(path[0]) && path[2] === "video" && path.length === 4) id = path[3];
    else if (path[0] === "groups" && path[2] === "videos" && path.length === 4) id = path[3];
  }
  if (!id || !VIMEO_ID.test(id) || (hash && !VIMEO_HASH.test(hash))) return null;
  return `https://player.vimeo.com/video/${id}${hash ? `?h=${hash}` : ""}`;
}

// When a date's sessions ({ date, end, from, to }) are. `time`: one time when every session has the same ("09:30 to 16:30"),
// otherwise "Times vary by day". `schedule`: what the date's first and last day and that one time don't say, or "": the days
// when they aren't one run in a row ("Sat 14, Sun 15, Sat 21, Sun 22 Nov"; three or more days in a row are joined: "Wed 11 to
// Fri 13, Mon 16 to Wed 18 Nov"), or, when the times differ, every session with its own times.
const utcDay = (iso) => new Date(`${iso}T00:00:00Z`);
const dayText = (iso, month) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", ...(month ? { month: "short" } : {}) }).format(utcDay(iso)).replace(",", "");
const monthOf = (iso) => iso.slice(0, 7);
const nextDay = (iso) => {
  const d = utcDay(iso);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
// days (sorted ISO dates) as their runs, written out; the month goes after the last day of each month
function daysText(days) {
  const runs = [];
  for (const day of days) {
    const run = runs[runs.length - 1];
    if (run && nextDay(run[run.length - 1]) === day) run.push(day);
    else runs.push([day]);
  }
  const items = runs.flatMap((r) => (r.length >= 3 ? [[r[0], r[r.length - 1]]] : r.map((day) => [day])));
  return items
    .map(([from, to], i) => {
      const month = i === items.length - 1 || monthOf(to || from) !== monthOf(items[i + 1][0]);
      // a run over the end of a month names both months
      const across = to && monthOf(from) !== monthOf(to);
      return to ? `${dayText(from, across)} to ${dayText(to, month || across)}` : dayText(from, month);
    })
    .join(", ");
}
// a date's times from its sessions, as the course page words them ("09:00 to 17:00", or "Times vary by day" with each day's): the
// basket uses it too (lib/quoteLines.js serverDateOf), so a date reads the same everywhere
export function timetable(list = []) {
  if (!list.length) return { time: "", schedule: "" };
  const sorted = [...list].sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from));
  const sameTimes = sorted.every((s) => s.from === sorted[0].from && s.to === sorted[0].to);
  if (!sameTimes) {
    const each = sorted.map((s) => `${s.end && s.end !== s.date ? `${dayText(s.date, monthOf(s.date) !== monthOf(s.end))} to ${dayText(s.end, true)}` : dayText(s.date, true)}, ${s.from} to ${s.to}`);
    return { time: "Times vary by day", schedule: each.join("; ") };
  }
  const days = new Set();
  for (const s of sorted) for (let d = s.date; d <= (s.end || s.date); d = nextDay(d)) days.add(d);
  const all = [...days].sort();
  const inARow = all.every((d, i) => i === 0 || nextDay(all[i - 1]) === d);
  return { time: `${sorted[0].from} to ${sorted[0].to}`, schedule: inARow ? "" : daysText(all), pattern: inARow ? "" : dayPattern(all) };
}

// The days of a date that aren't one run in a row, in a few words after its count ("6 days, weekdays only"), so the card never repeats
// its first and last day (decided 14 Dec 2026): weekdays only (with up to two other days off named), weekends only, every Saturday
// (one weekday, a week apart), or up to two days off named; "" when there's no such pattern (the card then offers "See all dates").
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const named = (days) => {
  const parts = days.map((d, i) => dayText(d, i === days.length - 1 || monthOf(d) !== monthOf(days[i + 1])));
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
};
export function dayPattern(days) {
  if (days.length < 2) return "";
  const has = new Set(days);
  const span = [];
  for (let d = days[0]; d <= days[days.length - 1]; d = nextDay(d)) span.push(d);
  const weekend = (d) => [0, 6].includes(utcDay(d).getUTCDay());
  const missing = span.filter((d) => !has.has(d));
  // one weekday, every week
  const wd = utcDay(days[0]).getUTCDay();
  if (days.every((d, i) => utcDay(d).getUTCDay() === wd && (i === 0 || (utcDay(d) - utcDay(days[i - 1])) / 864e5 === 7))) return `every ${WEEKDAY[wd]}`;
  if (days.every(weekend) && missing.every((d) => !weekend(d))) return "weekends only";
  if (!days.some(weekend)) {
    const off = missing.filter((d) => !weekend(d));
    if (!off.length) return "weekdays only";
    if (off.length <= 2) return `weekdays only, not ${named(off)}`;
    return "";
  }
  return missing.length <= 2 ? `not ${named(missing)}` : "";
}

// A price plan's packages (API publicTiers) as the booking parts read them, in pounds; `key` is the package's name in lower case
// (names are unique in a plan), so a basket line keeps which one was chosen; `firstAid`: it includes Emergency First Aid at Work
// (the booking then doesn't ask about it); `includes`: the provider's other courses in its price ("Courses included"), each with
// its page (`dated`: the learner will choose its date). Null for a date or course with one flat price.
const toIncluded = (c) => ({ id: c.id, name: c.name, course: { title: c.name, href: c.href }, firstAid: Boolean(c.firstAid), dated: Boolean(c.dated) });
const toPackages = (tiers) =>
  Array.isArray(tiers) && tiers.length >= 2
    ? tiers.map((t) => ({
        key: t.name.trim().toLowerCase(), name: t.name, price: pounds(t.pricePence), wasPrice: pounds(t.wasPence), tagline: t.tagline || "", popular: Boolean(t.popular), firstAid: Boolean(t.firstAid),
        includes: (t.includes || []).map(toIncluded),
        features: t.features || [],
      }))
    : null;

// a learning option's booking mode on the course page
const MODE_OF = { classroom: "classroom", "live-online": "online", "self-paced": "ondemand" };

const saverOf = (list) => (list.length && list.every((x) => x.skillSaver) ? "all" : list.some((x) => x.skillSaver) ? "some" : null);

// A course page (catalogue.course) as the course page's parts read it. `related`: listings to show under it.
export function toCourseDetail(page, related = []) {
  const sessions = [];
  for (const o of page.offerings) {
    if (o.selfPacedPence != null) {
      sessions.push({
        id: `sp-${o.courseId}`, mode: "ondemand", date: today(), endDate: today(), time: "Start any time", location: "Online", city: "", venue: "", address: "", postcode: "",
        provider: o.provider.name, providerSlug: o.provider.slug, courseId: o.courseId, courseSlug: o.slug, price: pounds(o.selfPacedPence), wasPrice: null, skillSaver: o.skillSaver,
        packages: toPackages(o.selfPacedPlan), // sold in packages (a price plan): the price is the cheapest one's
      });
    }
    for (const d of o.dates) {
      const v = d.venue;
      sessions.push({
        id: d.id,
        mode: d.method === "classroom" ? "classroom" : "online",
        date: d.startsOn,
        endDate: d.endsOn,
        ...timetable(d.sessions),
        location: v ? [v.city, v.postcode].filter(Boolean).join(", ") : "Live online",
        city: v?.city || "",
        venue: v?.name || "",
        address: v ? [v.name, v.street].filter(Boolean).join(", ") : "",
        postcode: v?.postcode || "",
        lat: v?.lat ?? null,
        lng: v?.lng ?? null,
        provider: o.provider.name,
        providerSlug: o.provider.slug,
        courseId: o.courseId,
        courseSlug: o.slug,
        days: d.days,
        // the date's places left (its places less those booked, API placesLeft); 0 is full: listed as "Full", never booked
        places: d.placesLeft ?? d.capacity ?? null,
        full: d.placesLeft === 0,
        details: d.details, // what the provider wrote for learners about this date (shown under it)
        price: pounds(d.pricePence),
        wasPrice: pounds(d.wasPricePence),
        packages: toPackages(d.plan), // Tiered pricing: the packages to choose between (the price is the cheapest one's)
        skillSaver: o.skillSaver, // the provider's course is in Skill Saver (its discount applies in the basket)
      });
    }
  }
  const guide = guideOf(page);
  sessions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.price - b.price));

  // the dates that can still be booked: a full one (no places left) is listed as "Full" and sets no price; it is still an upcoming
  // date, so the facts strip's "upcoming dates" counts it (the booking card counts the ones that can be booked)
  const open = sessions.filter((s) => !s.full);
  const dated = sessions.filter((s) => s.mode !== "ondemand");
  const countBy = (m) => sessions.filter((s) => s.mode === m).length;
  const popularMode = ["classroom", "online", "ondemand"].sort((a, b) => countBy(b) - countBy(a))[0];
  const cheapest = open.reduce((best, s) => (!best || s.price < best.price ? s : best), null);
  // every learning option offered (each course's primary first), and the primary way when the course's offerings share one
  const methods = [...new Set(page.offerings.flatMap((o) => o.methods ?? [o.method]).filter(Boolean))];
  const primaries = [...new Set(page.offerings.map((o) => o.method).filter(Boolean))];
  const primaryMode = primaries.length === 1 ? MODE_OF[primaries[0]] : null;
  const providers = new Set(page.offerings.map((o) => o.provider.slug));
  const description = paragraphs(page.description);
  const entry = paragraphs(page.entryRequirements);
  const audience = lines(page.audience);

  return {
    id: page.id,
    slug: page.slug,
    kind: page.kind,
    title: page.title,
    summary: page.summary || description[0] || "",
    description: description.length ? description : [page.summary].filter(Boolean),
    subject: page.category || "",
    sub: page.subcategory || "",
    topic: page.topic || "",
    level: page.level || "",
    compliance: Boolean(page.compliance), // a compliance course: required by law, regulation or an employer's policy
    methods,
    imageSrc: page.images[0]?.url || "",
    // the cover's description as the provider wrote it (course editor, ALT text), or the course's name
    imageAlt: page.images[0]?.alt || page.title,
    images: page.images,
    videoUrl: page.videoUrl,
    video: videoEmbed(page.videoUrl),
    features: page.features,
    learningOutcomes: page.outcomes,
    audience,
    audienceText: page.audience || "", // with any paragraphs around the list (CourseGuide.jsx AudienceSection)
    showAudience: audience.length > 0,
    // left blank, the provider hasn't said (not "none"), so the page leaves the section out
    requirements: entry.length ? { title: `Entry requirements for the ${page.title}`, paragraphs: entry, list: [] } : null,
    modules: page.units.map((u) => ({ title: u.title, duration: "", topics: lines(u.body) })),
    // the line above the syllabus, and the exam table with the text above it and, when any row says what it is, its Assessment
    syllabusIntro: page.syllabusIntro || "",
    exams: page.exams.length ? { title: "How will I be assessed?", intro: page.examsIntro || "", rows: page.exams, assessed: page.exams.some((e) => e.assessment) } : undefined,
    // the course's own FAQs, then (a provider course with its own page) the provider's general ones, without repeating a question
    faqs: [...page.faqs, ...(page.providerFaqs ?? []).filter((f) => !page.faqs.some((x) => x.question.trim().toLowerCase() === f.question.trim().toLowerCase()))],
    sessions,
    upcoming: dated.length,
    popularMode,
    primaryMode,
    inHouse: methods.some((m) => m === "classroom" || m === "live-online"),
    providerCount: providers.size,
    providers: providers.size,
    provider: page.provider,
    parent: page.parent,
    price: cheapest?.price ?? null,
    wasPrice: cheapest?.wasPrice ?? null,
    duration: dated[0]?.days ? `${dated[0].days} ${dated[0].days === 1 ? "day" : "days"}` : methods.length === 1 && methods[0] === "self-paced" ? "Self-paced" : "",
    // Skill Saver: "all" when every date (or, with none yet, every provider's course) is in it, "some" when only some are (the
    // dates in it are then marked), else null
    skillSaver: saverOf(sessions.length ? sessions : page.offerings),
    seoTitle: page.seoTitle,
    seoDescription: page.seoDescription,
    updatedAt: page.updatedAt,
    badge: isNew(page.publishedAt) ? "New" : "",
    mockTest: null, // its free mock test, set on the server (lib/testPrep.js mockTestFor)
    trust: { noBookingFee: true, approvedProviders: true },
    related: related.map(toCatalogueCourse),
    guide, // the shared page's extra sections (components/courseDetail/CourseGuide.jsx), or null
  };
}

// Whether a course (catalogue course or course page: subject, sub, topic) sits under a pick ("category/sub-category/topic").
export function matchesPick(course, pick) {
  const [subject, sub, topic] = pick.split("/");
  return course.subject === subject && (!sub || course.sub === sub) && (!topic || course.topic === topic);
}

// The courses filed under a page's picks (data/courseTopics.js: "category/sub-category/topic"), from catalogue courses
// (toCatalogueCourse): each pick's courses most popular first, in the order of the picks, each course once, at most `limit`.
export function pickCourses(courses, picks, limit = 4) {
  const out = [];
  for (const pick of picks) {
    const found = courses.filter((c) => matchesPick(c, pick)).sort((a, b) => b.popularity - a.popularity);
    for (const c of found) if (!out.includes(c)) out.push(c);
  }
  return out.slice(0, limit);
}
