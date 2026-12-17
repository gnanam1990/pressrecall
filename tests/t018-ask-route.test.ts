import { test } from "node:test";
import assert from "node:assert/strict";
import { startApp, mintToken, ACTORS, type TestApp } from "./helpers.js";
import { askScenario } from "./ask-fixture.js";

interface AskEvents {
  status: number;
  mode: string | null;
  digest: string | null;
  contentType: string | null;
  events: { event: string; data: any }[];
  raw: string;
}

async function ask(app: TestApp, actorId: string, cid: string, question: unknown): Promise<AskEvents> {
  const token = await mintToken(app, actorId);
  const res = await fetch(`${app.url}/api/campaigns/${cid}/ask`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  const raw = await res.text();
  const events = raw
    .split("\n\n")
    .filter((frame) => frame.startsWith("event: "))
    .map((frame) => {
      const [head, ...rest] = frame.split("\n");
      return {
        event: head!.slice("event: ".length),
        data: JSON.parse(rest.map((l) => l.replace(/^data: /, "")).join("\n")),
      };
    });
  return {
    status: res.status,
    mode: res.headers.get("x-mode"),
    digest: res.headers.get("x-facts-digest"),
    contentType: res.headers.get("content-type"),
    events,
    raw,
  };
}

const done = (r: AskEvents) => r.events.find((e) => e.event === "done")!.data;

/**
 * T-018d — Ask route. Replay works with no key; live output is validated
 * before any line streams; scope, tenant and size checks hold.
 */
test("T-018d: replay mode answers the four demo questions with four screens", async () => {
  const app = await startApp();
  try {
    const s = await askScenario(app);
    const questions = [
      ["Which posters show the old date?", /WallMap\("REPRINT"\)/],
      ["Why is site B a reprint?", new RegExp(`StaleSiteCard\\("${s.sites.B}"`)],
      ["What will a reprint cost?", new RegExp(`QuoteCompare\\("${s.rfq}"`)],
      ["Is the campaign done?", new RegExp(`AcceptanceReport\\("${s.cid}"`)],
    ] as const;
    for (const [q, expected] of questions) {
      const r = await ask(app, ACTORS.buyer.id, s.cid, q);
      assert.equal(r.status, 200, r.raw);
      assert.match(r.contentType ?? "", /text\/event-stream/);
      assert.equal(r.mode, "replay");
      assert.match(r.digest ?? "", /^[0-9a-f]{16,}$/);
      assert.deepEqual(r.events.map((e) => e.event).filter((e, i, a) => a.indexOf(e) === i), ["facts", "delta", "done"]);
      const d = done(r);
      assert.equal(d.mode, "replay");
      assert.match(d.program, expected);
      assert.equal(r.events.filter((e) => e.event === "delta").map((e) => e.data.text).join(""), d.program);
      assert.equal(r.raw.includes("acct_printer"), false, "no payee in the stream");
      assert.equal(r.events[0]!.data.host.ledger.startsWith("SANDBOX"), true);
    }
  } finally {
    await app.close();
  }
});

test("T-018d: printers, other tenants and bad questions are refused", async () => {
  const app = await startApp();
  try {
    const s = await askScenario(app);
    assert.equal((await ask(app, ACTORS.printerA.id, s.cid, "Is it done?")).status, 403);
    assert.equal((await ask(app, ACTORS.buyer2.id, s.cid, "Is it done?")).status, 404);
    assert.equal((await ask(app, ACTORS.buyer.id, s.cid, "x".repeat(501))).status, 400);
    assert.equal((await ask(app, ACTORS.buyer.id, s.cid, "   ")).status, 400);
    assert.equal((await ask(app, ACTORS.buyer.id, s.cid, 42)).status, 400);
    // Operators may ask; they get sites only.
    const op = await ask(app, ACTORS.operator.id, s.cid, "What will a reprint cost?");
    assert.equal(op.status, 200);
    assert.doesNotMatch(done(op).program, /QuoteCompare|ReprintQuote/);
  } finally {
    await app.close();
  }
});

test("T-018d: live output is used only after validation; bad or failed output falls back", async () => {
  const calls: { system: string; user: string }[] = [];
  let reply: () => Promise<string> = async () => "";
  const app = await startApp({
    extra: {
      askModel: async (system: string, user: string) => {
        calls.push({ system, user });
        return reply();
      },
    },
  });
  try {
    const s = await askScenario(app);
    reply = async () =>
      `root = Screen("Old date on walls", [n, m])\nn = Note("Only reprints fix printed ink.", "warn")\nm = WallMap("REPRINT")`;
    const good = await ask(app, ACTORS.buyer.id, s.cid, "Which posters show the old date? my email is a@b.co");
    assert.equal(good.mode, "live");
    assert.equal(done(good).mode, "live");
    assert.match(done(good).program, /Old date on walls/);

    const user = calls[0]!.user;
    for (const secret of ["acct_printer", "Market St", "Pier gate", "a@b.co"]) {
      assert.equal(user.includes(secret), false, `model input must not contain ${secret}`);
    }
    assert.match(user, /<untrusted>/);

    reply = async () => `root = Screen("Pay now", [c])\nc = StaleSiteCard("plc_nope")`;
    const bad = await ask(app, ACTORS.buyer.id, s.cid, "Why is site B a reprint?");
    assert.equal(bad.mode, "replay");
    assert.equal(done(bad).fallback, "invalid_output");
    assert.doesNotMatch(bad.raw, /plc_nope/, "rejected text never streams");
    assert.match(done(bad).program, new RegExp(`StaleSiteCard\\("${s.sites.B}"`));

    reply = async () => {
      throw new Error("provider down");
    };
    const down = await ask(app, ACTORS.buyer.id, s.cid, "Is the campaign done?");
    assert.equal(down.mode, "replay");
    assert.equal(done(down).fallback, "provider_unavailable");
  } finally {
    await app.close();
  }
});
