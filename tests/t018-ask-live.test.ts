import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetModel, createLiveModel, parseTimeoutMs, type LiveModel } from "../src/ask/live.js";

test("T-018e: a bad timeout value falls back to the default instead of breaking live mode", () => {
  assert.equal(parseTimeoutMs(undefined), 20_000);
  assert.equal(parseTimeoutMs("abc"), 20_000);
  assert.equal(parseTimeoutMs("-5"), 20_000);
  assert.equal(parseTimeoutMs("0"), 20_000);
  assert.equal(parseTimeoutMs("999999"), 60_000);
  assert.equal(parseTimeoutMs("15000"), 15_000);
});

test("T-018e: live calls are capped in flight and per minute; over the cap the call fails closed", async () => {
  let now = 0;
  const release: (() => void)[] = [];
  const slow: LiveModel = () => new Promise((resolve) => release.push(() => resolve("ok")));
  const model = budgetModel(slow, { maxInFlight: 2, perMinute: 3, now: () => now });

  const a = model("s", "u");
  const b = model("s", "u");
  await assert.rejects(model("s", "u"), /busy/);
  release.splice(0).forEach((r) => r());
  assert.equal(await a, "ok");
  assert.equal(await b, "ok");

  const c = model("s", "u");
  release.splice(0).forEach((r) => r());
  assert.equal(await c, "ok");
  await assert.rejects(model("s", "u"), /budget/);

  now += 60_001;
  const d = model("s", "u");
  release.splice(0).forEach((r) => r());
  assert.equal(await d, "ok");
});

test("T-018e: an endless provider body is cut at the size cap instead of buffered", { timeout: 5_000 }, async (t) => {
  const chunk = new TextEncoder().encode("x".repeat(16_384));
  const endless = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(chunk) });
  t.mock.method(globalThis, "fetch", async () => new Response(endless, { status: 200 }));
  const model = createLiveModel({ baseUrl: "http://127.0.0.1:9", model: "m", apiKey: "k", timeoutMs: 60_000 });
  await assert.rejects(model("s", "u"), /too large/);
});
