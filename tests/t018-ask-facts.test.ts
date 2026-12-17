import { test } from "node:test";
import assert from "node:assert/strict";
import { startApp, api, ACTORS } from "./helpers.js";
import { askScenario } from "./ask-fixture.js";
import { collectAskFacts } from "../src/ask/facts.js";
import type { Actor } from "../src/http/auth.js";

const actorOf = (key: "buyer" | "agent" | "coordinator" | "operator", scopes: string[]): Actor => {
  const a = ACTORS[key];
  return { id: a.id, tenantId: a.tenant, role: a.role, displayName: a.id, printerId: null, scopes };
};

/**
 * T-018b — Ask facts. Each query tool returns the same numbers the existing
 * routes show, and no payee, contact or label reaches the model's facts.
 */
test("T-018b: ask facts match the placements, quotes and report routes", async () => {
  const app = await startApp();
  try {
    const s = await askScenario(app);
    const buyerScopes = (await api(app, ACTORS.buyer.id, "GET", "/api/auth/me")).json.scopes as string[];
    const { host, model } = collectAskFacts(app.db, actorOf("buyer", buyerScopes), s.cid, app.chain.label);

    const placements = (await api(app, ACTORS.buyer.id, "GET", `/api/campaigns/${s.cid}/placements`)).json.placements;
    for (const p of placements) {
      const site = host.sites[p.id];
      assert.ok(site, `site ${p.siteCode} present`);
      assert.equal(site.state, p.planItem.state);
      assert.equal(site.reason, p.planItem.reason);
      assert.equal(site.code, p.siteCode);
      assert.equal(site.installation, p.installation.status);
    }
    assert.equal(host.sites[s.sites.B]!.state, "REPRINT");
    assert.equal(host.sites[s.sites.A]!.state, "VERIFIED");
    assert.deepEqual(host.sites[s.sites.B]!.inkDiffs, ["eventDateText"]);

    const quotes = (await api(app, ACTORS.buyer.id, "GET", `/api/campaigns/${s.cid}/quotes`)).json.quotes;
    for (const q of quotes) {
      assert.equal(host.quotes[q.id]!.priceAtoms, q.priceAtoms);
      assert.equal(host.quotes[q.id]!.qty, q.qty);
      assert.equal(host.quotes[q.id]!.hashPrefix, q.quoteHash.slice(0, 12));
    }
    const rfq = host.requests[s.rfq]!;
    assert.deepEqual(rfq.quoteIds, [s.quoteA, s.quoteB], "host order is submission order");
    assert.equal(rfq.lowAtoms, 39000);
    assert.equal(rfq.highAtoms, 42000);
    assert.equal(host.quotes[s.quoteA]!.proofBound, true);
    assert.equal(host.quotes[s.quoteB]!.proofBound, false);

    const report = (await api(app, ACTORS.buyer.id, "GET", `/api/campaigns/${s.cid}/report`)).json;
    assert.deepEqual(host.report!.counts, report.counts);
    assert.deepEqual(host.report!.unresolved, report.unresolved);
    assert.equal(host.report!.released, null);

    // Model facts carry references and states only.
    const text = JSON.stringify(model);
    for (const secret of ["acct_printer_a", "acct_printer_b", "Market St", "Pier gate", "@internal", "PROOF"]) {
      assert.equal(text.includes(secret), false, `model facts must not contain ${secret}`);
    }
    assert.deepEqual(
      model.sites.map((x) => [x.code, x.state]),
      [["A", "VERIFIED"], ["B", "REPRINT"], ["C", host.sites[s.sites.C]!.state], ["D", "UNKNOWN"]]
    );
    // Host data never carries a payee either.
    assert.equal(JSON.stringify(host).includes("acct_printer"), false);
  } finally {
    await app.close();
  }
});

test("T-018b: facts follow the caller's scopes — no quotes or report without them", async () => {
  const app = await startApp();
  try {
    const s = await askScenario(app);
    const coord = (await api(app, ACTORS.coordinator.id, "GET", "/api/auth/me")).json.scopes as string[];
    const { host, model } = collectAskFacts(app.db, actorOf("coordinator", coord), s.cid, app.chain.label);
    assert.deepEqual(host.quotes, {});
    assert.deepEqual(host.requests, {});
    assert.equal(host.report, null);
    assert.equal(model.quotes.length, 0);
    assert.equal(model.release, null);
    assert.equal(Object.keys(host.sites).length, 4);
  } finally {
    await app.close();
  }
});
