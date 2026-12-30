// cancelledDateFee (C4, M5-41; the user 22 Dec: a setting, `provider` until the client answers): who pays Stripe's card fee on the
// refunds for a date the provider cancelled. Each cancellation keeps the setting it was made under (its log line). Its own file, so the
// settings' input (admin/payouts.mts) can read it at load time without waiting for admin/money.mts (a load-order loop otherwise)
export const CANCELLED_DATE_FEE = ['provider', 'readtraining'] as const
