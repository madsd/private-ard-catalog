/**
 * Telemetry: the heart of the "instrument the discovery endpoint" approach.
 *
 * Every request and every discovery event is emitted as a single-line JSON
 * record to stdout. On Azure Container Apps these console logs are forwarded to
 * the Log Analytics workspace automatically (table: ContainerAppConsoleLogs_CL),
 * where they can be queried with KQL — this is the durable, cross-replica record.
 *
 * The same events also update an in-memory usage store that powers the in-app
 * `/dashboard`. The store is per-replica and resets on restart, which is why the
 * Container App is pinned to a single replica for coherent demo counters.
 */

const LOG_SOURCE = "ard-catalog";

export interface DiscoveredResult {
  identifier: string;
  displayName: string;
  type: string;
  score: number;
}

interface EntryStat {
  identifier: string;
  displayName: string;
  type: string;
  count: number;
}

interface RecentSearch {
  ts: string;
  text: string;
  resultCount: number;
  topScore: number | null;
}

export interface UsageSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  totals: {
    requests: number;
    searches: number;
    explores: number;
    lists: number;
    zeroResultSearches: number;
  };
  topQueries: { text: string; count: number }[];
  zeroResultQueries: { text: string; count: number }[];
  mostDiscovered: EntryStat[];
  typeBreakdown: { type: string; count: number }[];
  recentSearches: RecentSearch[];
  volumeByMinute: { minute: string; count: number }[];
}

function topN<T>(
  map: Map<string, T>,
  count: (v: T) => number,
  n: number,
): T[] {
  return [...map.values()].sort((a, b) => count(b) - count(a)).slice(0, n);
}

export class Telemetry {
  private readonly startedAt = new Date();
  private readonly bufferSize: number;

  private requests = 0;
  private searches = 0;
  private explores = 0;
  private lists = 0;
  private zeroResultSearches = 0;

  private readonly queryCounts = new Map<string, number>();
  private readonly zeroResultCounts = new Map<string, number>();
  private readonly entryStats = new Map<string, EntryStat>();
  private readonly typeStats = new Map<string, number>();
  private readonly recent: RecentSearch[] = [];
  private readonly minuteBuckets = new Map<string, number>();

  constructor(bufferSize = 500) {
    this.bufferSize = bufferSize;
  }

  /** Emit a structured JSON log line (captured by Log Analytics on ACA). */
  log(kind: string, fields: Record<string, unknown>): void {
    const record = {
      source: LOG_SOURCE,
      kind,
      ts: new Date().toISOString(),
      ...fields,
    };
    // Single line so each log record is one event in Log Analytics.
    console.log(JSON.stringify(record));
  }

  recordRequest(
    method: string,
    path: string,
    status: number,
    durationMs: number,
  ): void {
    this.requests++;
    this.log("http_request", { method, path, status, durationMs });
  }

  recordSearch(
    text: string,
    filter: Record<string, unknown> | undefined,
    results: DiscoveredResult[],
  ): void {
    this.searches++;
    const normalized = text.trim().toLowerCase();
    this.queryCounts.set(normalized, (this.queryCounts.get(normalized) ?? 0) + 1);

    if (results.length === 0) {
      this.zeroResultSearches++;
      this.zeroResultCounts.set(
        normalized,
        (this.zeroResultCounts.get(normalized) ?? 0) + 1,
      );
    }

    // Each returned result is a "discovery" (reuse / tool-use signal).
    for (const r of results) {
      const stat = this.entryStats.get(r.identifier) ?? {
        identifier: r.identifier,
        displayName: r.displayName,
        type: r.type,
        count: 0,
      };
      stat.count++;
      this.entryStats.set(r.identifier, stat);
      this.typeStats.set(r.type, (this.typeStats.get(r.type) ?? 0) + 1);
    }

    const now = new Date();
    const recent: RecentSearch = {
      ts: now.toISOString(),
      text,
      resultCount: results.length,
      topScore: results.length > 0 ? results[0].score : null,
    };
    this.recent.unshift(recent);
    if (this.recent.length > this.bufferSize) this.recent.pop();

    const minute = now.toISOString().slice(0, 16); // yyyy-MM-ddTHH:mm
    this.minuteBuckets.set(minute, (this.minuteBuckets.get(minute) ?? 0) + 1);
    this.pruneMinuteBuckets();

    this.log("discovery_search", {
      query: text,
      filter: filter ?? null,
      resultCount: results.length,
      results: results.map((r) => ({
        identifier: r.identifier,
        type: r.type,
        score: r.score,
      })),
    });
  }

  recordExplore(text: string | undefined, fields: string[]): void {
    this.explores++;
    this.log("discovery_explore", { query: text ?? null, facetFields: fields });
  }

  recordList(filter: string | undefined, total: number): void {
    this.lists++;
    this.log("discovery_list", { filter: filter ?? null, total });
  }

  private pruneMinuteBuckets(): void {
    const cutoff = Date.now() - 60 * 60 * 1000; // keep last 60 minutes
    for (const minute of this.minuteBuckets.keys()) {
      if (new Date(`${minute}:00Z`).getTime() < cutoff) {
        this.minuteBuckets.delete(minute);
      }
    }
  }

  snapshot(): UsageSnapshot {
    const now = Date.now();
    return {
      startedAt: this.startedAt.toISOString(),
      uptimeSeconds: Math.round((now - this.startedAt.getTime()) / 1000),
      totals: {
        requests: this.requests,
        searches: this.searches,
        explores: this.explores,
        lists: this.lists,
        zeroResultSearches: this.zeroResultSearches,
      },
      topQueries: [...this.queryCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([text, count]) => ({ text, count })),
      zeroResultQueries: [...this.zeroResultCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([text, count]) => ({ text, count })),
      mostDiscovered: topN(this.entryStats, (s) => s.count, 10),
      typeBreakdown: [...this.typeStats.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([type, count]) => ({ type, count })),
      recentSearches: this.recent.slice(0, 25),
      volumeByMinute: this.buildVolumeSeries(),
    };
  }

  /** Dense per-minute series for the last 30 minutes (zero-filled). */
  private buildVolumeSeries(): { minute: string; count: number }[] {
    const series: { minute: string; count: number }[] = [];
    const now = new Date();
    now.setSeconds(0, 0);
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 60 * 1000);
      const key = d.toISOString().slice(0, 16);
      series.push({ minute: key, count: this.minuteBuckets.get(key) ?? 0 });
    }
    return series;
  }
}
