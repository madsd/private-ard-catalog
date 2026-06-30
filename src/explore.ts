import { valuesAtPath } from "./filters.js";
import { matchesFilter } from "./filters.js";
import { scoreEntry } from "./search.js";
import type {
  CatalogEntry,
  ExploreRequest,
  ExploreResponse,
  ExploreFacetResult,
  QueryModel,
} from "./types.js";

/**
 * Determines the matched set for Explore: the structured filter plus, when a
 * text query is present, the same relevance cutoff used by Search (§7.3).
 */
function matchedSet(
  entries: CatalogEntry[],
  query: QueryModel | undefined,
): CatalogEntry[] {
  const filtered = entries.filter((e) => matchesFilter(e, query?.filter));
  const text = query?.text?.trim();
  if (!text) return filtered;
  return filtered.filter((e) => scoreEntry(e, text) > 0);
}

/**
 * Computes facet aggregations over the matched set. Each requested facet field
 * is resolved (supporting dot-paths and the synthetic `publisher` key), counted
 * into buckets, sorted by count desc, then truncated to `limit` with the
 * remainder reported as `otherCount`. Buckets below `minCount` are dropped.
 */
export function runExplore(
  entries: CatalogEntry[],
  req: ExploreRequest,
): ExploreResponse {
  const matched = matchedSet(entries, req.query);
  const facets: Record<string, ExploreFacetResult> = {};

  for (const facetReq of req.resultType.facets) {
    const limit = facetReq.limit ?? 20;
    const minCount = facetReq.minCount ?? 1;

    const counts = new Map<string, number>();
    for (const entry of matched) {
      for (const value of valuesAtPath(entry, facetReq.field)) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }

    const sorted = [...counts.entries()]
      .filter(([, count]) => count >= minCount)
      .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])));

    const kept = sorted.slice(0, limit);
    const otherCount = sorted
      .slice(limit)
      .reduce((sum, [, count]) => sum + count, 0);

    facets[facetReq.field] = {
      buckets: kept.map(([value, count]) => ({ value, count })),
      otherCount,
    };
  }

  return { resultType: "facets", facets };
}
