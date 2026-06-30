import { publisherOf } from "./catalog.js";
import type { CatalogEntry, FilterValue } from "./types.js";

/**
 * Resolves a dot-separated field path (§7.1) to the set of string values found
 * at that path within a catalog entry. Arrays are flattened; nested objects are
 * traversed. The synthetic `publisher` key is derived from the URN identifier.
 */
export function valuesAtPath(entry: CatalogEntry, path: string): string[] {
  if (path === "publisher") {
    const p = publisherOf(entry.identifier);
    return p ? [p] : [];
  }

  const segments = path.split(".");
  let current: unknown[] = [entry];

  for (const segment of segments) {
    const next: unknown[] = [];
    for (const node of current) {
      if (node == null) continue;
      if (Array.isArray(node)) {
        for (const item of node) {
          if (item && typeof item === "object") {
            next.push((item as Record<string, unknown>)[segment]);
          }
        }
      } else if (typeof node === "object") {
        next.push((node as Record<string, unknown>)[segment]);
      }
    }
    current = next;
  }

  return flattenToStrings(current);
}

function flattenToStrings(values: unknown[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (v == null) continue;
    if (Array.isArray(v)) {
      out.push(...flattenToStrings(v));
    } else if (typeof v === "object") {
      // Objects themselves are not directly comparable; skip.
      continue;
    } else {
      out.push(String(v));
    }
  }
  return out;
}

const toArray = (v: FilterValue): string[] => (Array.isArray(v) ? v : [v]);

/**
 * Returns true if the entry satisfies every constraint in `filter`.
 * Within a single key values are OR'd; across keys they are AND'd (§7.1).
 */
export function matchesFilter(
  entry: CatalogEntry,
  filter: Record<string, FilterValue> | undefined,
): boolean {
  if (!filter) return true;

  for (const [key, rawWanted] of Object.entries(filter)) {
    const wanted = toArray(rawWanted);
    if (wanted.length === 0) continue;
    const actual = valuesAtPath(entry, key);
    const hit = wanted.some((w) => actual.includes(w));
    if (!hit) return false;
  }
  return true;
}
