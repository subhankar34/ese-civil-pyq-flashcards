// Outbound provider calls for `agentChat` (api/actions.ts).
//
// Env vars (all optional — see API_NOTES.md):
//   LLM_API_KEY, LLM_BASE_URL (default https://api.openai.com/v1),
//   LLM_MODEL (default gpt-4o-mini)
//   SEARCH_API_KEY, SEARCH_BASE_URL (default https://api.tavily.com)
// Never called without a key. Never invent a key.

export interface LlmQuestion {
  stem: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  cite: string;
}

export interface LlmResult {
  reply: string;
  question: LlmQuestion | null;
}

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function llmConfigured(): boolean {
  return !!env("LLM_API_KEY");
}

export function searchConfigured(): boolean {
  return !!env("SEARCH_API_KEY");
}

async function fetchJson(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`provider returned HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/** OpenAI-compatible chat completion with a JSON-object response.
 *  Throws on any provider failure — the caller falls back to
 *  notes-only rather than failing the doubt. */
export async function callLlm(
  system: string,
  prompt: string,
): Promise<LlmResult> {
  const apiKey = env("LLM_API_KEY");
  if (!apiKey) throw new Error("no LLM key configured");
  const base = (env("LLM_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env("LLM_MODEL") ?? "gpt-4o-mini";
  const body = await fetchJson(
    `${base}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        response_format: { type: "json_object" },
      }),
    },
    90_000,
  ) as { choices?: { message?: { content?: string } }[] };
  const content = body.choices?.[0]?.message?.content ?? "";
  const parsed = JSON.parse(content) as { reply?: unknown; question?: unknown };
  if (typeof parsed.reply !== "string") throw new Error("LLM returned no reply");
  const q = parsed.question as LlmQuestion | null | undefined;
  return {
    reply: parsed.reply,
    question:
      q && typeof q === "object" && typeof q.stem === "string" && Array.isArray(q.options)
        ? q
        : null,
  };
}

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

/** One tool call the model asked for: the change tool's name plus
 *  its parsed arguments. Only the `make_site_change` tool is ever
 *  offered (see CHANGE_TOOL_ACTIONS in ./changes.ts) — destructive
 *  actions are not in its vocabulary at all. */
export interface LlmToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmToolResult {
  reply: string;
  toolCalls: LlmToolCall[];
}

const CHANGE_TOOL = {
  type: "function",
  function: {
    name: "make_site_change",
    description:
      "Apply a change the user asked for in the flashcards app — theme, design, palette, colour scheme, fluid colours, planner view, daily subjects, web answers, breaks, marking a card, or re-tagging a card. Use it whenever the user's message asks for such a change instead of answering in words. Never use it for anything destructive: there is no tool for deleting files, clearing the conversation or resetting progress — for those, ask the user to confirm in words.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "setTheme", "setDesign", "setPalette", "setCscheme", "setFluidColor",
            "setPlanRange", "setProgMetric", "setDailySubjects", "setWebAccess",
            "startBreak", "endBreak", "setMark", "setCardTag", "markTheoryRead",
          ],
          description: "Which change to apply.",
        },
        args: {
          type: "object",
          additionalProperties: true,
          description:
            "Arguments for the action, using the app's own names. setTheme: {theme: light|dark|system}. setDesign: {design: classic|dashboard}. setPalette: {palette: spectrum|teal|indigo|forest|sand|rose|slate|aurora|sunset|lagoon|orchid}. setCscheme: {cscheme: spectrum|cream|mint|sky|rose|sand|slate}. setFluidColor: {accent: '#RRGGBB' or '', accent2?: '#RRGGBB'}. setPlanRange: {planRange: daywise|weekwise|fortnight|monthwise}. setProgMetric: {progMetric: cards|questions|qattempted|theory|accuracy|attempts}. setDailySubjects: {day: 'YYYY-MM-DD', subjects: ['CPM','Fluid',...]}. setWebAccess: {on: true|false}. startBreak: {minutes: 1-240}. endBreak: {}. setMark: {cardId, mark: got|shaky, day: 'YYYY-MM-DD', isTheory: true|false}. setCardTag: {cardId, subj: 'BMC'|'SOM'|'Structural'|'Steel'|'RCC'|'CPM'|'Fluid'|'OCF'|'Hydrology'|'Irrigation'|'Environment'|'Soil'|'Survey'|'Highway'|'Railway'|'Construction'|'Unclassified'}. markTheoryRead: {cardId, day: 'YYYY-MM-DD'}. For card actions use the current card's id from the prompt context when the user says 'this card'.",
        },
      },
      required: ["action", "args"],
    },
  },
};

/** OpenAI-compatible chat completion WITH the change tool available.
 *  No response_format is set (it conflicts with tool calling on
 *  several providers): the reply is free text, and any tool calls
 *  come back parsed. Throws on provider failure — the caller falls
 *  back to notes-only rather than failing the doubt. */
export async function callLlmWithTools(
  system: string,
  prompt: string,
): Promise<LlmToolResult> {
  const apiKey = env("LLM_API_KEY");
  if (!apiKey) throw new Error("no LLM key configured");
  const base = (env("LLM_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env("LLM_MODEL") ?? "gpt-4o-mini";
  const body = await fetchJson(
    `${base}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        tools: [CHANGE_TOOL],
        tool_choice: "auto",
      }),
    },
    90_000,
  ) as {
    choices?: {
      message?: {
        content?: string | null;
        tool_calls?: { type?: string; function?: { name?: string; arguments?: string } }[];
      };
    }[];
  };
  const msg = body.choices?.[0]?.message ?? {};
  const toolCalls: LlmToolCall[] = [];
  for (const tc of msg.tool_calls ?? []) {
    if (tc.type !== "function" || !tc.function?.name) continue;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(tc.function.arguments ?? "{}") as Record<string, unknown>;
    } catch {
      continue;
    }
    toolCalls.push({ name: tc.function.name, arguments: parsed });
  }
  return {
    reply: typeof msg.content === "string" ? msg.content : "",
    toolCalls,
  };
}

/** Tavily-compatible web search. Returns up to 5 results. Throws on
 *  any failure — the caller falls back to notes-only. */
export async function callWebSearch(query: string): Promise<WebResult[]> {
  const apiKey = env("SEARCH_API_KEY");
  if (!apiKey) throw new Error("no search key configured");
  const base = (env("SEARCH_BASE_URL") ?? "https://api.tavily.com").replace(/\/$/, "");
  const body = await fetchJson(
    `${base}/search`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: 5,
        search_depth: "basic",
      }),
    },
    30_000,
  ) as { results?: { title?: string; url?: string; content?: string; snippet?: string }[] };
  const out: WebResult[] = [];
  for (const r of body.results ?? []) {
    if (!r.url) continue;
    out.push({
      title: (r.title || r.url).slice(0, 200),
      url: r.url,
      snippet: (r.content ?? r.snippet ?? "").slice(0, 700),
    });
    if (out.length >= 5) break;
  }
  return out;
}
