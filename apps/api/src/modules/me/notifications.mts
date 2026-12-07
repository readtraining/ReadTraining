import { z } from 'zod'

import { sql } from '@readtraining/db'

import { createTRPCRouter, protectedProcedure } from '../../trpc/trpc.mjs'

// The signed-in person's notifications (M4-45; lib/notifications.mts adds them): the bell's unread count, the list (newest first,
// 10 a page, all or unread), and marking read. `space` picks which bell: a learner's (the site header, /account/notifications) or
// the provider workspace's (/provider/notifications). Only ever the person's own rows: every query is by their own user id, so
// someone else's notice can't be read or marked, even by its id. Reading and marking aren't logged (everyday).

const space = z.enum(['learner', 'provider'])
const PER_PAGE = 10
const inSpace = (s: 'learner' | 'provider') => `${s}.%`

export const notificationsRouter = createTRPCRouter({
  // the bell's number (cheap: the user's index, and unread only)
  count: protectedProcedure.input(z.object({ space })).query(async ({ ctx, input }) => {
    const [r] = await ctx.db.execute<{ n: number }>(sql`
      select count(*)::int n from public.notifications where user_id = ${ctx.user.id}::uuid and kind like ${inSpace(input.space)} and read_at is null`)
    return { unread: r.n }
  }),

  list: protectedProcedure
    .input(z.object({ space, unread: z.boolean().default(false), page: z.number().int().min(1).max(10000).default(1) }))
    .query(async ({ ctx, input }) => {
      const mine = sql`user_id = ${ctx.user.id}::uuid and kind like ${inSpace(input.space)}`
      const [rows, [c]] = await Promise.all([
        ctx.db.execute<{ id: string; kind: string; title: string; link: string | null; read_at: string | null; created_at: string }>(sql`
          select id, kind, title, link, read_at, created_at from public.notifications
          where ${mine} and ${input.unread ? sql`read_at is null` : sql`true`}
          order by created_at desc, id limit ${PER_PAGE} offset ${(input.page - 1) * PER_PAGE}`),
        ctx.db.execute<{ total: number; unread: number }>(sql`
          select count(*)::int total, count(*) filter (where read_at is null)::int unread from public.notifications where ${mine}`),
      ])
      return {
        notices: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, link: r.link, read: r.read_at !== null, at: new Date(r.created_at).toISOString() })),
        total: input.unread ? c.unread : c.total,
        all: c.total,
        unread: c.unread,
        perPage: PER_PAGE,
      }
    }),

  // opening a notice marks it read (only the person's own; an id that isn't theirs changes nothing)
  markRead: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const rows = await ctx.db.execute(sql`
      update public.notifications set read_at = now() where id = ${input.id}::uuid and user_id = ${ctx.user.id}::uuid and read_at is null returning id`)
    return { marked: rows.length }
  }),

  markAllRead: protectedProcedure.input(z.object({ space })).mutation(async ({ ctx, input }) => {
    const rows = await ctx.db.execute(sql`
      update public.notifications set read_at = now() where user_id = ${ctx.user.id}::uuid and kind like ${inSpace(input.space)} and read_at is null returning id`)
    return { marked: rows.length }
  }),
})
