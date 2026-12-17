import "./privateRenderer";
import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import { StrictMode, useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { HostData } from "../../src/ask/facts.js";
import { STAGES } from "../../src/ask/spec.js";
import { HostDataContext, askLibrary } from "./library";

/*
 * The Ask page: a small React island next to the vanilla workspace. It reads
 * the same signed-in session the workspace stores, asks the server, and lets
 * OpenUI render the screen the server validated. Pay and Approve are never
 * generated: they stay in the fixed workspace cards, labelled sandbox.
 */

const SUGGESTIONS = [
  "Which posters show the old date?",
  "Why is site B a reprint?",
  "What will a reprint cost?",
  "Is the campaign done?",
] as const;

const FOCUS_KEY = "pr_focus";
const CAMPAIGN_ID = /^[A-Za-z0-9_-]{1,80}$/;

interface Session {
  token: string;
  actor: { id: string; role: string };
}

interface Done {
  program: string;
  mode: "live" | "replay";
  digest: string;
  fallback?: "provider_unavailable" | "invalid_output";
}

function readSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem("pr_session") ?? "null") as Session | null;
    return s?.token ? s : null;
  } catch {
    return null;
  }
}

function campaignFromUrl(): string | null {
  const id = new URLSearchParams(location.search).get("campaign");
  return id && CAMPAIGN_ID.test(id) ? id : null;
}

/** Reads `event:`/`data:` frames from the response body as they arrive. */
async function readEvents(
  res: Response,
  onEvent: (event: string, data: unknown) => void,
  signal: AbortSignal
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n\n");
    while (cut !== -1) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const lines = frame.split("\n");
      const event = lines.find((l) => l.startsWith("event: "))?.slice(7);
      const data = lines
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .join("\n");
      if (event && data) onEvent(event, JSON.parse(data));
      cut = buffer.indexOf("\n\n");
    }
  }
}

function modeText(done: Done | null): { cls: string; text: string } {
  if (!done) return { cls: "info", text: "Streaming…" };
  if (done.mode === "live") return { cls: "ok", text: "Generated live · every figure from PressRecall" };
  const why =
    done.fallback === "invalid_output"
      ? " (model output rejected)"
      : done.fallback === "provider_unavailable"
        ? " (model unavailable)"
        : " · no model";
  return { cls: "warn", text: `Replay layout${why} · every figure from PressRecall` };
}

type Focus = { kind: "site"; id: string } | { kind: "stage"; stage: string };

function AskPage({ session, campaignId }: { session: Session; campaignId: string }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [host, setHost] = useState<HostData | null>(null);
  const [program, setProgram] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function ask(text: string) {
    const q = text.trim();
    if (!q) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setAsked(q);
    setHost(null);
    setProgram("");
    setDone(null);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ question: q }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setError(
          res.status === 401
            ? "Your session ended. Sign in again from the workspace."
            : body.error?.message ?? `Request failed (${res.status})`
        );
        return;
      }
      let gotDone = false;
      await readEvents(
        res,
        (event, data) => {
          if (event === "facts") setHost((data as { host: HostData }).host);
          else if (event === "delta") setProgram((p) => p + (data as { text: string }).text);
          else if (event === "done") {
            gotDone = true;
            const d = data as Done;
            setProgram(d.program);
            setDone(d);
          }
        },
        controller.signal
      );
      if (!gotDone && !controller.signal.aborted) setError("The answer was cut off. Try again.");
    } catch {
      if (!controller.signal.aborted) setError("Could not reach PressRecall. Try again.");
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(question);
  }

  /** Actions work only on the final program, and they only navigate to the workspace. */
  function onAction(event: ActionEvent) {
    if (!done) return;
    const params = (event.params ?? {}) as Record<string, unknown>;
    let focus: Focus | null = null;
    if (event.type === "OpenSite" && typeof params.siteId === "string" && host?.sites[params.siteId]) {
      focus = { kind: "site", id: params.siteId };
    } else if (event.type === "OpenStage" && (STAGES as readonly unknown[]).includes(params.stage)) {
      focus = { kind: "stage", stage: String(params.stage) };
    }
    if (!focus) return;
    sessionStorage.setItem(FOCUS_KEY, JSON.stringify(focus));
    location.href = `/#/c/${encodeURIComponent(campaignId)}`;
  }

  const streaming = asked !== null && done === null && error === null;
  const label = modeText(done);
  const sandbox = !host || host.ledger.startsWith("SANDBOX");

  return (
    <>
      <div className="row between">
        <div>
          <h1>Ask about this campaign</h1>
          <p className="muted small">OpenUI picks and orders the screen. PressRecall computes every state, reason and price.</p>
        </div>
        <a className="ghost small" href={`/#/c/${encodeURIComponent(campaignId)}`}>
          ← Back to the workspace
        </a>
      </div>

      <div className="card">
        <form className="ask-form" onSubmit={onSubmit}>
          <label htmlFor="ask-question" className="sr-only">
            Your question
          </label>
          <input
            id="ask-question"
            maxLength={500}
            placeholder="Ask about a site, a reprint cost or whether the campaign is done"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button type="submit" disabled={!question.trim() || streaming}>
            Ask
          </button>
        </form>
        <div className="ask-suggestions" aria-label="Example questions">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="ghost small"
              disabled={streaming}
              onClick={() => {
                setQuestion(s);
                void ask(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="err" role="alert">
          {error}
        </div>
      ) : null}

      {asked && !error ? (
        <div className="card ask-answer" aria-live="polite" aria-busy={streaming}>
          <p className="ask-meta">
            <span className="muted small">You asked: “{asked}”</span>{" "}
            <span className={`chip ${label.cls}`} data-testid="ask-mode">
              {label.text}
            </span>
          </p>
          <div data-testid="ask-screen">
            <HostDataContext.Provider value={host}>
              {streaming && !program ? <p className="muted">Building your answer…</p> : null}
              {host && program ? (
                <Renderer response={program} library={askLibrary} isStreaming={streaming} onAction={onAction} />
              ) : null}
            </HostDataContext.Provider>
          </div>
          {done ? (
            <details className="small muted">
              <summary>View OpenUI Lang</summary>
              <pre data-testid="openui-source">{done.program}</pre>
            </details>
          ) : null}
        </div>
      ) : null}

      <div className="card fixed-card" data-testid="fixed-pay-card">
        <h2>Approve and pay</h2>
        <p>
          Generated screens never approve, pay, release or sign. Those steps stay in the fixed workspace cards (Quotes,
          Payment, Release), run by a person.
        </p>
        <p className={`banner ${sandbox ? "sandbox" : ""}`} role="note">
          {sandbox
            ? "SANDBOX ledger: payments are simulated, not real money."
            : `Ledger: ${host?.ledger ?? ""}. Live spend needs explicit owner authorization.`}
        </p>
      </div>
    </>
  );
}

function SignedOut() {
  return (
    <div className="card">
      <h1>Ask about this campaign</h1>
      <p>
        Sign in from the <a href="/#/signin">workspace</a> first, then open Ask from a campaign.
      </p>
    </div>
  );
}

const session = readSession();
const campaignId = campaignFromUrl();
const rootEl = document.getElementById("ask-root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>{session && campaignId ? <AskPage session={session} campaignId={campaignId} /> : <SignedOut />}</StrictMode>
  );
}
