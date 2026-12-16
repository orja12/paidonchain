// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: plans. Paid plans are flat monthly prices with included caps, never a percentage of
// payment volume. They are bought with PaidOnChain's own non-custodial stablecoin checkout (cloud/billing.js)
// and renewed by paying a renewal link; nothing is ever debited automatically.
// `purchasable` only says whether a plan can be bought from the API (Pro) or only by quote (Business);
// whether buying is open at all is a deployment setting (BILLING_ENABLED, see cloud/billing.js).

export const PERIOD_DAYS = 30;
export const GRACE_DAYS = 3;

export const PLANS = {
  free: {
    name: "Free", purchasable: false, priceMonthly: 0,
    verificationsPerMonth: 100, webhookEndpoints: 3, activeWatches: 25, activeCheckouts: 25,
    eventRetention: 500, deliveryLogRetention: 200, meterPayers: 5, debitsPerMonth: 10000, streams: 1, watchedAddresses: 3, scanIntervalS: 120, accountingExports: false,
  },
  pro: {
    name: "Pro", purchasable: true, priceMonthly: "29",
    verificationsPerMonth: 50000, webhookEndpoints: 10, activeWatches: 1000, activeCheckouts: 1000,
    eventRetention: 10000, deliveryLogRetention: 5000, meterPayers: 10000, debitsPerMonth: 1000000, streams: 5, watchedAddresses: 100, scanIntervalS: 30, accountingExports: false,
  },
  business: {
    name: "Business", purchasable: false, priceFrom: "149",   // custom quote: high volume, custom terms
    verificationsPerMonth: null, webhookEndpoints: 50, activeWatches: 10000, activeCheckouts: 10000,
    eventRetention: 100000, deliveryLogRetention: 50000, meterPayers: 100000, debitsPerMonth: null, streams: 20, watchedAddresses: 1000, scanIntervalS: 15, accountingExports: true,
  },
};

/** Limits for an account's effective plan (see Billing.state). Unknown plans fall back to Free. */
export function limitsFor(account) {
  return PLANS[account && account.plan] || PLANS.free;
}
