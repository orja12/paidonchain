# PaidOnChain Cloud (`cloud/`)

Server-side features of the hosted PaidOnChain service: the double-claim ledger, payment watcher and signed webhooks, hosted checkout, merchant console, plan limits and hosted receipt pages.

**License: [GNU AGPL-3.0-only](./LICENSE).** Everything in this folder is licensed under the AGPL, not MIT.

- You can read, run, modify and self-host this code. If you run a modified version as a network service, the AGPL requires you to offer your users the source of that version.
- A separate commercial license may be offered later for organizations that cannot accept the AGPL. Open an issue to ask.

The rest of the repository stays MIT, including the npm library in `src/`. The boundary is enforced by tests:

- `src/` never imports from `cloud/`, so the npm package is MIT-only.
- Every source file in `cloud/` starts with `SPDX-License-Identifier: AGPL-3.0-only`.
