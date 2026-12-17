import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_NAMES,
  COMPONENT_NAMES,
  SITE_STATES,
  acceptanceReportProps,
  noteProps,
  proofBadgeProps,
  quoteCompareProps,
  recallSummaryProps,
  reprintQuoteProps,
  screenProps,
  staleSiteCardProps,
  wallMapProps,
  askSpec,
} from "../src/ask/spec.js";

/**
 * T-018a — OpenUI Ask spec. Each component's schema accepts a valid fixture
 * and rejects a bad one; the library exposes only navigation actions.
 */
test("T-018a: every component schema parses a valid fixture and rejects a bad one", () => {
  const cases: [string, { safeParse: (v: unknown) => { success: boolean } }, unknown, unknown][] = [
    ["Note", noteProps, { text: "Two sites still show the old date.", tone: "warn" }, { text: 3 }],
    ["WallMap", wallMapProps, { filter: "REPRINT" }, { filter: "EVERYTHING" }],
    ["StaleSiteCard", staleSiteCardProps, { siteId: "plc_1" }, { siteId: 7 }],
    ["ReprintQuote", reprintQuoteProps, { siteId: "plc_1" }, {}],
    ["QuoteCompare", quoteCompareProps, { requestId: "qreq_1" }, { requestId: ["qreq_1"] }],
    ["ProofBadge", proofBadgeProps, { quoteId: "qt_1" }, { quoteId: null }],
    ["RecallSummary", recallSummaryProps, { campaignId: "cmp_1" }, {}],
    ["AcceptanceReport", acceptanceReportProps, { campaignId: "cmp_1" }, { campaignId: false }],
    ["Screen", screenProps, { title: "Recall status", blocks: [] }, { blocks: [] }],
  ];
  for (const [name, schema, good, bad] of cases) {
    assert.equal(schema.safeParse(good).success, true, `${name} accepts a valid fixture`);
    assert.equal(schema.safeParse(bad).success, false, `${name} rejects a bad fixture`);
  }
});

test("T-018a: the library lists the card's components and only navigation actions", () => {
  assert.deepEqual(
    [...COMPONENT_NAMES].sort(),
    [
      "AcceptanceReport",
      "Note",
      "ProofBadge",
      "QuoteCompare",
      "RecallSummary",
      "ReprintQuote",
      "Screen",
      "StaleSiteCard",
      "WallMap",
    ]
  );
  assert.deepEqual([...ACTION_NAMES].sort(), ["OpenSite", "OpenStage"]);
  assert.deepEqual([...SITE_STATES], ["VERIFIED", "OBSERVED", "UNKNOWN", "REPRINT", "REDIRECT_CHECK", "EXCEPTION"]);
  const prompt = askSpec.prompt({ preamble: "x" });
  for (const name of COMPONENT_NAMES) assert.match(prompt, new RegExp(name));
  // The model never sees a payment, approval or signing verb as an action.
  for (const verb of ["Pay", "Approve", "Execute", "Sign", "Release"]) {
    assert.equal(ACTION_NAMES.some((a) => a.includes(verb)), false, `${verb} is not an action`);
  }
});
