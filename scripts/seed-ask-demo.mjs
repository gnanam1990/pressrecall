// Seeds one synthetic recall for the OpenUI Ask demo through the public HTTP
// API, using the documented local demo actors (sandbox only).
//
//   node scripts/seed-ask-demo.mjs [baseUrl]     (default http://127.0.0.1:4173)
//
// Four sites in four states, one reprint request with two shop quotes and a
// bound proof. Every name and value is made up.
import { pathToFileURL } from "node:url";

const SECRETS = {
  act_buyer: "sec_buyer",
  act_agent: "sec_agent",
  act_printer_a: "sec_printer_a",
  act_printer_b: "sec_printer_b",
};

async function call(base, token, method, path, body) {
  const res = await fetch(new URL(path, base), {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json?.error?.message ?? ""}`);
  return json;
}

async function signIn(base, actorId) {
  const out = await call(base, null, "POST", "/api/auth/token", { actorId, secret: SECRETS[actorId] });
  return out.token;
}

export async function seedAskDemo(base = "http://127.0.0.1:4173", name = "Harborlight Fest (synthetic)") {
  const buyer = await signIn(base, "act_buyer");
  const agent = await signIn(base, "act_agent");
  const printerA = await signIn(base, "act_printer_a");
  const printerB = await signIn(base, "act_printer_b");

  const c = await call(base, buyer, "POST", "/api/campaigns", { name, budgetCapAtoms: 200000 });
  const cid = c.id;
  const revA = await call(base, buyer, "POST", `/api/campaigns/${cid}/revisions`, {
    assetText: "v1",
    body: { eventDateText: "Saturday June 6" },
    redirectTarget: "http://127.0.0.1/fest/saturday",
  });
  const revB = await call(base, buyer, "POST", `/api/campaigns/${cid}/revisions`, {
    assetText: "v2",
    body: { eventDateText: "Sunday June 7" },
    redirectTarget: "http://127.0.0.1/fest/sunday",
    parentId: revA.id,
  });
  const add = (input) => call(base, buyer, "POST", `/api/campaigns/${cid}/placements`, input);
  await add({ siteCode: "A", siteLabel: "Pier gate banner", format: "A0", inkFields: ["eventDateText"], observedRevisionId: revB.id });
  const b = await add({ siteCode: "B", siteLabel: "Market St shelter", format: "A2", inkFields: ["eventDateText"], observedRevisionId: revA.id });
  await add({ siteCode: "C", siteLabel: "Station kiosk QR", format: "A1", managedRedirect: true, redirectSlug: `fest-station-${cid.slice(-6)}`, observedRevisionId: revA.id });
  await add({ siteCode: "D", siteLabel: "Library notice board", format: "A3", inkFields: ["eventDateText"] });

  await call(base, agent, "POST", `/api/campaigns/${cid}/plans/evaluate`, {});
  const rfq = await call(base, agent, "POST", `/api/campaigns/${cid}/quote-requests`, {
    planItemId: b.planItem.id,
    revisionId: revB.id,
    dimensions: "420x594mm",
    deadline: "2099-06-05",
    qty: 1,
  });
  const quote = (token, priceAtoms, recipient) =>
    call(base, token, "POST", `/api/printer/quote-requests/${rfq.id}/quotes`, {
      qty: 1,
      priceAtoms,
      token: "USD",
      network: "SANDBOX",
      recipient,
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
  await quote(printerA, 42000, "acct_printer_a");
  await quote(printerB, 39000, "acct_printer_b");
  await call(base, printerA, "POST", `/api/printer/quote-requests/${rfq.id}/proofs`, {
    assetText: "PROOF — Harborlight — Sunday June 7 — A2",
  });
  return { cid, siteB: b.id };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const base = process.argv[2] ?? "http://127.0.0.1:4173";
  const { cid } = await seedAskDemo(base);
  console.log(`Seeded synthetic campaign ${cid}. Sign in as act_buyer, then open ${base}/ask/?campaign=${cid}`);
}
