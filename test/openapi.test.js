// OpenAPI 3.1 spec, Postman collection and llms.txt stay in sync with the Worker's real routes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import W from "../worker/index.js";
import { REGISTRY } from "../src/index.js";

const store = new Map();
const env = { RECEIPT_SIGNING_JWK: undefined, KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) } };
const get = async p => { const r = await W.fetch(new Request("https://api.test" + p), env); return { r, t: await r.text() }; };

test("/openapi.json is OpenAPI 3.1 and matches the Worker's /v1 routes both ways", async () => {
  const { r, t } = await get("/openapi.json");
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /json/); assert.equal(r.headers.get("access-control-allow-origin"), "*");
  const spec = JSON.parse(t);
  assert.equal(spec.openapi, "3.1.0"); assert.equal(spec.servers[0].url, "https://api.test");
  assert.deepEqual(spec.components.schemas.Chain.enum, Object.keys(REGISTRY));
  // every route in the Worker source is documented
  const src = readFileSync(new URL("../worker/app.js", import.meta.url), "utf8");
  const routes = new Set([...src.matchAll(/path === "(\/v1\/[a-z/-]+)"/g)].map(m => m[1]));
  for (const p of routes) assert.ok(spec.paths[p], "spec documents " + p);
  // every documented operation reaches a real handler (no generic 404)
  const key = (await (await W.fetch(new Request("https://api.test/v1/keys", { method: "POST", headers: { "cf-connecting-ip": "6.6.6.6" } }), env)).json()).api_key;
  for (const [p, ops] of Object.entries(spec.paths)) for (const m of Object.keys(ops)) {
    if (p === "/v1/keys/rotate") continue;   // would revoke the key used below; covered in usage.test.js
    const pat = (ops[m].parameters || []).find(x => x.in === "path")?.schema.pattern || "";
    const sample = pat.startsWith("^chk_") ? "chk_" + "0".repeat(8) : { whe: "whe_", evt: "evt_", wat: "wat_", spt: "spt_", adr: "adr_", trf: "trf_" }[pat.slice(1, 4)];
    const res = await W.fetch(new Request("https://api.test" + p.replace("{id}", (sample || "") + "0".repeat(20)), { method: m.toUpperCase(), headers: { "content-type": "application/json", "cf-connecting-ip": "7.7.7.7", authorization: "Bearer " + key }, body: m === "post" ? "{}" : undefined }), env);
    const j = await res.json().catch(() => ({}));
    assert.ok(!["NOT_FOUND", "METHOD_NOT_ALLOWED", "UNAUTHORIZED"].includes(j.code) || (j.code === "NOT_FOUND" && !/No such API route/.test(j.error)), `${m.toUpperCase()} ${p} is routed (${j.code})`);
  }
  // all $refs resolve
  const refs = [...t.matchAll(/"\$ref": "#\/components\/schemas\/(\w+)"/g)].map(m => m[1]);
  for (const r2 of refs) assert.ok(spec.components.schemas[r2], "schema " + r2);
});

test("/postman.json has one request per operation; /llms.txt links the docs and the spec", async () => {
  const spec = JSON.parse((await get("/openapi.json")).t);
  const ops = Object.values(spec.paths).reduce((n, o) => n + Object.keys(o).length, 0);
  const pm = JSON.parse((await get("/postman.json")).t);
  assert.match(pm.info.schema, /v2\.1\.0/); assert.equal(pm.item.length, ops);
  assert.ok(pm.item.every(i => i.request.url.raw.startsWith("{{baseUrl}}/")));
  assert.ok(pm.item.filter(i => i.request.url.raw.endsWith("/v1/keys")).every(i => !i.request.header.some(h => h.key === "authorization")), "key creation needs no auth");
  const { r, t } = await get("/llms.txt");
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/plain/);
  assert.match(t, /^# PaidOnChain\n\n> /);
  for (const p of ["/openapi.json", "/postman.json", "/v1/chains", "/docs/api", "/docs/quickstart", "/status"]) assert.ok(t.includes("https://api.test" + p), p);
});

test("/v1/health reports claims availability", async () => {
  const off = JSON.parse((await get("/v1/health")).t);
  assert.equal(off.claims.enabled, false);
  const on = await (await W.fetch(new Request("https://api.test/v1/health"), { ...env, LEDGER: {} })).json();
  assert.equal(on.claims.enabled, true);
});

test("every documented response code has a description", async () => {
  const spec = JSON.parse((await get("/openapi.json")).t);
  for (const [p, ops] of Object.entries(spec.paths)) for (const [m, op] of Object.entries(ops)) for (const [code, r] of Object.entries(op.responses)) assert.ok(r && r.description, `${m} ${p} ${code}`);
});
