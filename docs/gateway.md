# OceanGPT gateway v1

This repository defines a proposed API contract and a single-tenant reference implementation. No live provider, hosted endpoint, model weights, inference quota, billing or account management is included. Confirm the paths and response format with the service operator before using a real key.

## Connect Studio to an existing gateway

1. Start the rebuilt plugin in DSH. Open the OceanGPT service dialog.
2. Enter the trusted base URL including its API prefix and the client key. Verify and save. HTTPS is required outside localhost. No destination is guessed. Redirects are rejected.
3. Review the granted knowledge and forecast capabilities. Verification is in memory for one hour. Verify again after expiry, a restart or a credentials change.
4. Use Research for retrieval. Use Forecast to request an existing forecast first. Separate confirmation is required for new inference, which can incur charges. The sidebar automatically polls pending jobs every five seconds while open. Download a successful job to import NetCDF into the current workspace.

File mode saves the key in plaintext in ~/.oceangpt/config.json. Alternatively set both OCEANGPT_API_BASE and OCEANGPT_API_KEY in the DSH launch environment, then use Verify. The environment key overrides file credentials. Never put a key in chat, URLs, version control or example configuration. The former OCEANGPT_FORECAST_URL is ignored. Switching a saved destination requires re-entering the key. The DSH chat provider is unchanged.

Without a verified gateway, local tools and existing OceanGraph CLI configuration remain available. A supplied local evidence file always takes priority. A failed gateway request is never silently replayed against an alternate provider.

## Run the optional local reference gateway

Use a separate process with its own environment. From the repository root run **npm run gateway** with the following environment variables supplied by your secret manager or process launcher. It binds to 127.0.0.1 on port 8787 by default. Enter http://127.0.0.1:8787/v1 in Studio only for this local service.

| Server setting | Purpose |
|---|---|
| OCEANGPT_GATEWAY_KEY | Private client key of at least 16 characters. Provide this same key in Studio. |
| OCEANGPT_GATEWAY_PORT | Optional loopback port |
| OCEANGRAPH_API_BASE_URL and OCEANGRAPH_API_KEY | Optional upstream OceanGraph base (the /v1 suffix is optional) and the server's retrieval credential |
| OCEANGPT_FORECAST_BASE and OCEANGPT_FORECAST_KEY | Optional forecast provider API prefix and its separate credential |

Configure each provider as a pair. An omitted provider grants no capabilities. The server authenticates the client and uses distinct credentials upstream. OceanGraph access in capabilities means the route is configured. Upstream authorization is tested by an actual search. The forecast provider must support the forecast routes below including GET /capabilities. If unavailable, a configured knowledge service can still be used. No mock data is served by this command.

For deployment beyond loopback, provision TLS, per-user authentication and job ownership, rate and spending limits, persistent job tracking and provider-specific adapters first. This server accepts one client key and assumes all requests belong to one trusted tenant. A shared public deployment is out of scope.

## Wire contract

All paths are relative to the base URL. Use Authorization Bearer authentication. JSON is UTF-8. Non-2xx responses indicate failure. A JSON body may optionally be wrapped as {"ok":true,"data":...}. A failed submission is never retried automatically.

| Method | Path | Request and response |
|---|---|---|
| GET | /capabilities | Return the capability document below |
| POST | /knowledge/search | Accept mode, query, top_k (1–50), optional start_date and end_date. Return an evidence array under the evidence key. |
| POST | /forecasts/query | Access an existing product only. Never start inference. Return a job. |
| POST | /forecasts/jobs | Start new computation only after explicit confirmation. Return a job. |
| GET | /forecasts/jobs/{id} | Return the job status |
| DELETE | /forecasts/jobs/{id} | Request cancellation and return current job status |
| GET | /forecasts/jobs/{id}/result | Return complete binary NetCDF, optionally with an X-Checksum-SHA256 header |

Example capability document for an illustrative deployment

~~~json
{
  "knowledge": true,
  "models": [
    {"id":"xihe","variables":["sst","u","v"],"max_days":7,"query":true,"inference":false},
    {"id":"wenhai","variables":["sst"],"max_days":10,"query":true,"inference":true}
  ]
}
~~~

Only advertise actual access. The model list can be empty. The plugin recognizes xihe and wenhai. Operations and variable names are taken from capabilities. No hidden alternative destination is used.

Example search request and response

~~~json
{"mode":"search_evidence","query":"Kuroshio","top_k":6}
~~~

~~~json
{"evidence":[{"id":"example","title":"Example only","source":"papers","snippet":"Example summary"}]}
~~~

The reference gateway maps search_papers to OceanGraph POST /search and search_events to POST /search/news. search_evidence calls both and merges by reported score. The reference gateway uses its own upstream key. Query text, date filters and limits are passed through. Workspace files and local paths are excluded.

Forecast request body for either POST operation

~~~json
{"model":"xihe","variable":"sst","bbox":[121,29,125,32],"lead_days":7}
~~~

The provider chooses the latest available initialization. bbox is west, south, east, north in degrees. Both operations send an Idempotency-Key UUID. The forecast provider must deduplicate retries. A job uses a unique 1–128 character identifier containing letters, numbers, underscores or hyphens. Use queued, running, succeeded, failed or cancelled. Progress is optional and expressed as a percentage.

~~~json
{"id":"example_job_01","status":"running","progress":35}
~~~

Job handles live in memory per DSH session, workspace and gateway credentials. Switching tabs does not cancel work. A host restart can discard handles while upstream computation continues. For an ambiguous timeout check with the operator before resubmitting. Use explicit remote cancellation for running jobs. Stopping a download only stops local waiting.

Imported files must be at most 512 MiB and contain time, latitude, longitude and the named gridded variable. Headers and any supplied checksum are checked before publishing the run. A header check does not certify the scientific validity, lead coverage, region or model provenance. Verify these with the provider. Imported files, evidence JSON and SHA-256 manifests remain in the workspace. Reports do not resubmit remote computation.

## Verification

Run **node --test tests/js/gateway.test.js** after setting up the plugin Python environment. The test uses loopback mock providers and temporary credentials, exercises independent permissions and verifies the report ledger. It makes no external inference requests.
