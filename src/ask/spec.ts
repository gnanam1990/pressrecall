import { action, createLibrary, defineAction, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";

/*
 * The Ask screen contract without renderers. The server (prompt, parser,
 * validator) and the browser bundle (web-src/ask) both import this file, so
 * the model, the validator and the page share one vocabulary.
 *
 * Components only carry references. The host looks up every figure, state
 * and reason from facts that existing PressRecall code computed.
 */

/**
 * Plan item states: OBSERVED or UNKNOWN when a site is added, then what
 * planner.classify() decides, or EXCEPTION after a signed-off exception.
 */
export const SITE_STATES = ["VERIFIED", "OBSERVED", "UNKNOWN", "REPRINT", "REDIRECT_CHECK", "EXCEPTION"] as const;
export const WALL_FILTERS = ["ALL", ...SITE_STATES] as const;
/** Workspace cards a generated screen may open. Payment stays a fixed card the model never targets. */
export const STAGES = ["sites", "quotes", "delivery", "release"] as const;
export const NOTE_TONES = ["info", "warn", "ok"] as const;

/** Both actions only navigate to an existing workspace card. Neither writes anything. */
export const openSiteAction = defineAction({
  name: "OpenSite",
  description: "Open one site's card in the campaign workspace. Navigation only.",
  params: z.object({ siteId: z.string().describe("A site reference from the request") }),
});

export const openStageAction = defineAction({
  name: "OpenStage",
  description: "Open one stage card in the campaign workspace. Navigation only.",
  params: z.object({ stage: z.enum(STAGES).describe("sites, quotes, delivery or release") }),
});

export const noteProps = z.object({
  text: z.string().describe("One plain sentence, at most 160 characters, no digits, prices, dates or names"),
  tone: z.enum(NOTE_TONES).optional().describe("info, warn or ok"),
});

export const wallMapProps = z.object({
  filter: z.enum(WALL_FILTERS).describe("ALL, or one site state to highlight; the host decides which sites match"),
});

export const staleSiteCardProps = z.object({
  siteId: z.string().describe("A site reference from the request"),
  onOpen: action().optional().describe("@OpenSite with the same site reference"),
});

export const reprintQuoteProps = z.object({
  siteId: z.string().describe("A site reference that has a quote request"),
  onOpen: action().optional().describe('@OpenStage("quotes")'),
});

export const quoteCompareProps = z.object({
  requestId: z.string().describe("A quote request reference; the host lists every quote in its own order"),
  onOpen: action().optional().describe('@OpenStage("quotes")'),
});

export const proofBadgeProps = z.object({
  quoteId: z.string().describe("A quote reference from the request"),
});

export const recallSummaryProps = z.object({
  campaignId: z.string().describe("The campaign reference from the request"),
  onOpen: action().optional().describe('@OpenStage("sites")'),
});

export const acceptanceReportProps = z.object({
  campaignId: z.string().describe("The campaign reference from the request"),
  onOpen: action().optional().describe('@OpenStage("release")'),
});

export const DESCRIPTIONS = {
  Screen: "The single root of an answer. Holds one to four blocks in reading order.",
  Note: "A short sentence that tells this person what matters now. Never repeats figures.",
  WallMap: "A grid of every site by site code, coloured by state, with one state highlighted.",
  StaleSiteCard: "Why one site is in its state: the host's reason, the installed and target revisions and the ink fields that differ.",
  ReprintQuote: "What a reprint for one site would cost: the host's lowest and highest quote and how many shops quoted.",
  QuoteCompare: "Every shop quote for one request in submission order, with price, quantity, expiry and proof. Never picks a quote.",
  ProofBadge: "Whether one quote has a bound print proof and whether it is still valid.",
  RecallSummary: "How many sites are verified, need a reprint, need a redirect check or are unknown.",
  AcceptanceReport: "Whether the campaign can be released: open sites, exceptions, deliveries and the sandbox settlement total.",
} as const;

const NoteSpec = defineComponent({ name: "Note", description: DESCRIPTIONS.Note, props: noteProps, component: null });
const WallMapSpec = defineComponent({ name: "WallMap", description: DESCRIPTIONS.WallMap, props: wallMapProps, component: null });
const StaleSiteCardSpec = defineComponent({ name: "StaleSiteCard", description: DESCRIPTIONS.StaleSiteCard, props: staleSiteCardProps, component: null });
const ReprintQuoteSpec = defineComponent({ name: "ReprintQuote", description: DESCRIPTIONS.ReprintQuote, props: reprintQuoteProps, component: null });
const QuoteCompareSpec = defineComponent({ name: "QuoteCompare", description: DESCRIPTIONS.QuoteCompare, props: quoteCompareProps, component: null });
const ProofBadgeSpec = defineComponent({ name: "ProofBadge", description: DESCRIPTIONS.ProofBadge, props: proofBadgeProps, component: null });
const RecallSummarySpec = defineComponent({ name: "RecallSummary", description: DESCRIPTIONS.RecallSummary, props: recallSummaryProps, component: null });
const AcceptanceReportSpec = defineComponent({ name: "AcceptanceReport", description: DESCRIPTIONS.AcceptanceReport, props: acceptanceReportProps, component: null });

export const screenProps = z.object({
  title: z.string().describe("Short heading for the answer, no names or figures"),
  blocks: z
    .array(
      z.union([
        NoteSpec.ref,
        WallMapSpec.ref,
        StaleSiteCardSpec.ref,
        ReprintQuoteSpec.ref,
        QuoteCompareSpec.ref,
        ProofBadgeSpec.ref,
        RecallSummarySpec.ref,
        AcceptanceReportSpec.ref,
      ])
    )
    .describe("One to four blocks in reading order, the block that answers the question first"),
});

const ScreenSpec = defineComponent({ name: "Screen", description: DESCRIPTIONS.Screen, props: screenProps, component: null });

export const COMPONENT_NAMES = [
  "Screen",
  "Note",
  "WallMap",
  "StaleSiteCard",
  "ReprintQuote",
  "QuoteCompare",
  "ProofBadge",
  "RecallSummary",
  "AcceptanceReport",
] as const;
export type ComponentName = (typeof COMPONENT_NAMES)[number];
export const ACTION_NAMES = ["OpenSite", "OpenStage"] as const;
export type ActionName = (typeof ACTION_NAMES)[number];
export const ASK_ACTIONS = [openSiteAction, openStageAction];

/** Renderer-free library: prompt generation and the JSON schema for the parser. */
export const askSpec = createLibrary({
  root: "Screen",
  components: [
    ScreenSpec,
    NoteSpec,
    WallMapSpec,
    StaleSiteCardSpec,
    ReprintQuoteSpec,
    QuoteCompareSpec,
    ProofBadgeSpec,
    RecallSummarySpec,
    AcceptanceReportSpec,
  ],
  actions: ASK_ACTIONS,
});
