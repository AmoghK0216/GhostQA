export interface OllamaReadinessOptions {
  readonly baseUrl: string;
  readonly model: string;
  readonly expectedDigest: string;
}
export type OllamaReadiness =
  | { readonly ready: true; readonly model: string; readonly digest: string }
  | { readonly ready: false; readonly reason: "invalid-configuration" | "unavailable" | "model-missing" | "digest-mismatch" | "structured-output-unsupported" | "cancelled" };

type Blocker = Extract<OllamaReadiness, { ready: false }>["reason"];
const MAX_RESPONSE_BYTES = 1_000_000;
const digestPattern = /^(?:sha256:)?[a-f0-9]{64}$/;

function digestValue(value: string): string { return value.replace(/^sha256:/, ""); }

export async function readJson(url: URL, init: RequestInit, timeout: number): Promise<unknown> {
  const response = await fetch(url, { ...init, redirect: "error", signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout) });
  if (!response.ok || !response.body) throw new Error("Ollama request failed.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_RESPONSE_BYTES) throw new Error("Ollama response too large.");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function modelStatus(data: unknown, model: string, expected: string): Blocker | null {
  if (!data || typeof data !== "object" || !Array.isArray((data as { models?: unknown }).models)) return "unavailable";
  const models = (data as { models: unknown[] }).models;
  const matches = models.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && (item as { name?: unknown }).name === model);
  if (matches.length === 0) return "model-missing";
  if (matches.length !== 1) return "unavailable";
  const item = matches[0];
  if (item.remote_host || item.remote_model) return "model-missing";
  if (typeof item.digest !== "string" || !digestPattern.test(item.digest) || digestValue(item.digest) !== expected) return "digest-mismatch";
  return null;
}

/** Check a configured candidate, not model qualification. No hosted fallback is attempted. */
export async function probeOllamaReadiness(options: OllamaReadinessOptions, signal?: AbortSignal): Promise<OllamaReadiness> {
  if (signal?.aborted) return { ready: false, reason: "cancelled" };
  let base: URL;
  try { base = new URL(options.baseUrl); } catch { return { ready: false, reason: "invalid-configuration" }; }
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || base.username || base.password ||
      base.pathname !== "/" || base.search || base.hash || typeof options.model !== "string" ||
      !/^[a-z0-9][a-z0-9._:/-]{0,127}$/.test(options.model) || /(?:-cloud|:cloud)$/.test(options.model) ||
      typeof options.expectedDigest !== "string" || !digestPattern.test(options.expectedDigest)) {
    return { ready: false, reason: "invalid-configuration" };
  }
  const expected = digestValue(options.expectedDigest);
  const tagsUrl = new URL("/api/tags", base);
  const tags = async (): Promise<Blocker | null> => modelStatus(await readJson(tagsUrl, { signal }, 5000), options.model, expected);
  try {
    const initial = await tags();
    if (initial) return { ready: false, reason: initial };
  } catch { return { ready: false, reason: signal?.aborted ? "cancelled" : "unavailable" }; }
  try {
    const response = await readJson(new URL("/api/chat", base), {
      signal, method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: options.model, stream: false, think: false,
        messages: [{ role: "user", content: "Return the JSON object with ready set to true." }],
        format: { type: "object", properties: { ready: { type: "boolean", const: true } }, required: ["ready"], additionalProperties: false },
        options: { num_ctx: 4096, num_predict: 32 } }),
    }, 60_000);
    if (!response || typeof response !== "object") throw new Error("Invalid probe response.");
    const reply = response as { model?: unknown; done?: unknown; message?: { content?: unknown } };
    if (reply.model !== options.model || reply.done !== true || typeof reply.message?.content !== "string") throw new Error("Invalid probe response.");
    const content = JSON.parse(reply.message.content) as unknown;
    if (!content || typeof content !== "object" || Array.isArray(content) || Object.keys(content).length !== 1 || (content as { ready?: unknown }).ready !== true) throw new Error("Invalid structured output.");
  } catch { return { ready: false, reason: signal?.aborted ? "cancelled" : "structured-output-unsupported" }; }
  try {
    const final = await tags();
    if (final) return { ready: false, reason: final };
  } catch { return { ready: false, reason: signal?.aborted ? "cancelled" : "unavailable" }; }
  if (signal?.aborted) return { ready: false, reason: "cancelled" };
  return { ready: true, model: options.model, digest: expected };
}
