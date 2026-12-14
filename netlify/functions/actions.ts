// P-Phoenix — single Netlify Function dispatching every server action.
//
// The artifact posted `{action, args}` to `./actions` on the Muse platform;
// here the client posts the same shape to `/.netlify/functions/actions`
// and this function validates the args against the action's zod request
// schema, runs the handler (ported verbatim from server/src/actions.ts),
// and returns `{data}`. Failures return `{error}` with a 4xx/5xx status,
// matching what the client expects.
import { Actions } from "../../server/src/actions";
import { getDb } from "../shared/db";

type ActionName = keyof typeof Actions;

function json(statusCode: number, data: unknown) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(data),
  };
}

export const handler = async (event: {
  httpMethod: string;
  body: string | null;
}) => {
  try {
    if (event.httpMethod !== "POST") {
      return json(405, { error: "method-not-allowed" });
    }
    let parsed: unknown = {};
    if (event.body) {
      try {
        parsed = JSON.parse(event.body);
      } catch {
        return json(400, { error: "invalid-json" });
      }
    }
    const action = (parsed as { action?: unknown })?.action;
    const args = (parsed as { args?: unknown })?.args ?? {};
    if (typeof action !== "string" || !(action in Actions)) {
      return json(404, { error: "unknown-action" });
    }
    const definition = Actions[action as ActionName];
    let validated: unknown;
    try {
      validated = definition.request.parse(args);
    } catch {
      return json(400, { error: "invalid-args" });
    }
    const ctx = { db: getDb(), invalidateQueries: () => {} };
    const data = await (
      definition.handler as (
        ctx: typeof ctx,
        args: unknown,
      ) => Promise<unknown>
    )(ctx, validated);
    return json(200, { data });
  } catch (err) {
    // A rejected session token is a client-auth problem, not a server
    // crash: 401 so the client can silently re-login for a fresh token.
    // (The error carries no token value — never log one.)
    if (err instanceof Error && err.message === "bad_session_token") {
      return json(401, { error: "bad_session_token" });
    }
    console.error(err);
    return json(500, { error: "internal-error" });
  }
};
