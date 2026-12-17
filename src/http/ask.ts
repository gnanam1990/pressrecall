import { badRequest } from "../domain/errors.js";
import { digestOf } from "../domain/canon.js";
import { collectAskFacts } from "../ask/facts.js";
import type { LiveModel } from "../ask/live.js";
import {
  MAX_QUESTION_CHARS,
  detectIntent,
  replayProgram,
  systemPrompt,
  userMessage,
  validateProgram,
  type FallbackReason,
} from "../ask/program.js";
import type { Route } from "./server.js";

export interface AskRouteDeps {
  ledgerLabel: string;
  /** Present only when live mode is configured. Without it every answer is replay. */
  model?: LiveModel | undefined;
}

function parseQuestion(body: unknown): string {
  const raw = (body as { question?: unknown } | undefined)?.question;
  if (typeof raw !== "string") throw badRequest("question must be a string");
  if (raw.length > MAX_QUESTION_CHARS) throw badRequest(`question is longer than ${MAX_QUESTION_CHARS} characters`);
  const question = raw.trim();
  if (question === "") throw badRequest("question is empty");
  return question;
}

function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Splits a program into line deltas that join back to the exact program. */
function deltas(program: string): string[] {
  const lines = program.split("\n");
  return lines.map((line, i) => (i < lines.length - 1 ? `${line}\n` : line));
}

/**
 * POST /api/campaigns/:id/ask — the OpenUI Ask route.
 *
 * Roles and scope match the campaign read routes. The role comes from the
 * token, never from the question. Live output is validated in full before
 * any of it streams; anything invalid or failed becomes the code-built
 * program, marked replay with the reason.
 */
export function askRoute(deps: AskRouteDeps): Route {
  return {
    method: "POST",
    pattern: "/api/campaigns/:id/ask",
    roles: ["buyer", "coordinator", "agent", "operator"],
    scope: "campaigns:read",
    handler: async ({ db, actor, params, body }) => {
      const question = parseQuestion(body);
      const facts = collectAskFacts(db, actor!, params.id!, deps.ledgerLabel);
      const replay = replayProgram(detectIntent(question, facts.model), facts.model);

      let program = replay;
      let mode: "live" | "replay" = "replay";
      let fallback: FallbackReason | undefined;
      if (deps.model) {
        try {
          const live = await deps.model(systemPrompt(), userMessage(question, facts.model));
          if (validateProgram(live, facts.model).ok) {
            program = live;
            mode = "live";
          } else {
            fallback = "invalid_output";
          }
        } catch {
          fallback = "provider_unavailable";
        }
      }

      const digest = digestOf(facts.model).slice(0, 32);
      return {
        stream: {
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            "x-mode": mode,
            "x-facts-digest": digest,
          },
          chunks: [
            frame("facts", { host: facts.host, mode, digest }),
            ...deltas(program).map((text) => frame("delta", { text })),
            frame("done", { program, mode, digest, ...(fallback ? { fallback } : {}) }),
          ],
        },
      };
    },
  };
}
