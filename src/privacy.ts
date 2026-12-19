const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const PHONE = /(?:\+84|0)(?:[35789]\d{8}|\d{9})\b/g;

/**
 * Only places and interests may reach a model (CLAUDE.md, R5). Interests are free text typed by
 * users, so an email address, phone number, or a known name inside one is replaced before it is used.
 */
export function sanitizeInterest(text: string, redactTerms: string[]): string {
  let out = text.replace(EMAIL, "[redacted]").replace(PHONE, "[redacted]");
  for (const term of redactTerms) {
    if (term.length < 2) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), "[redacted]");
  }
  return out.trim().slice(0, 40);
}
