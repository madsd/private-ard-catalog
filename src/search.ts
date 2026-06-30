import { matchesFilter } from "./filters.js";
import type {
  CatalogEntry,
  QueryModel,
  SearchResultItem,
} from "./types.js";

const STOPWORDS = new Set([
  "the", "a", "an", "to", "for", "of", "in", "on", "and", "or", "my", "me",
  "is", "are", "with", "this", "that", "find", "get", "show", "help", "please",
  "can", "you", "i", "we", "our", "from", "how", "do",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

/** Concatenated lowercase searchable text for substring (phrase) matching,
 *  plus per-field word sets for precise token matching. */
function haystacks(entry: CatalogEntry) {
  const displayName = entry.displayName?.toLowerCase() ?? "";
  const description = entry.description?.toLowerCase() ?? "";
  const repQueries = (entry.representativeQueries ?? []).map((q) => q.toLowerCase());
  const tags = (entry.tags ?? []).map((t) => t.toLowerCase());
  const capabilities = (entry.capabilities ?? []).map((c) => c.toLowerCase());
  const words = (parts: string[]) => new Set(parts.flatMap((p) => tokenize(p)));
  return {
    displayName,
    description,
    repQueries,
    tags,
    capabilities,
    repWords: words(repQueries),
    nameWords: words([displayName]),
    descWords: words([description]),
    tagWords: new Set(tags),
    capWords: words(capabilities),
  };
}

/**
 * Computes a relevance score (0-100) for a single entry against the query text.
 * Combines full-phrase substring matches (strong signal) with per-token overlap
 * (matched on word boundaries to avoid spurious substring hits) across
 * representativeQueries, displayName, description, tags and capabilities.
 * representativeQueries are weighted highest, per ARD §4.2 guidance.
 */
export function scoreEntry(entry: CatalogEntry, queryText: string): number {
  const phrase = queryText.trim().toLowerCase();
  if (!phrase) return 0;
  const h = haystacks(entry);
  let raw = 0;

  // Full-phrase substring matches.
  if (h.repQueries.some((q) => q.includes(phrase) || phrase.includes(q))) raw += 45;
  if (h.displayName.includes(phrase)) raw += 40;
  if (h.description.includes(phrase)) raw += 25;
  if (h.tags.some((t) => phrase.includes(t))) raw += 20;
  if (h.capabilities.some((c) => phrase.includes(c))) raw += 20;

  // Per-token overlap (word-boundary matching).
  const tokens = new Set(tokenize(queryText));
  for (const token of tokens) {
    if (h.repWords.has(token)) raw += 10;
    if (h.nameWords.has(token)) raw += 8;
    if (h.descWords.has(token)) raw += 5;
    if (h.tagWords.has(token)) raw += 6;
    if (h.capWords.has(token)) raw += 6;
  }

  return Math.min(100, raw);
}

export interface RankedSearch {
  /** Full matched set (filter + relevance cutoff), ranked, before pagination. */
  matched: SearchResultItem[];
}

/**
 * Applies the structured filter, scores remaining entries against query.text,
 * drops entries below the relevance cutoff, and returns them ranked descending.
 * `source` is stamped with this registry's API URL.
 */
export function runSearch(
  entries: CatalogEntry[],
  query: QueryModel & { text: string },
  source: string,
): RankedSearch {
  const filtered = entries.filter((e) => matchesFilter(e, query.filter));

  const scored: SearchResultItem[] = [];
  for (const entry of filtered) {
    const score = scoreEntry(entry, query.text);
    if (score <= 0) continue; // relevance cutoff
    scored.push({ ...entry, score, source });
  }

  scored.sort((a, b) =>
    b.score !== a.score
      ? b.score - a.score
      : a.displayName.localeCompare(b.displayName),
  );

  return { matched: scored };
}
