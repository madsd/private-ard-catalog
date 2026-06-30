# ARD Catalog Server

A small, spec-compliant **Agentic Resource Discovery (ARD)** catalog + registry,
written in TypeScript/Express, containerized, and deployed to **Azure Container
Apps** via GitHub Actions. It also captures discovery telemetry and renders a
self-contained **usage dashboard**.

ARD ([ards-project/ard-spec](https://github.com/ards-project/ard-spec), v0.9
draft) is an open, federated standard for cataloging and discovering *agentic
resources* — MCP servers, A2A agents, Skills, APIs — so an AI client can ask
"what's available for this task?" **before** invocation, instead of pre-wiring
every capability into its context window. This server is the kind of **private
registry** an enterprise points GitHub Copilot's Agent Finder (or any ARD
client) at, so developers discover only vetted internal resources.

## What it implements

| Surface | Endpoint | Spec |
| --- | --- | --- |
| Static manifest | `GET /.well-known/ai-catalog.json` | §4.1 / §6.1 |
| Search (required) | `POST /search`, `POST /api/v1/search` | §7.2 |
| Explore facets (optional) | `POST /explore`, `POST /api/v1/explore` | §7.3 |
| List/browse (optional) | `GET /agents`, `GET /api/v1/agents` | §7.4 |
| Health | `GET /health` | — |
| Usage dashboard | `GET /dashboard` | — |
| Usage JSON | `GET /api/usage` | — |

- Catalog is **read-only**, loaded from [`data/ai-catalog.json`](data/ai-catalog.json)
  and validated at startup against the vendored ARD JSON Schema
  ([`schemas/ai-catalog.schema.json`](schemas/ai-catalog.schema.json)).
- Search ranking is **keyword + representativeQueries** matching (0–100 score,
  relevance cutoff, structured `filter` with dot-paths and the synthetic
  `publisher` key derived from the URN). No external AI services required.
- Standard ARD error envelopes (`INVALID_ARGUMENT`, `NOT_FOUND`, …) and
  `pageSize`/`pageToken` pagination.

## Usage telemetry & dashboard

The strongest reuse/duplication signal in an ARD harness comes from
**instrumenting the discovery endpoint itself**. Every request and every
discovery event is:

1. Emitted as a **single-line JSON log** to stdout. On Azure Container Apps these
   are forwarded to the **Log Analytics workspace** (`ContainerAppConsoleLogs_CL`)
   and queryable with KQL — the durable, cross-replica record.
2. Aggregated in an in-memory store powering the in-app **`/dashboard`**:
   search volume, top queries, **most-discovered resources** (reuse signal),
   discovery-by-type, and **zero-result "gap" queries** (missing capabilities).

> The Container App is pinned to a single replica so the in-memory dashboard
> counters stay coherent for demos; Log Analytics holds the full record.

Example KQL (most-discovered resources over the last 24h):

```kusto
ContainerAppConsoleLogs_CL
| where Log_s has '"kind":"discovery_search"'
| extend p = parse_json(Log_s)
| mv-expand r = p.results
| summarize hits = count() by tostring(r.identifier)
| top 10 by hits desc
```

## Local development

```bash
npm install
npm run dev        # tsx watch, http://localhost:8080
# or
npm run build && npm start
```

Try it:

```bash
curl localhost:8080/health
curl localhost:8080/.well-known/ai-catalog.json

curl -s localhost:8080/api/v1/search \
  -H 'content-type: application/json' \
  -d '{"query":{"text":"deploy my app to azure container apps"}}'

curl -s localhost:8080/api/v1/search \
  -H 'content-type: application/json' \
  -d '{"query":{"text":"github pull request","filter":{"type":["application/mcp-server-card+json"]}}}'

curl -s localhost:8080/api/v1/explore \
  -H 'content-type: application/json' \
  -d '{"resultType":{"facets":[{"field":"type"},{"field":"publisher"}]}}'
```

Then open <http://localhost:8080/dashboard>.

### Tests

```bash
npm test           # builds, then runs the vitest suite (supertest over the API)
```

## Container

```bash
docker build -t ard-catalog .
docker run -p 8080:8080 ard-catalog
```

## Deploy to Azure (GitHub Actions + Bicep)

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs on push to
`main`. It authenticates to Azure with **OIDC federated credentials** (no stored
secret), then:

1. Tests & builds the app.
2. Deploys [`infra/core.bicep`](infra/core.bicep) — Log Analytics, Azure
   Container Registry, a user-assigned managed identity (AcrPull), and the
   Container Apps environment.
3. Builds & pushes the image with `az acr build` (no Docker-in-Actions).
4. Deploys [`infra/app.bicep`](infra/app.bicep) — the Container App, pulling from
   ACR via the managed identity.

### One-time setup

Authentication uses a **User-Assigned Managed Identity** with a GitHub OIDC
federated credential — no client secrets are ever stored. Because the deploy job
runs in the `production` environment, the federated credential subject **must**
be the environment subject (not a branch ref):

```bash
RG=rg-ard-catalog; LOC=westeurope; IDN=id-ard-deploy-gh
SUB=<subscription-id>; REPO=madsd/private-ard-catalog

az group create -n "$RG" -l "$LOC"
az identity create -g "$RG" -n "$IDN" -l "$LOC"
OID=$(az identity show -g "$RG" -n "$IDN" --query principalId -o tsv)

az identity federated-credential create --identity-name "$IDN" -g "$RG" \
  --name github-env-production \
  --issuer https://token.actions.githubusercontent.com \
  --subject "repo:$REPO:environment:production" \
  --audiences api://AzureADTokenExchange

# Contributor to provision; User Access Administrator for core.bicep's AcrPull role assignment
az role assignment create --assignee-object-id "$OID" --assignee-principal-type ServicePrincipal \
  --role Contributor --scope "/subscriptions/$SUB/resourceGroups/$RG"
az role assignment create --assignee-object-id "$OID" --assignee-principal-type ServicePrincipal \
  --role "User Access Administrator" --scope "/subscriptions/$SUB/resourceGroups/$RG"
```

> The deploy identity above is **separate** from the runtime identity that
> `core.bicep` creates for the Container App's ACR pull — don't conflate them.

Add repository **Secrets** (these are non-secret identifiers — OIDC carries no
password — but the workflow reads them from `secrets.*`):

| Secret | Value source |
| --- | --- |
| `AZURE_CLIENT_ID` | `az identity show -g $RG -n $IDN --query clientId -o tsv` |
| `AZURE_TENANT_ID` | `az account show --query tenantId -o tsv` |
| `AZURE_SUBSCRIPTION_ID` | `az account show --query id -o tsv` |

```bash
gh secret set AZURE_CLIENT_ID --body "$(az identity show -g $RG -n $IDN --query clientId -o tsv)" -R "$REPO"
gh secret set AZURE_TENANT_ID --body "$(az account show --query tenantId -o tsv)" -R "$REPO"
gh secret set AZURE_SUBSCRIPTION_ID --body "$(az account show --query id -o tsv)" -R "$REPO"
```

Optional repository **Variables** (defaults shown):

| Variable | Default |
| --- | --- |
| `AZURE_RESOURCE_GROUP` | `rg-ard-catalog` |
| `AZURE_LOCATION` | `westeurope` |

The workflow run summary prints the app, dashboard, catalog, and search URLs.

### Hosting plan & scaling

Azure Container Apps has no "Express" SKU. It offers three workload-profile
types — **Consumption** (serverless, scale-to-zero, pay-per-use), **Dedicated**
(reserved compute), and **Flex** (preview). This server uses the default
**Consumption** environment (`core.bicep` sets no workload profile), which is the
lightweight/serverless option.

`app.bicep` exposes `minReplicas`/`maxReplicas` (default `1`/`1`). The single
pinned replica keeps the in-app dashboard's in-memory counters coherent. For
true serverless scale-to-zero, deploy with `minReplicas=0` (and optionally a
higher `maxReplicas`) — accepting that idle scale-down resets the in-memory
dashboard and adds cold-start latency. Log Analytics remains the durable,
cross-replica usage record either way.

## Pointing an ARD client / Agent Finder at it

The deployed manifest advertises a self-referential
`application/ai-registry+json` entry whose `url` is rewritten to the live
`…/api/v1/` base, so ARD clients discover the search endpoint automatically.
Point your registry/discovery configuration at:

- Manifest: `https://<app>/.well-known/ai-catalog.json`
- Search:   `https://<app>/api/v1/search`

## Project layout

```
src/            TypeScript source (server, app, catalog, search, explore, filters, telemetry, dashboard)
data/           ai-catalog.json seed catalog (read-only)
schemas/        vendored ARD JSON Schema for startup validation
test/           vitest + supertest API tests
infra/          core.bicep + app.bicep
.github/        deploy workflow
Dockerfile      multi-stage Node 20 build
```

## Customizing the catalog

Edit [`data/ai-catalog.json`](data/ai-catalog.json) and redeploy. Each entry
needs a domain-anchored URN `identifier`, `displayName`, `type` (IANA media
type), exactly one of `url` or `data`, and 2–5 `representativeQueries` to drive
good search ranking. The file is schema-validated at startup, so a malformed
catalog fails fast.
