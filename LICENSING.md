# Licensing

| Path | License | What it is |
|---|---|---|
| `src/` (the `paidonchain` npm package) | MIT ([LICENSE](./LICENSE)) | Verification library, receipts, chain registry, types |
| `cloud/` | AGPL-3.0-only ([cloud/LICENSE](./cloud/LICENSE)) | Managed service features: double-claim ledger, watcher and webhooks, hosted checkout, console, plan limits |
| Everything else (`worker/`, `site/`, `scripts/`, `test/`, docs) | MIT ([LICENSE](./LICENSE)) | Hosted API core, documentation site, tooling |

The npm package only ever contains `src/`, so installing `paidonchain` never brings in AGPL code.

The deployed Worker combines MIT and AGPL code. Its full source is this repository. If you deploy a modified copy that includes `cloud/`, the AGPL applies to the `cloud/` parts.
