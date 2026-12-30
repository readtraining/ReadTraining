// Whether this copy takes online bookings (M4-27): on for development and Preview (Stripe's test keys), off on the live site
// ("coming soon") until launch (M4-48). ONLINE_BOOKING=on/off in the environment overrides it. The website's switch reads the same
// rule (apps/web/next.config.ts NEXT_PUBLIC_ONLINE_BOOKING), and checkout.start refuses while it is off, so the live site takes no
// booking even from a direct call.
export const onlineBooking = (): boolean => (process.env.ONLINE_BOOKING ?? (process.env.VERCEL_ENV === 'production' ? 'off' : 'on')) === 'on'
