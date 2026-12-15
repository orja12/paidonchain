// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: plan limits. Paid plans are flat monthly prices with included caps, never a
// percentage of payment volume. Only "free" is available today; the others are defined so limits and
// gating are enforced in one place once billing for them is switched on (available: true).

export const PLANS = {
  free: {
    name: "Free", available: true, priceMonthly: 0,
    verificationsPerMonth: 100, webhookEndpoints: 3, activeWatches: 25, activeCheckouts: 25,
    eventRetention: 500, deliveryLogRetention: 200,
  },
  pro: {
    name: "Pro", available: false, priceMonthly: null,   // flat monthly price, set when the plan opens
    verificationsPerMonth: 50000, webhookEndpoints: 10, activeWatches: 1000, activeCheckouts: 1000,
    eventRetention: 10000, deliveryLogRetention: 5000,
  },
  business: {
    name: "Business", available: false, priceMonthly: null,   // custom
    verificationsPerMonth: null, webhookEndpoints: 50, activeWatches: 10000, activeCheckouts: 10000,
    eventRetention: 100000, deliveryLogRetention: 50000,
  },
};

/** Limits for an account. Unknown or not-yet-available plans fall back to Free. */
export function limitsFor(account) {
  const p = PLANS[account && account.plan];
  return p && p.available ? p : PLANS.free;
}
