import { api, ACTORS, type TestApp } from "./helpers.js";

export interface AskScenario {
  cid: string;
  revA: string;
  revB: string;
  sites: Record<"A" | "B" | "C" | "D", string>;
  planItems: Record<"A" | "B" | "C" | "D", string>;
  rfq: string;
  quoteA: string;
  quoteB: string;
}

/**
 * Synthetic recall: four sites in four states, one reprint RFQ with two
 * shop quotes and one bound proof. Every value is made up.
 */
export async function askScenario(app: TestApp): Promise<AskScenario> {
  const buyer = ACTORS.buyer.id;
  const c = await api(app, buyer, "POST", "/api/campaigns", {
    name: "Harborlight Fest (synthetic)",
    budgetCapAtoms: 200000,
  });
  const cid = c.json.id as string;
  const revA = await api(app, buyer, "POST", `/api/campaigns/${cid}/revisions`, {
    assetText: "v1",
    body: { eventDateText: "Saturday June 6" },
    redirectTarget: "http://127.0.0.1/fest/saturday",
  });
  const revB = await api(app, buyer, "POST", `/api/campaigns/${cid}/revisions`, {
    assetText: "v2",
    body: { eventDateText: "Sunday June 7" },
    redirectTarget: "http://127.0.0.1/fest/sunday",
    parentId: revA.json.id,
  });
  const add = (input: Record<string, unknown>) =>
    api(app, buyer, "POST", `/api/campaigns/${cid}/placements`, input);
  const a = await add({ siteCode: "A", siteLabel: "Pier gate banner", format: "A0", inkFields: ["eventDateText"], observedRevisionId: revB.json.id });
  const b = await add({ siteCode: "B", siteLabel: "Market St shelter", format: "A2", inkFields: ["eventDateText"], observedRevisionId: revA.json.id });
  const cc = await add({ siteCode: "C", siteLabel: "Station kiosk QR", format: "A1", managedRedirect: true, redirectSlug: "fest-station", observedRevisionId: revA.json.id });
  const d = await add({ siteCode: "D", siteLabel: "Library notice board", format: "A3", inkFields: ["eventDateText"] });
  for (const r of [a, b, cc, d]) {
    if (r.status !== 201) throw new Error(`placement failed: ${JSON.stringify(r.json)}`);
  }

  // The field agent runs the existing planner, which classifies every site.
  const evaluated = await api(app, ACTORS.agent.id, "POST", `/api/campaigns/${cid}/plans/evaluate`, {});
  if (evaluated.status !== 200) throw new Error(`evaluate failed: ${JSON.stringify(evaluated.json)}`);

  const rfq = await api(app, ACTORS.agent.id, "POST", `/api/campaigns/${cid}/quote-requests`, {
    planItemId: b.json.planItem.id,
    revisionId: revB.json.id,
    dimensions: "420x594mm",
    deadline: "2099-06-05",
    qty: 1,
  });
  const quote = (printer: string, priceAtoms: number, recipient: string) =>
    api(app, printer, "POST", `/api/printer/quote-requests/${rfq.json.id}/quotes`, {
      qty: 1,
      priceAtoms,
      token: "USD",
      network: "SANDBOX",
      recipient,
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
  const qA = await quote(ACTORS.printerA.id, 42000, "acct_printer_a");
  const qB = await quote(ACTORS.printerB.id, 39000, "acct_printer_b");
  await api(app, ACTORS.printerA.id, "POST", `/api/printer/quote-requests/${rfq.json.id}/proofs`, {
    assetText: "PROOF — Harborlight — Sunday June 7 — A2",
  });

  return {
    cid,
    revA: revA.json.id,
    revB: revB.json.id,
    sites: { A: a.json.id, B: b.json.id, C: cc.json.id, D: d.json.id },
    planItems: {
      A: a.json.planItem.id,
      B: b.json.planItem.id,
      C: cc.json.planItem.id,
      D: d.json.planItem.id,
    },
    rfq: rfq.json.id,
    quoteA: qA.json.id,
    quoteB: qB.json.id,
  };
}
