import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectIntent,
  replayProgram,
  systemPrompt,
  validateProgram,
  type AskIntent,
} from "../src/ask/program.js";
import type { ModelFacts } from "../src/ask/facts.js";

const FACTS: ModelFacts = {
  campaignId: "cmp_1",
  role: "buyer",
  ledger: "SANDBOX",
  sites: [
    { id: "plc_a", code: "A", state: "VERIFIED" },
    { id: "plc_b", code: "B", state: "REPRINT" },
    { id: "plc_c", code: "C", state: "REDIRECT_CHECK" },
    { id: "plc_d", code: "D", state: "UNKNOWN" },
  ],
  requests: [{ id: "qreq_1", siteId: "plc_b", quoteCount: 2 }],
  quotes: [
    { id: "qt_1", requestId: "qreq_1", proofBound: true, expired: false },
    { id: "qt_2", requestId: "qreq_1", proofBound: false, expired: false },
  ],
  release: { state: "ACTIVE", unresolvedCount: 3, exceptionCount: 0, released: false },
};

const COORD: ModelFacts = { ...FACTS, role: "coordinator", requests: [], quotes: [], release: null };

/**
 * T-018c — Program validator and code-built fallback. The fallback is valid
 * for every intent; anything outside the facts or the action list fails.
 */
test("T-018c: the four demo questions pick four different screens", () => {
  const intents = [
    "Which posters show the old date?",
    "Why is site B a reprint?",
    "What will a reprint cost?",
    "Is the campaign done?",
  ].map((q) => detectIntent(q, FACTS));
  assert.deepEqual(intents.map((i) => i.kind), ["stale", "why", "cost", "done"]);
  assert.equal((intents[1] as Extract<AskIntent, { kind: "why" }>).siteId, "plc_b");

  const programs = intents.map((i) => replayProgram(i, FACTS));
  assert.match(programs[0]!, /WallMap\("REPRINT"\)/);
  assert.match(programs[1]!, /StaleSiteCard\("plc_b"/);
  assert.match(programs[2]!, /QuoteCompare\("qreq_1"/);
  assert.match(programs[3]!, /AcceptanceReport\("cmp_1"/);
  for (const p of programs) {
    const result = validateProgram(p, FACTS);
    assert.deepEqual(result.errors, [], p);
  }
});

test("T-018c: every intent's fallback validates, also for a role without quotes", () => {
  const all: AskIntent[] = [
    { kind: "stale" },
    { kind: "why", siteId: "plc_c" },
    { kind: "why", siteId: null },
    { kind: "cost", siteId: null },
    { kind: "cost", siteId: "plc_b" },
    { kind: "proof" },
    { kind: "done" },
    { kind: "overview" },
  ];
  for (const facts of [FACTS, COORD]) {
    for (const intent of all) {
      const p = replayProgram(intent, facts);
      assert.deepEqual(validateProgram(p, facts).errors, [], `${facts.role} ${intent.kind}: ${p}`);
    }
  }
  // A coordinator asking about cost is told, without any quote component.
  const p = replayProgram({ kind: "cost", siteId: null }, COORD);
  assert.doesNotMatch(p, /QuoteCompare|ReprintQuote|ProofBadge/);
});

test("T-018c: programs outside the facts, the actions or the size caps are rejected", () => {
  const bad: [string, string][] = [
    ["unknown site", 'root = Screen("Site", [c])\nc = StaleSiteCard("plc_zzz")'],
    ["unknown request", 'root = Screen("Cost", [c])\nc = QuoteCompare("qreq_9")'],
    ["unknown action", 'root = Screen("Pay", [c])\nc = StaleSiteCard("plc_b", @Pay("plc_b"))'],
    ["action to another site", 'root = Screen("Site", [c])\nc = StaleSiteCard("plc_b", @OpenSite("plc_a"))'],
    ["wrong stage", 'root = Screen("Cost", [c])\nc = QuoteCompare("qreq_1", @OpenStage("release"))'],
    ["digits in note", 'root = Screen("Status", [n, m])\nn = Note("Pay 42000 now", "warn")\nm = WallMap("ALL")'],
    ["url in title", 'root = Screen("see https://evil.example", [m])\nm = WallMap("ALL")'],
    ["no root screen", 'root = WallMap("ALL")'],
    ["empty", ""],
    ["five blocks", 'root = Screen("Too much", [a, b, c, d, e])\na = WallMap("ALL")\nb = WallMap("REPRINT")\nc = RecallSummary("cmp_1")\nd = StaleSiteCard("plc_b")\ne = StaleSiteCard("plc_c")'],
    ["wrong campaign", 'root = Screen("Status", [m])\nm = RecallSummary("cmp_other")'],
    ["oversize", `root = Screen("${"x".repeat(12_100)}", [m])\nm = WallMap("ALL")`],
  ];
  for (const [label, program] of bad) {
    assert.equal(validateProgram(program, FACTS).ok, false, label);
  }
  // A role without the report or quotes cannot be shown them.
  assert.equal(validateProgram('root = Screen("Done?", [r])\nr = AcceptanceReport("cmp_1")', COORD).ok, false);
  assert.equal(validateProgram('root = Screen("Proof", [p])\np = ProofBadge("qt_1")', COORD).ok, false);
});

test("T-018c: the system prompt lists our actions and forbids chat actions", () => {
  const prompt = systemPrompt();
  assert.match(prompt, /@OpenSite/);
  assert.match(prompt, /@OpenStage/);
  assert.match(prompt, /Never use @ToAssistant or @OpenUrl/);
  assert.doesNotMatch(prompt, /## Action — Button Behavior/);
});
