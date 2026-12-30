// One rule for "a refund is still open", as the API has it (apps/api/src/lib/refundOpen.mts, M5-11): asked for and not yet decided,
// or accepted by the provider and waiting for our team.
export const OPEN_REFUND = ["requested", "accepted"];
export const isOpenRefund = (status) => OPEN_REFUND.includes(status);
