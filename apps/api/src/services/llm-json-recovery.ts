export type LlmJsonRecoveryStrategy = "direct" | "markdown_code_block" | "trimmed_bounds" | "balanced_truncated";

type JsonParseResult = { ok: true; value: unknown } | { ok: false };

export class LlmJsonRecoveryError extends Error {
  readonly rawPreview: string;

  constructor(raw: string, detail = "无法修复") {
    const rawPreview = raw.slice(0, 500);
    super(`LLM 返回 JSON 格式异常，请重试。detail: ${detail}; raw: ${rawPreview}`);
    this.name = "LlmJsonRecoveryError";
    this.rawPreview = rawPreview;
  }
}

export function isLlmJsonRecoveryError(error: unknown) {
  return error instanceof LlmJsonRecoveryError || (error instanceof Error && error.message.includes("LLM 返回 JSON 格式异常"));
}

export function recoverJsonFromLlmResponse(raw: string): unknown {
  return recoverJsonFromLlmResponseWithMeta(raw).value;
}

export function recoverJsonFromLlmResponseWithMeta(raw: string): { value: unknown; strategy: LlmJsonRecoveryStrategy } {
  const direct = tryParseJson(raw);
  if (direct.ok) {
    return { value: direct.value, strategy: "direct" };
  }

  const codeBlockMatch = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch) {
    const codeBlock = tryParseJson(codeBlockMatch[1] ?? "");
    if (codeBlock.ok) {
      return { value: codeBlock.value, strategy: "markdown_code_block" };
    }
  }

  const trimmed = raw.trim();
  const firstBrace = trimmed.search(/[\[{]/);
  const lastBrace = Math.max(trimmed.lastIndexOf("]"), trimmed.lastIndexOf("}"));
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    const bounded = tryParseJson(candidate);
    if (bounded.ok) {
      return { value: bounded.value, strategy: "trimmed_bounds" };
    }
  }

  if (firstBrace >= 0) {
    const candidate = trimmed.slice(firstBrace);
    const balanced = tryBalanceBrackets(candidate);
    if (balanced) {
      const repaired = tryParseJson(balanced);
      if (repaired.ok) {
        return { value: repaired.value, strategy: "balanced_truncated" };
      }
    }
  }

  throw new LlmJsonRecoveryError(raw);
}

function tryParseJson(value: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(value) as unknown };
  } catch {
    return { ok: false };
  }
}

function tryBalanceBrackets(input: string): string | null {
  const stack: Array<"{" | "["> = [];
  let inString = false;
  let escape = false;
  let lastValidEnd = -1;
  let lastValidStack: Array<"{" | "["> = [];

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        escape = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }
    if (ch === "\"") {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch);
      continue;
    }
    if (ch === "}" || ch === "]") {
      const expected = ch === "}" ? "{" : "[";
      if (stack.at(-1) !== expected) {
        return null;
      }
      stack.pop();
      lastValidEnd = i;
      lastValidStack = [...stack];
    }
  }

  if (lastValidEnd < 0) {
    return null;
  }

  const prefix = input.slice(0, lastValidEnd + 1).replace(/[,\s]*$/, "");
  const suffix = lastValidStack
    .slice()
    .reverse()
    .map((open) => (open === "{" ? "}" : "]"))
    .join("");
  const balanced = `${prefix}${suffix}`;
  return balanced === input ? null : balanced;
}
