// PaidOnChain Worker entry point.
// Keep this module to the default handler plus Durable Object classes: once a Worker binds a Durable
// Object, the runtime treats every named export of the main module as an entry point, so helpers and
// constants live in ./app.js instead.
import app from "./app.js";
// Double-claim ledger Durable Object (AGPL-3.0-only, see cloud/LICENSE).
export { Ledger } from "../cloud/ledger.js";
export default app;
