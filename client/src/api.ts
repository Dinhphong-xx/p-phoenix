// Typed RPC client — Netlify port of the artifact's action client.
//
// Same wire shape as the artifact version: POSTs `{action, args}` and
// returns the typed response. Only the transport changed: the artifact
// posted to `./actions` on the Muse platform; here it posts to the
// Netlify Function `/.netlify/functions/actions`, which returns
// `{data}` on success and `{error}` on failure.
//
// `import type { Actions }` is type-only by design: the client bundle never
// pulls in any server runtime. With `verbatimModuleSyntax: true`, dropping
// `type` is a compile error.

import type { z } from "zod";
import type { Actions } from "../../server/src/actions";

const ENDPOINT = "/.netlify/functions/actions";

type ActionMap = typeof Actions;
type ActionName = keyof ActionMap;

export type Api = {
  [K in ActionName]: (
    args: z.infer<ActionMap[K]["request"]>,
  ) => Promise<z.infer<ActionMap[K]["response"]>>;
};

export type ApiRequest<T, A extends keyof T> =
  T[A] extends (args: infer R) => Promise<unknown> ? R : never;
export type ApiResponse<T, A extends keyof T> =
  T[A] extends (args: never) => Promise<infer R> ? R : never;

async function callAction(action: string, args: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args: args ?? {} }),
    });
  } catch {
    throw new Error(`action ${action} error: network`);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    (body as { error?: unknown }).error
  ) {
    throw new Error(
      `action ${action} error: ${String((body as { error: unknown }).error)}`,
    );
  }
  if (!res.ok) {
    throw new Error(`action ${action} error: http-${res.status}`);
  }
  return (body as { data?: unknown } | null)?.data ?? null;
}

export const api = new Proxy(
  {},
  {
    get(_target, name) {
      if (typeof name !== "string") return undefined;
      if (name === "then" || name === "catch" || name === "finally") {
        return undefined;
      }
      return (args: unknown) => callAction(name, args);
    },
  },
) as Api;
