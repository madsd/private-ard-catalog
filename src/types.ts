/**
 * ARD (Agentic Resource Discovery) data model types.
 * Mirrors ards-project/ard-spec v0.9 (draft):
 *  - ai-catalog manifest + catalog entries (§4)
 *  - Registry REST API request/response shapes (§7)
 */

export type SpecVersion = "1.0";

export interface TrustAttestation {
  type: string;
  uri: string;
  mediaType: string;
  digest?: string;
}

export interface ProvenanceLink {
  relation: "derivedFrom" | "publishedFrom" | "copiedFrom";
  sourceId: string;
  sourceDigest?: string;
}

export interface TrustManifest {
  identity: string;
  identityType?: "spiffe" | "did" | "https" | "other";
  attestations?: TrustAttestation[];
  provenance?: ProvenanceLink[];
  signature?: string;
  [key: string]: unknown;
}

export interface HostInfo {
  displayName: string;
  identifier?: string;
  documentationUrl?: string;
  logoUrl?: string;
  trustManifest?: TrustManifest;
}

/**
 * A single catalog entry. Per §3.4 exactly one of `url` or `data` is present;
 * this is enforced by the JSON Schema at load time rather than the type system.
 */
export interface CatalogEntry {
  identifier: string;
  displayName: string;
  type: string;
  url?: string;
  data?: Record<string, unknown>;
  description?: string;
  tags?: string[];
  capabilities?: string[];
  representativeQueries?: string[];
  version?: string;
  updatedAt?: string;
  metadata?: Record<string, string | number | boolean | null>;
  trustManifest?: TrustManifest;
  [key: string]: unknown;
}

export interface CatalogManifest {
  specVersion: SpecVersion;
  host?: HostInfo;
  entries: CatalogEntry[];
}

/* ---------- Registry REST API (§7) ---------- */

export type FilterValue = string | string[];

export interface QueryModel {
  text?: string;
  filter?: Record<string, FilterValue>;
}

export type FederationMode = "auto" | "referrals" | "none";

export interface SearchRequest {
  query: QueryModel & { text: string };
  federation?: FederationMode;
  pageSize?: number;
  pageToken?: string;
}

export interface SearchResultItem extends CatalogEntry {
  score: number;
  source: string;
}

export interface RegistryReferral {
  identifier: string;
  displayName: string;
  type: "application/ai-registry" | "application/ai-registry+json";
  url: string;
}

export interface SearchResponse {
  results: SearchResultItem[];
  referrals?: RegistryReferral[];
  pageToken?: string;
}

export interface ExploreFacetRequest {
  field: string;
  limit?: number;
  minCount?: number;
}

export interface ExploreRequest {
  query?: QueryModel;
  resultType: { facets: ExploreFacetRequest[] };
}

export interface ExploreFacetBucket {
  value: string;
  count: number;
}

export interface ExploreFacetResult {
  buckets: ExploreFacetBucket[];
  otherCount?: number;
}

export interface ExploreResponse {
  resultType: "facets";
  facets: Record<string, ExploreFacetResult>;
}

export interface ListResponse {
  items: CatalogEntry[];
  total?: number;
  pageToken?: string;
}

export type ErrorCode =
  | "INVALID_ARGUMENT"
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "RATE_LIMIT_EXCEEDED"
  | "INTERNAL_ERROR";

export interface ApiError {
  errorCode: ErrorCode;
  message: string;
}
