import { createLibrary, defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { createContext, useContext, type ReactNode } from "react";
import type { HostData, HostSite } from "../../src/ask/facts.js";
import {
  ASK_ACTIONS,
  DESCRIPTIONS,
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
  type ActionName,
} from "../../src/ask/spec.js";

/*
 * React renderers for the Ask spec. A generated program only carries
 * references; every figure, state and reason below comes from HostData,
 * which existing PressRecall code computed on the server.
 */

export const HostDataContext = createContext<HostData | null>(null);

function useHost(): HostData {
  const host = useContext(HostDataContext);
  if (!host) throw new Error("Ask components need host data");
  return host;
}

/** Same format as the workspace's atoms() helper. */
const atoms = (n: number, token = ""): string => `${Number(n).toLocaleString()} ${token}`.trim();

const CHIP: Record<string, string> = {
  VERIFIED: "ok",
  CURRENT: "ok",
  REPRINT: "warn",
  REDIRECT_CHECK: "warn",
  OBSERVED: "warn",
  OPEN: "warn",
  UNKNOWN: "info",
  MISMATCH: "bad",
  EXCEPTION: "bad",
};

const STATE_WORDS: Record<string, string> = {
  VERIFIED: "Verified",
  OBSERVED: "Not yet evaluated",
  UNKNOWN: "Unknown, needs a field check",
  REPRINT: "Reprint needed",
  REDIRECT_CHECK: "Redirect check",
  EXCEPTION: "Exception",
};

function Chip({ value, children }: { value: string; children?: ReactNode }) {
  return <span className={`chip ${CHIP[value] ?? "info"}`}>{children ?? value}</span>;
}

function Missing({ what }: { what: string }) {
  return <p className="ask-missing">This {what} is not in your view.</p>;
}

/** A navigation button. It only fires when the validated program gave the component its action. */
function OpenButton({ text, name, step }: { text: string; name: ActionName; step: unknown }) {
  const trigger = useTriggerAction();
  if (!step) return null;
  return (
    <button type="button" className="ghost small ask-open" onClick={() => trigger(name, undefined, step as never)}>
      {text} →
    </button>
  );
}

const Note = defineComponent({
  name: "Note",
  description: DESCRIPTIONS.Note,
  props: noteProps,
  component: function NoteView({ props }) {
    return (
      <p className={`ask-note ${props.tone ?? "info"}`} role="note">
        {props.text}
      </p>
    );
  },
});

function tileLabel(site: HostSite): string {
  return `Site ${site.code}: ${STATE_WORDS[site.state] ?? site.state}`;
}

const WallMap = defineComponent({
  name: "WallMap",
  description: DESCRIPTIONS.WallMap,
  props: wallMapProps,
  component: function WallMapView({ props }) {
    const host = useHost();
    const sites = host.siteOrder.map((id) => host.sites[id]).filter((s): s is HostSite => !!s);
    const matching = props.filter === "ALL" ? sites : sites.filter((s) => s.state === props.filter);
    const caption =
      props.filter === "ALL"
        ? `${sites.length} sites`
        : `${matching.length} of ${sites.length} sites: ${STATE_WORDS[props.filter] ?? props.filter}`;
    return (
      <div className="ask-block" data-component="WallMap">
        <h3>
          Wall map <span className="muted small">{caption}</span>
        </h3>
        <ul className="wall-map" aria-label="Sites by code">
          {sites.map((s) => {
            const lit = props.filter === "ALL" || s.state === props.filter;
            return (
              <li
                key={s.id}
                className={`tile ${CHIP[s.state] ?? "info"} ${lit ? "lit" : "dim"}`}
                aria-label={tileLabel(s)}
                data-site-code={s.code}
                data-state={s.state}
              >
                <span className="code">{s.code}</span>
                <span className="state">{STATE_WORDS[s.state] ?? s.state}</span>
              </li>
            );
          })}
        </ul>
        {sites.length === 0 ? <p className="muted">No sites registered yet.</p> : null}
      </div>
    );
  },
});

const StaleSiteCard = defineComponent({
  name: "StaleSiteCard",
  description: DESCRIPTIONS.StaleSiteCard,
  props: staleSiteCardProps,
  component: function StaleSiteCardView({ props }) {
    const host = useHost();
    const site = host.sites[props.siteId];
    if (!site) return <Missing what="site" />;
    return (
      <div className="ask-block" data-component="StaleSiteCard" data-site-code={site.code}>
        <h3>
          Site {site.code} · {site.label} <Chip value={site.state}>{STATE_WORDS[site.state] ?? site.state}</Chip>
        </h3>
        <p className="ask-reason">{site.reason}</p>
        <dl className="ask-facts">
          <dt>Installed revision</dt>
          <dd>{site.observedSeq === null ? "unknown" : `v${site.observedSeq}`}</dd>
          <dt>Target revision</dt>
          <dd>{site.targetSeq === null ? "none" : `v${site.targetSeq}`}</dd>
          <dt>Ink fields that differ</dt>
          <dd>{site.inkDiffs.length ? site.inkDiffs.join(", ") : "none"}</dd>
          <dt>Format</dt>
          <dd>
            {site.format}
            {site.managedRedirect ? " · managed redirect" : ""}
          </dd>
          <dt>Installation</dt>
          <dd>
            <Chip value={site.installation} />
          </dd>
        </dl>
        <OpenButton text={`Open site ${site.code} in the workspace`} name="OpenSite" step={props.onOpen} />
      </div>
    );
  },
});

const ReprintQuote = defineComponent({
  name: "ReprintQuote",
  description: DESCRIPTIONS.ReprintQuote,
  props: reprintQuoteProps,
  component: function ReprintQuoteView({ props }) {
    const host = useHost();
    const site = host.sites[props.siteId];
    const request = Object.values(host.requests).find((r) => r.siteId === props.siteId);
    if (!site || !request) return <Missing what="reprint request" />;
    const token = request.token ?? host.campaign.token;
    const range =
      request.lowAtoms === null
        ? null
        : request.lowAtoms === request.highAtoms
          ? atoms(request.lowAtoms, token)
          : `${atoms(request.lowAtoms, token)} to ${atoms(request.highAtoms ?? request.lowAtoms, token)}`;
    const shops = `${request.quoteIds.length} shop quote${request.quoteIds.length === 1 ? "" : "s"}`;
    return (
      <div className="ask-block" data-component="ReprintQuote">
        <h3>Reprint cost for site {site.code}</h3>
        {range === null ? (
          <p>No shop has quoted yet.</p>
        ) : (
          <p className="ask-figure">
            {range}
            <span className="muted small">
              {" "}
              · {shops} · qty {request.qty} · {request.dimensions}
            </span>
          </p>
        )}
        <p className="muted small">Lowest and highest quote, as submitted. PressRecall never picks a quote.</p>
        <OpenButton text="Open the quotes card" name="OpenStage" step={props.onOpen} />
      </div>
    );
  },
});

const QuoteCompare = defineComponent({
  name: "QuoteCompare",
  description: DESCRIPTIONS.QuoteCompare,
  props: quoteCompareProps,
  component: function QuoteCompareView({ props }) {
    const host = useHost();
    const request = host.requests[props.requestId];
    if (!request) return <Missing what="quote request" />;
    const site = host.sites[request.siteId];
    const quotes = request.quoteIds.map((id) => host.quotes[id]).filter((q) => !!q);
    return (
      <div className="ask-block" data-component="QuoteCompare">
        <h3>
          Shop quotes{site ? ` · site ${site.code}` : ""} <span className="muted small">in the order they arrived</span>
        </h3>
        {quotes.length === 0 ? (
          <p>No shop has quoted yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">Shop</th>
                <th scope="col" className="num">Price</th>
                <th scope="col" className="num">Qty</th>
                <th scope="col">Expires</th>
                <th scope="col">Proof</th>
                <th scope="col">Quote hash</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id} data-quote-id={q.id}>
                  <td>{q.printerId}</td>
                  <td className="num">{atoms(q.priceAtoms, q.token)}</td>
                  <td className="num">{q.qty}</td>
                  <td>{q.expired ? <Chip value="MISMATCH">expired</Chip> : q.expiresAt.slice(0, 10)}</td>
                  <td>{q.proofBound ? <Chip value="VERIFIED">bound</Chip> : <Chip value="UNKNOWN">none</Chip>}</td>
                  <td className="mono">{q.hashPrefix}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <OpenButton text="Open the quotes card" name="OpenStage" step={props.onOpen} />
      </div>
    );
  },
});

const ProofBadge = defineComponent({
  name: "ProofBadge",
  description: DESCRIPTIONS.ProofBadge,
  props: proofBadgeProps,
  component: function ProofBadgeView({ props }) {
    const host = useHost();
    const q = host.quotes[props.quoteId];
    if (!q) return <Missing what="quote" />;
    return (
      <div className="ask-block ask-badge" data-component="ProofBadge">
        <strong>{q.printerId}</strong>{" "}
        {q.proofBound ? (
          <Chip value="VERIFIED">proof bound · {q.proofDigestPrefix}…</Chip>
        ) : (
          <Chip value="UNKNOWN">no proof yet</Chip>
        )}{" "}
        {q.approved ? (
          <Chip value="VERIFIED">approved · {q.approvalNote}</Chip>
        ) : (
          <span className="muted small">not approved</span>
        )}
      </div>
    );
  },
});

const RecallSummary = defineComponent({
  name: "RecallSummary",
  description: DESCRIPTIONS.RecallSummary,
  props: recallSummaryProps,
  component: function RecallSummaryView({ props }) {
    const host = useHost();
    const sites = Object.values(host.sites);
    const counts = SITE_STATES.map((state) => [state, sites.filter((s) => s.state === state).length] as const).filter(
      ([, n]) => n > 0
    );
    return (
      <div className="ask-block" data-component="RecallSummary">
        <h3>Recall summary · {host.campaign.name}</h3>
        <ul className="ask-counts">
          <li>
            <span className="n">{sites.length}</span> sites
          </li>
          {counts.map(([state, n]) => (
            <li key={state}>
              <span className="n">{n}</span> <Chip value={state}>{STATE_WORDS[state] ?? state}</Chip>
            </li>
          ))}
        </ul>
        <OpenButton text="Open the sites card" name="OpenStage" step={props.onOpen} />
      </div>
    );
  },
});

const AcceptanceReport = defineComponent({
  name: "AcceptanceReport",
  description: DESCRIPTIONS.AcceptanceReport,
  props: acceptanceReportProps,
  component: function AcceptanceReportView({ props }) {
    const host = useHost();
    const r = host.report;
    if (!r) return <Missing what="report" />;
    const c = r.counts;
    const status = r.released
      ? `released · ${r.released.status}`
      : r.unresolved.length || r.exceptionTypes.length
        ? "not ready to release"
        : "ready to release";
    const chip = r.released || (!r.unresolved.length && !r.exceptionTypes.length) ? "VERIFIED" : "REPRINT";
    return (
      <div className="ask-block" data-component="AcceptanceReport">
        <h3>
          Acceptance report <Chip value={chip}>{status}</Chip>
        </h3>
        <dl className="ask-facts">
          <dt>Sites verified</dt>
          <dd>
            {c.sitesVerified} of {c.sitesTotal}
          </dd>
          <dt>Open sites</dt>
          <dd>{r.unresolved.length ? r.unresolved.join(", ") : "none"}</dd>
          <dt>Exceptions</dt>
          <dd>{r.exceptionTypes.length ? r.exceptionTypes.join(", ") : "none"}</dd>
          <dt>Deliveries on target</dt>
          <dd>
            {c.deliveriesOnTarget} of {c.deliveriesTotal}
          </dd>
          <dt>Settled</dt>
          <dd>
            {atoms(r.settledAtoms, host.campaign.token)}{" "}
            <span className="chip info">{r.evidenceClass === "LIVE" ? "LIVE" : "SANDBOX, simulated"}</span>
          </dd>
          <dt>Reprints avoided by redirect</dt>
          <dd>{r.avoidedUnits}</dd>
        </dl>
        <OpenButton text="Open the release card" name="OpenStage" step={props.onOpen} />
      </div>
    );
  },
});

const Screen = defineComponent({
  name: "Screen",
  description: DESCRIPTIONS.Screen,
  props: screenProps,
  component: function ScreenView({ props, renderNode }) {
    return (
      <section className="ask-screen" aria-label={props.title}>
        <h2>{props.title}</h2>
        <div className="ask-blocks">{renderNode(props.blocks)}</div>
      </section>
    );
  },
});

export const askLibrary = createLibrary({
  root: "Screen",
  components: [Screen, Note, WallMap, StaleSiteCard, ReprintQuote, QuoteCompare, ProofBadge, RecallSummary, AcceptanceReport],
  actions: ASK_ACTIONS,
});
