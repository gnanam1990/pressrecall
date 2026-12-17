import { createParser } from "@openuidev/lang-core";
import {
  ASK_ACTIONS,
  COMPONENT_NAMES,
  NOTE_TONES,
  WALL_FILTERS,
  askSpec,
  type ActionName,
} from "./spec.js";
import type { ModelFacts } from "./facts.js";

/*
 * Programs for the Ask screen: the code-built replay/fallback program, the
 * validator every live program must pass before a single line streams, and
 * the system prompt. Programs only carry references; the page looks up
 * every figure from host facts.
 */

export const MAX_PROGRAM_CHARS = 12_000;
const MAX_NODES = 40;
const MAX_DEPTH = 6;
const MAX_BLOCKS = 4;
const MAX_NOTE_CHARS = 160;
const MAX_TITLE_CHARS = 80;
export const MAX_QUESTION_CHARS = 500;

export type AskIntent =
  | { kind: "stale" }
  | { kind: "why"; siteId: string | null }
  | { kind: "cost"; siteId: string | null }
  | { kind: "proof" }
  | { kind: "done" }
  | { kind: "overview" };

export type FallbackReason = "provider_unavailable" | "invalid_output";

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

const lang = (value: string): string => JSON.stringify(value);

// ---------- question handling ----------

/** Removes contact details, links and long numbers before a question reaches the model. */
export function scrubQuestion(question: string): string {
  return question
    .slice(0, MAX_QUESTION_CHARS)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[removed]")
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[removed]")
    .replace(/\b0x[0-9a-f]{8,}\b/gi, "[removed]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[removed]")
    .replace(/[<>]/g, " ")
    .trim();
}

function mentionedSite(question: string, facts: ModelFacts): string | null {
  const match = /\bsite\s+([A-Za-z0-9_-]{1,16})\b/i.exec(question);
  if (!match) return null;
  const code = match[1]!.toLowerCase();
  return facts.sites.find((s) => s.code.toLowerCase() === code)?.id ?? null;
}

/** Keyword routing for replay mode and the fallback. Live mode lets the model choose. */
export function detectIntent(question: string, facts: ModelFacts): AskIntent {
  const q = question.toLowerCase();
  const siteId = mentionedSite(question, facts);
  if (/\bproofs?\b/.test(q)) return { kind: "proof" };
  if (/\b(cost|costs|price|prices|quote|quotes|pay|spend|cheap|how much)\b/.test(q)) return { kind: "cost", siteId };
  if (/\b(why|reason|explain)\b/.test(q)) return { kind: "why", siteId };
  if (/\b(done|finished|complete|completed|release|released|accept|acceptance|close|closed|ready)\b/.test(q)) {
    return { kind: "done" };
  }
  if (/\b(old|stale|wrong|outdated|date|reprints?|which|where)\b/.test(q)) return { kind: "stale" };
  if (siteId) return { kind: "why", siteId };
  return { kind: "overview" };
}

// ---------- the code-built program ----------

interface Block {
  name: string;
  expr: string;
}

function screen(title: string, blocks: Block[]): string {
  const used = blocks.slice(0, MAX_BLOCKS);
  return [
    `root = Screen(${lang(title)}, [${used.map((b) => b.name).join(", ")}])`,
    ...used.map((b) => `${b.name} = ${b.expr}`),
  ].join("\n");
}

const note = (text: string, tone: (typeof NOTE_TONES)[number]): Block => ({
  name: "note",
  expr: `Note(${lang(text)}, ${lang(tone)})`,
});

const summary = (facts: ModelFacts): Block => ({
  name: "summary",
  expr: `RecallSummary(${lang(facts.campaignId)}, @OpenStage("sites"))`,
});

function staleCard(siteId: string): Block {
  return { name: "site", expr: `StaleSiteCard(${lang(siteId)}, @OpenSite(${lang(siteId)}))` };
}

function staleProgram(facts: ModelFacts): string {
  const reprints = facts.sites.filter((s) => s.state === "REPRINT");
  if (reprints.length === 0) {
    return screen("Posters that show the old date", [
      note("No site needs a reprint right now. Check the open sites on the wall map.", "ok"),
      { name: "map", expr: `WallMap("ALL")` },
    ]);
  }
  return screen("Posters that show the old date", [
    note("These sites carry the old date in ink. A redirect cannot fix printed ink, so each one needs a reprint.", "warn"),
    { name: "map", expr: `WallMap("REPRINT")` },
    staleCard(reprints[0]!.id),
  ]);
}

function whyProgram(siteId: string | null, facts: ModelFacts): string {
  const target = siteId ?? facts.sites.find((s) => s.state !== "VERIFIED")?.id ?? facts.sites[0]?.id;
  if (!target) return overviewProgram(facts);
  const blocks: Block[] = [staleCard(target)];
  if (facts.requests.some((r) => r.siteId === target)) {
    blocks.push({ name: "cost", expr: `ReprintQuote(${lang(target)}, @OpenStage("quotes"))` });
  }
  return screen("Why this site is in its state", blocks);
}

function costProgram(siteId: string | null, facts: ModelFacts): string {
  if (facts.requests.length === 0) {
    const text = ["buyer", "agent"].includes(facts.role)
      ? "No shop has been asked for a quote yet. Send a request from the quotes card."
      : "Quotes and prices are visible to the buyer only.";
    return screen("What a reprint will cost", [note(text, "info"), summary(facts)]);
  }
  const request =
    facts.requests.find((r) => r.siteId === siteId) ??
    facts.requests.find((r) => r.quoteCount > 0) ??
    facts.requests[0]!;
  const blocks: Block[] = [];
  if (siteId && request.siteId === siteId) {
    blocks.push({ name: "range", expr: `ReprintQuote(${lang(siteId)}, @OpenStage("quotes"))` });
  }
  blocks.push({ name: "quotes", expr: `QuoteCompare(${lang(request.id)}, @OpenStage("quotes"))` });
  blocks.push(
    note("Every shop quote is listed in the order it arrived. The buyer approves and pays only in the workspace cards, in sandbox.", "info")
  );
  return screen("What a reprint will cost", blocks);
}

function proofProgram(facts: ModelFacts): string {
  if (facts.quotes.length === 0) {
    return screen("Print proofs", [
      note("Proofs are visible to the buyer only, once a shop has quoted.", "info"),
      summary(facts),
    ]);
  }
  const badges = facts.quotes.slice(0, MAX_BLOCKS - 1).map((q, i) => ({
    name: `proof${String.fromCharCode(97 + i)}`,
    expr: `ProofBadge(${lang(q.id)})`,
  }));
  return screen("Print proofs", [
    note("A quote can be approved only with its shop's latest proof bound to it.", "info"),
    ...badges,
  ]);
}

function doneProgram(facts: ModelFacts): string {
  if (!facts.release) {
    return screen("Is the campaign done?", [
      note("The acceptance report is visible to the buyer and the field agent. Here is where every site stands.", "info"),
      summary(facts),
    ]);
  }
  const open = facts.release.unresolvedCount > 0 || facts.release.exceptionCount > 0;
  const text = facts.release.released
    ? "The campaign is released. The client link shows the redacted snapshot."
    : open
      ? "Some sites are still open, so release needs every site verified or a signed-off exception."
      : "Every site is verified. The buyer can release from the release card.";
  return screen("Is the campaign done?", [
    { name: "report", expr: `AcceptanceReport(${lang(facts.campaignId)}, @OpenStage("release"))` },
    note(text, open && !facts.release.released ? "warn" : "ok"),
    summary(facts),
  ]);
}

function overviewProgram(facts: ModelFacts): string {
  return screen("Recall status", [
    summary(facts),
    { name: "map", expr: `WallMap("ALL")` },
    note("Ask about one site, the reprint cost or whether the campaign is done.", "info"),
  ]);
}

/** The deterministic program used in replay mode and as the fallback. */
export function replayProgram(intent: AskIntent, facts: ModelFacts): string {
  switch (intent.kind) {
    case "stale":
      return staleProgram(facts);
    case "why":
      return whyProgram(intent.siteId, facts);
    case "cost":
      return costProgram(intent.siteId, facts);
    case "proof":
      return proofProgram(facts);
    case "done":
      return doneProgram(facts);
    case "overview":
      return overviewProgram(facts);
  }
}

// ---------- validation ----------

const URL_PATTERN = /(\w+:\/\/|www\.|javascript:|data:|<\s*\/?\s*[a-z])/i;

type ElementNode = { type: "element"; typeName: string; props: Record<string, unknown> };
type ActionNode = { k: "Comp"; name: string; args: { k: string; v: unknown }[] };

function isElement(value: unknown): value is ElementNode {
  return typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";
}

function isAction(value: unknown): value is ActionNode {
  return typeof value === "object" && value !== null && (value as { k?: unknown }).k === "Comp";
}

class ProgramChecker {
  readonly errors: string[] = [];
  private nodes = 0;
  private readonly sites: Set<string>;
  private readonly requests: Set<string>;
  private readonly quotes: Set<string>;
  private readonly sitesWithRequest: Set<string>;

  constructor(private readonly facts: ModelFacts) {
    this.sites = new Set(facts.sites.map((s) => s.id));
    this.requests = new Set(facts.requests.map((r) => r.id));
    this.quotes = new Set(facts.quotes.map((q) => q.id));
    this.sitesWithRequest = new Set(facts.requests.map((r) => r.siteId));
  }

  private fail(message: string): void {
    if (!this.errors.includes(message)) this.errors.push(message);
  }

  private ref(value: unknown, known: Set<string>, field: string): void {
    if (typeof value !== "string" || !known.has(value)) this.fail(`${field} references an unknown ID`);
  }

  /** An optional navigation action with exactly one expected string argument. */
  private action(props: Record<string, unknown>, key: string, name: ActionName, expected: string): void {
    const value = props[key];
    if (value === undefined || value === null) return;
    if (!isAction(value)) {
      this.fail(`${key} must be a single action`);
      return;
    }
    if (value.name !== name) {
      this.fail(`action ${value.name} is not allowed here`);
      return;
    }
    const [arg, ...rest] = value.args ?? [];
    if (!arg || arg.k !== "Str" || typeof arg.v !== "string" || rest.length > 0) {
      this.fail(`action ${name} needs exactly one argument`);
      return;
    }
    if (arg.v !== expected) this.fail(`action ${name} targets something else`);
  }

  /** Short plain text the model may write. Figures stay with host components. */
  private plainText(value: unknown, kind: string, max: number): void {
    const text = typeof value === "string" ? value.trim() : "";
    if (text === "") this.fail(`${kind} needs text`);
    if (text.length > max) this.fail(`${kind} text is too long`);
    // \p{N} covers every script's digits, so no price, date or count slips through.
    if (/\p{N}/u.test(text)) this.fail(`${kind} text must not contain digits`);
    if (URL_PATTERN.test(text)) this.fail(`${kind} text contains a URL or markup`);
  }

  private campaign(value: unknown): void {
    if (value !== this.facts.campaignId) this.fail("campaignId is not this campaign");
  }

  private screen(props: Record<string, unknown>, depth: number): void {
    if (depth !== 1) this.fail("Screen must be the root");
    this.plainText(props.title, "title", MAX_TITLE_CHARS);
    const blocks = Array.isArray(props.blocks) ? props.blocks.filter(isElement) : [];
    if (blocks.length === 0 || blocks.length > MAX_BLOCKS) this.fail(`a screen holds one to ${MAX_BLOCKS} blocks`);
    if (blocks.filter((b) => b.typeName === "Note").length > 1) this.fail("a screen holds at most one Note");
  }

  private component(node: ElementNode, depth: number): void {
    const p = node.props ?? {};
    switch (node.typeName) {
      case "Screen":
        this.screen(p, depth);
        return;
      case "Note":
        this.plainText(p.text, "note", MAX_NOTE_CHARS);
        if (p.tone !== undefined && p.tone !== null && !(NOTE_TONES as readonly unknown[]).includes(p.tone)) {
          this.fail("note tone is unknown");
        }
        return;
      case "WallMap":
        if (!(WALL_FILTERS as readonly unknown[]).includes(p.filter)) this.fail("wall map filter is unknown");
        return;
      case "StaleSiteCard":
        this.ref(p.siteId, this.sites, "siteId");
        this.action(p, "onOpen", "OpenSite", String(p.siteId));
        return;
      case "ReprintQuote":
        this.ref(p.siteId, this.sitesWithRequest, "siteId with a quote request");
        this.action(p, "onOpen", "OpenStage", "quotes");
        return;
      case "QuoteCompare":
        this.ref(p.requestId, this.requests, "requestId");
        this.action(p, "onOpen", "OpenStage", "quotes");
        return;
      case "ProofBadge":
        this.ref(p.quoteId, this.quotes, "quoteId");
        return;
      case "RecallSummary":
        this.campaign(p.campaignId);
        this.action(p, "onOpen", "OpenStage", "sites");
        return;
      case "AcceptanceReport":
        if (!this.facts.release) this.fail("the acceptance report is not available to this role");
        this.campaign(p.campaignId);
        this.action(p, "onOpen", "OpenStage", "release");
        return;
      default:
        this.fail(`unknown component ${node.typeName}`);
    }
  }

  visit(value: unknown, depth: number): void {
    if (Array.isArray(value)) {
      value.forEach((item) => this.visit(item, depth));
      return;
    }
    if (!isElement(value)) return;
    this.nodes += 1;
    if (this.nodes > MAX_NODES) {
      this.fail("too many nodes");
      return;
    }
    if (depth > MAX_DEPTH) {
      this.fail("nesting is too deep");
      return;
    }
    if (!(COMPONENT_NAMES as readonly string[]).includes(value.typeName)) {
      this.fail(`unknown component ${value.typeName}`);
      return;
    }
    this.component(value, depth);
    for (const child of Object.values(value.props ?? {})) this.visit(child, depth + 1);
  }
}

const parser = createParser(askSpec.toJSONSchema(), "Screen");

/** Parses with the SDK and fails closed on anything outside the caller's facts. */
export function validateProgram(program: string, facts: ModelFacts): ValidationResult {
  if (program.length > MAX_PROGRAM_CHARS) return { ok: false, errors: ["program exceeds the size bound"] };
  if (program.trim() === "") return { ok: false, errors: ["empty program"] };
  const parsed = parser.parse(program);
  const errors: string[] = [];
  if (parsed.meta.incomplete) errors.push("program is incomplete");
  if (parsed.meta.errors.length > 0) errors.push(...parsed.meta.errors.map((e) => `parse: ${e.code}`));
  if (parsed.meta.unresolved.length > 0) errors.push("program has unresolved references");
  if (parsed.meta.orphaned.length > 0) errors.push("program has unused statements");
  if (!parsed.root || parsed.root.typeName !== "Screen") errors.push("root must be one Screen");
  if (parsed.root) {
    const checker = new ProgramChecker(facts);
    checker.visit(parsed.root, 1);
    errors.push(...checker.errors);
  }
  return { ok: errors.length === 0, errors };
}

// ---------- prompt ----------

export const SYSTEM_PREAMBLE =
  "You arrange one answer screen for a print-recall campaign. Emit only a valid OpenUI Lang program in the provided grammar. " +
  "Pick the components that answer the question and put the one that answers it first. " +
  "Use only the exact references present in the request facts. Components show every figure, state and reason themselves. " +
  "Use one root, no URLs, no HTML, no inline code and no new actions. Never invent figures, never pick or recommend a quote, " +
  "and never offer to pay, approve, release or sign. If the request cannot be answered, return an empty result so the host can fall back.";

const GENERIC_ACTION_SECTION = /## Action — Button Behavior[\s\S]*?(?=## Hoisting)/;
const GENERIC_CHOICE_RULE = /^- Choose components that best represent the content.*$/m;
const GENERIC_ACTION_HINT = /^Props typed `ActionExpression`.*$/m;

function actionSection(): string {
  const lines = ASK_ACTIONS.map(
    (entry) => `- @${entry.name}(${Object.keys(entry.params.shape).join(", ")}) — ${entry.description}`
  );
  return [
    "## Actions",
    "",
    'An action prop takes exactly one @step, for example @OpenSite("plc_x") or @OpenStage("quotes"). Steps only open a workspace card; people do every write there.',
    "",
    ...lines,
    "",
    "",
  ].join("\n");
}

export function systemPrompt(): string {
  const generated = askSpec.prompt({
    preamble: SYSTEM_PREAMBLE,
    additionalRules: [
      "The request facts list sites, quote requests, quotes and the release state this person may see. Use only those IDs.",
      "Never copy figures, prices, dates or site codes into Screen titles or Note text. Notes have no digits.",
      'StaleSiteCard may take @OpenSite with its own siteId. ReprintQuote and QuoteCompare may take @OpenStage("quotes"). RecallSummary may take @OpenStage("sites"). AcceptanceReport may take @OpenStage("release").',
      "Use AcceptanceReport only when the facts include release, and quote components only when the facts include quotes.",
      "A Screen holds one to four blocks and at most one Note.",
      "Never use @ToAssistant or @OpenUrl, and never use components that are not listed above.",
    ],
  });
  return generated
    .replace(GENERIC_ACTION_HINT, "Props typed `ActionExpression` take exactly one @step from the Actions section.")
    .replace(GENERIC_ACTION_SECTION, actionSection())
    .replace(GENERIC_CHOICE_RULE, "- Choose the blocks that best answer this person's question.");
}

/** The model's only input besides the system prompt. The question is the asker's own words, marked untrusted. */
export function userMessage(question: string, facts: ModelFacts): string {
  return JSON.stringify({
    question: `<untrusted>${scrubQuestion(question)}</untrusted>`,
    facts,
    actions: ["OpenSite", "OpenStage"],
  });
}
