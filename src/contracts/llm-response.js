/**
 * LLM responses that are supposed to be "JSON only" and often are not.
 *
 * Observed failure modes, all from production: markdown ```json fences around
 * the body, a stray sentence before or after the object, and a response cut
 * off at max_tokens mid-object. The first two are recoverable; the third is
 * not, and the difference matters because they look identical at the call site.
 *
 * Ported from supabase/functions/analyze-document/index.ts so the recovery
 * order can be tested. If you change the order here, change it there too —
 * or better, make that function import this once the Deno side is unified.
 */

/**
 * Pulls a JSON value out of a possibly-dirty LLM response.
 *
 * Tries, in order: a plain parse, the body of a fenced block, then the
 * outermost {...} or [...] substring. Returns null only if none parse.
 *
 * @param {string | null | undefined} text
 * @returns {unknown}
 */
export function extractJson(text) {
  if (typeof text !== "string" || text.trim() === "") return null;

  /** @type {string[]} */
  const candidates = [text.trim()];

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1]) candidates.push(fenced[1].trim());

  // Both an object and an array substring may exist — a top-level array of
  // contas contains objects, and an object contains arrays. Whichever opens
  // first in the text is the outer one, so try that first; taking {...} by
  // default would return the first nested object of an array response.
  /** @type {Array<{ start: number, text: string }>} */
  const spans = [];

  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    spans.push({ start: firstBrace, text: text.slice(firstBrace, lastBrace + 1) });
  }

  const firstBracket = text.indexOf("[");
  const lastBracket = text.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    spans.push({ start: firstBracket, text: text.slice(firstBracket, lastBracket + 1) });
  }

  for (const span of spans.sort((a, b) => a.start - b.start)) {
    candidates.push(span.text);
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next recovery strategy
    }
  }

  return null;
}

/**
 * Distinguishes "the model wrapped its JSON in prose" from "the response was
 * truncated", so the log says which one happened instead of reporting every
 * parse failure as the same thing.
 *
 * @param {string | null | undefined} text
 * @param {string | null | undefined} stopReason the provider's stop_reason
 * @returns {"ok" | "truncated" | "unparseable"}
 */
export function diagnoseJsonResponse(text, stopReason) {
  if (extractJson(text) !== null) return "ok";
  if (stopReason === "max_tokens") return "truncated";
  return "unparseable";
}
