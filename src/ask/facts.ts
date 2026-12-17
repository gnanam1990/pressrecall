import type { Db } from "../db/connection.js";
import type { Actor } from "../http/auth.js";
import { canonicalize } from "../domain/canon.js";
import { nowIso } from "../domain/ids.js";
import {
  getCampaign,
  placementView,
  type PlacementRow,
  type RevisionRow,
} from "../services/campaigns.js";
import { installationStatus } from "../services/fulfillment.js";
import {
  approvalEligible,
  quoteView,
  type ApprovalRow,
  type QuoteRequestRow,
  type QuoteRow,
} from "../services/quotes.js";
import { buildReport } from "../services/release.js";

/*
 * Ask query tools. Each one is a thin read over existing PressRecall code.
 * `host` is what the browser renders from; `model` is the much smaller
 * reference list the model may arrange. Neither carries a payee, a contact
 * field, a session or an evidence path. evaluateCampaign() makes network
 * calls, so it stays a human refresh in the workspace and is never run here.
 */

export interface HostSite {
  id: string;
  code: string;
  label: string;
  format: string;
  state: string;
  reason: string;
  managedRedirect: boolean;
  observedSeq: number | null;
  targetSeq: number | null;
  inkDiffs: string[];
  installation: string;
  deadline: string | null;
}

export interface HostRequest {
  id: string;
  siteId: string;
  qty: number;
  dimensions: string;
  deadline: string | null;
  status: string;
  quoteIds: string[];
  lowAtoms: number | null;
  highAtoms: number | null;
  token: string | null;
}

export interface HostQuote {
  id: string;
  requestId: string;
  printerId: string;
  qty: number;
  priceAtoms: number;
  token: string;
  network: string;
  expiresAt: string;
  expired: boolean;
  hashPrefix: string;
  proofBound: boolean;
  proofDigestPrefix: string | null;
  approved: boolean;
  approvalNote: string | null;
}

export interface HostReport {
  state: string;
  counts: Record<string, number>;
  unresolved: string[];
  exceptionTypes: string[];
  evidenceClass: string;
  settledAtoms: number;
  sandboxSettledAtoms: number;
  liveSettledAtoms: number;
  committedAtoms: number;
  avoidedUnits: number;
  released: { status: string; releasedAt: string } | null;
}

export interface HostData {
  campaign: { id: string; name: string; status: string; capAtoms: number; token: string };
  ledger: string;
  role: string;
  siteOrder: string[];
  sites: Record<string, HostSite>;
  requests: Record<string, HostRequest>;
  quotes: Record<string, HostQuote>;
  report: HostReport | null;
}

export interface ModelFacts {
  campaignId: string;
  role: string;
  ledger: "SANDBOX" | "LIVE";
  sites: { id: string; code: string; state: string }[];
  requests: { id: string; siteId: string; quoteCount: number }[];
  quotes: { id: string; requestId: string; proofBound: boolean; expired: boolean }[];
  release: { state: string; unresolvedCount: number; exceptionCount: number; released: boolean } | null;
}

export interface AskFacts {
  host: HostData;
  model: ModelFacts;
}

const isSandbox = (label: string): boolean => label.startsWith("SANDBOX");

/** Quotes and RFQs follow the same rule as GET /api/campaigns/:id/quotes. */
export function canSeeQuotes(actor: Actor): boolean {
  return ["buyer", "agent"].includes(actor.role) && actor.scopes.includes("quotes:read");
}

/** The report follows the same rule as GET /api/campaigns/:id/report. */
export function canSeeReport(actor: Actor): boolean {
  return ["buyer", "agent"].includes(actor.role) && actor.scopes.includes("release:read");
}

function revisionsById(db: Db, campaignId: string): Map<string, RevisionRow> {
  const rows = db
    .prepare("SELECT * FROM revisions WHERE campaign_id = ?")
    .all(campaignId) as unknown as RevisionRow[];
  return new Map(rows.map((r) => [r.id, r]));
}

/** The same ink-field comparison planner.classify() makes, listed per field. */
function inkDiffs(placement: PlacementRow, observed?: RevisionRow, target?: RevisionRow): string[] {
  if (!observed || !target) return [];
  const fields = JSON.parse(placement.ink_fields ?? "[]") as string[];
  const obs = JSON.parse(observed.body) as Record<string, unknown>;
  const tgt = JSON.parse(target.body) as Record<string, unknown>;
  return fields.filter((f) => canonicalize(obs[f]) !== canonicalize(tgt[f]));
}

/** get_plan_items + get_placement + get_installation_status. */
export function getSites(db: Db, campaignId: string): HostSite[] {
  const revisions = revisionsById(db, campaignId);
  const rows = db
    .prepare("SELECT * FROM placements WHERE campaign_id = ? ORDER BY site_code")
    .all(campaignId) as unknown as PlacementRow[];
  return rows.map((p) => {
    const view = placementView(db, p) as {
      planItem: { state: string; reason: string; targetRevisionId: string } | null;
    };
    const item = view.planItem;
    const observed = p.observed_revision_id ? revisions.get(p.observed_revision_id) : undefined;
    const target = item ? revisions.get(item.targetRevisionId) : undefined;
    return {
      id: p.id,
      code: p.site_code,
      label: p.site_label,
      format: p.format,
      state: item?.state ?? "UNKNOWN",
      reason: item?.reason ?? "no plan item",
      managedRedirect: p.managed_redirect === 1,
      observedSeq: observed?.seq ?? null,
      targetSeq: target?.seq ?? null,
      inkDiffs: inkDiffs(p, observed, target),
      installation: installationStatus(db, p.id).status,
      deadline: p.deadline,
    };
  });
}

/** get_quotes: every RFQ with its quotes in submission order, plus proof and approval state. */
export function getQuotes(
  db: Db,
  campaignId: string,
  siteByPlanItem: Map<string, string>
): { requests: HostRequest[]; quotes: HostQuote[] } {
  const requests = db
    .prepare("SELECT * FROM quote_requests WHERE campaign_id = ? ORDER BY created_at, id")
    .all(campaignId) as unknown as QuoteRequestRow[];
  const quotes = db
    .prepare("SELECT * FROM quotes WHERE campaign_id = ? ORDER BY created_at, id")
    .all(campaignId) as unknown as QuoteRow[];
  const approvals = db
    .prepare("SELECT * FROM approvals WHERE campaign_id = ? AND superseded_by IS NULL")
    .all(campaignId) as unknown as ApprovalRow[];
  const now = nowIso();

  const hostQuotes: HostQuote[] = quotes.map((q) => {
    const view = quoteView(q) as { quoteHash: string };
    const proof = db
      .prepare(
        `SELECT proof_digest FROM proofs WHERE quote_request_id = ? AND printer_id = ?
          ORDER BY created_at DESC, id DESC LIMIT 1`
      )
      .get(q.quote_request_id, q.printer_id) as { proof_digest: string } | undefined;
    const approval = approvals.find((a) => a.quote_id === q.id);
    return {
      id: q.id,
      requestId: q.quote_request_id,
      printerId: q.printer_id,
      qty: q.qty,
      priceAtoms: q.price_atoms,
      token: q.token,
      network: q.network,
      expiresAt: q.expires_at,
      expired: q.expires_at <= now,
      hashPrefix: view.quoteHash.slice(0, 12),
      proofBound: !!proof,
      proofDigestPrefix: proof ? proof.proof_digest.slice(0, 12) : null,
      approved: !!approval,
      approvalNote: approval ? approvalEligible(db, approval).reason : null,
    };
  });

  const hostRequests: HostRequest[] = requests.map((r) => {
    const own = hostQuotes.filter((q) => q.requestId === r.id);
    const prices = own.map((q) => q.priceAtoms);
    return {
      id: r.id,
      siteId: siteByPlanItem.get(r.plan_item_id) ?? "",
      qty: r.qty,
      dimensions: r.dimensions,
      deadline: r.deadline,
      status: r.status,
      quoteIds: own.map((q) => q.id),
      lowAtoms: prices.length ? Math.min(...prices) : null,
      highAtoms: prices.length ? Math.max(...prices) : null,
      token: own[0]?.token ?? null,
    };
  });
  return { requests: hostRequests, quotes: hostQuotes };
}

/** get_report(private), reduced to aggregates: no payees, tx hashes or site labels. */
export function getReport(db: Db, campaignId: string, ledgerLabel: string): HostReport {
  const r = buildReport(db, campaignId, "private", ledgerLabel) as {
    state: string;
    counts: Record<string, number>;
    unresolved: string[];
    exceptions: { type: string }[];
    attribution: { evidenceClass: string };
    costs: { settledAtoms: number; sandboxSettledAtoms: number; liveSettledAtoms: number; committedAtoms: number };
    avoidedUnits: number;
  };
  const release = db
    .prepare("SELECT status, created_at FROM releases WHERE campaign_id = ?")
    .get(campaignId) as { status: string; created_at: string } | undefined;
  return {
    state: r.state,
    counts: r.counts,
    unresolved: r.unresolved,
    exceptionTypes: r.exceptions.map((e) => e.type),
    evidenceClass: r.attribution.evidenceClass,
    settledAtoms: r.costs.settledAtoms,
    sandboxSettledAtoms: r.costs.sandboxSettledAtoms,
    liveSettledAtoms: r.costs.liveSettledAtoms,
    committedAtoms: r.costs.committedAtoms,
    avoidedUnits: r.avoidedUnits,
    released: release ? { status: release.status, releasedAt: release.created_at } : null,
  };
}

function byId<T extends { id: string }>(rows: T[]): Record<string, T> {
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

/** Runs the query tools this caller may use. Cross-tenant campaigns are a 404. */
export function collectAskFacts(db: Db, actor: Actor, campaignId: string, ledgerLabel: string): AskFacts {
  const campaign = getCampaign(db, actor, campaignId);
  const sites = getSites(db, campaignId);
  const planItems = db
    .prepare("SELECT id, placement_id FROM plan_items WHERE campaign_id = ?")
    .all(campaignId) as unknown as { id: string; placement_id: string }[];
  const siteByPlanItem = new Map(planItems.map((i) => [i.id, i.placement_id]));
  const { requests, quotes } = canSeeQuotes(actor)
    ? getQuotes(db, campaignId, siteByPlanItem)
    : { requests: [], quotes: [] };
  const report = canSeeReport(actor) ? getReport(db, campaignId, ledgerLabel) : null;

  const host: HostData = {
    campaign: {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      capAtoms: campaign.budget_cap_atoms,
      token: campaign.budget_token,
    },
    ledger: ledgerLabel,
    role: actor.role,
    siteOrder: sites.map((s) => s.id),
    sites: byId(sites),
    requests: byId(requests),
    quotes: byId(quotes),
    report,
  };

  const model: ModelFacts = {
    campaignId: campaign.id,
    role: actor.role,
    ledger: isSandbox(ledgerLabel) ? "SANDBOX" : "LIVE",
    sites: sites.map((s) => ({ id: s.id, code: s.code, state: s.state })),
    requests: requests.map((r) => ({ id: r.id, siteId: r.siteId, quoteCount: r.quoteIds.length })),
    quotes: quotes.map((q) => ({ id: q.id, requestId: q.requestId, proofBound: q.proofBound, expired: q.expired })),
    release: report
      ? {
          state: report.released?.status ?? campaign.status,
          unresolvedCount: report.unresolved.length,
          exceptionCount: report.exceptionTypes.length,
          released: report.released !== null,
        }
      : null,
  };
  return { host, model };
}
