# Me, Myself and MCP

A self-hosted, read-only MCP server for a single public professional profile. It serves 17 MCP tools and five public HTTP endpoints from the same validated JSON files.

## Table of contents

- [Run locally](#run-locally)
- [Public data](#public-data)
  - [Import a résumé PDF](#import-a-résumé-pdf)
  - [Validate profile data](#validate-profile-data)
- [Testing](#testing)
  - [Try the API in Postman](#try-the-api-in-postman)
  - [Test MCP through ngrok](#test-mcp-through-ngrok)
  - [MCP hosts](#mcp-hosts)
  - [Automated tests and MCP Inspector](#automated-tests-and-mcp-inspector)
- [HTTP endpoints](#http-endpoints)
  - [Tools](#tools)
- [Configuration](#configuration)
- [Author](#author)

## Run locally

Use a current patched release of Node.js 24 or 26 LTS. The package minimums also cover the bundled MCP Inspector.

```sh
npm install
npm run setup:data
npm start
```

Open `http://localhost:3000/profile.md` for the fictional Alex Morgan profile. Connect an MCP client to `http://localhost:3000/mcp` using Streamable HTTP. Use `npm run dev` for Node.js watch mode. Restart the process after editing data files.

## Public data

At startup, the server reads 13 JSON files from the Git-ignored `data/` directory. Anyone who can reach the server can read the profile. Review every public field, including free text and linked evidence, before sharing it.

For a fictional profile, `npm run setup:data` copies files from [examples/data](examples/data). It skips and reports existing files. To build your own profile, import a résumé below or edit the JSON files directly.

### Import a résumé PDF

Run `npm install` and skip `npm run setup:data`. If the server or a public tunnel is running, stop it before importing.

1. Open this repository in a coding assistant that can read PDFs, edit files and run Node.js. Attach your résumé or provide its local path.
2. Paste the [résumé import prompt](docs/resume-import.md#copy-this-prompt), supply a public résumé URL and specify which contact details you want to share. The prompt asks the assistant to back up existing data, populate all 13 JSON files in `data/` and validate them.
3. Review the generated files and linked PDF for accuracy and private details before running `npm start`.

### Validate profile data

Each document has `schemaVersion` (currently `1`), `lastUpdated` (an ISO date), `fictional` (a boolean), and `data`. [The schemas](src/schemas.js) list the public fields and validation rules. The [example documents](examples/data) show how to connect companies, experience, projects, achievements, skills and case studies through IDs. Employment dates use `YYYY-MM`. Use `null` for the end month of an ongoing role.

Startup checks file shape, IDs and relationships. Unknown fields are excluded from the public model, including nested records. Production startup refuses any dataset containing a document marked `fictional: true`. Replace each example with reviewed public data and set its flag to `false` when it contains real content.

## Testing

- Use [Postman](#try-the-api-in-postman) to test individual requests or run the full collection locally.
- Use [ngrok](#test-mcp-through-ngrok) to give a remote client HTTPS access to the local server.
- Test tool selection in [MCP hosts](#mcp-hosts) such as [ChatGPT](#chatgpt) and [Claude](#claude).
- Run [automated tests and MCP Inspector](#automated-tests-and-mcp-inspector) from the command line.

### Try the API in Postman

1. Follow [Run locally](#run-locally) and leave the server running.
2. In the Postman desktop app, select **Import** and choose [postman/profile.postman_collection.json](postman/profile.postman_collection.json).
3. Open **Me, Myself and MCP → Public HTTP → GET /health** and select **Send**. Expect HTTP 200 and `{"status":"ok"}`.
4. Open **MCP tools → search_experience** and select **Send**. The example searches for `field mapping`. Look for matching jobs in `result.structuredContent.results`.

You can send requests in any order. To see the available tools and their input schemas, send **MCP discovery → List tools**.

#### Customize requests

Open the collection’s **Variables** tab to change these defaults. No separate Postman environment is required.

| Variable | Default | What to enter |
| --- | --- | --- |
| `baseUrl` | `http://127.0.0.1:3000` | Server URL without a trailing slash or `/mcp`. |
| `company` | `northstar` | A `companyId` from `get_experience` for the `get_company_experience` request. |
| `caseStudyId` | `field-mapping-case` | An `id` from `get_case_studies` for the `get_case_study` request. |
| `query` | `field mapping` | Search terms for `search_experience`. All words must match. |

#### Run all 24 requests

Select **Run** on the collection and set a **100 ms** delay between requests to stay within the default limit of 20 requests per second. The collection checks for HTTP 200 on every request and a successful MCP result on every tool or discovery request. If a lookup fails after you replace the example data, check `company` and `caseStudyId` against your profile.

### Test MCP through ngrok

Use an HTTPS tunnel to connect a remote MCP client such as ChatGPT to your local server. The tunnel makes **all routes publicly accessible without authentication**. Use fictional data and stop ngrok with Ctrl+C when finished.

1. Complete [Run locally](#run-locally). [Install ngrok](https://ngrok.com/docs/getting-started/) and run `ngrok config add-authtoken YOUR_AUTHTOKEN` once with your account token.
2. In a second terminal, run `ngrok http 3000` (use your configured `PORT`). Keep it running and copy the HTTPS forwarding URL.
3. If you don't have a `.env` file, run `cp .env.example .env` in the project root. Add the forwarding origin to `ALLOWED_ORIGINS` in `.env`, replacing the example below with your URL. Omit the trailing slash and `/mcp`. Separate multiple origins with commas.

   ```dotenv
   ALLOWED_ORIGINS=https://your-domain.ngrok-free.dev
   ```

4. Restart the Node.js server with `npm start` to load the change. If the tunnel URL changes, replace the old origin and restart again.
5. In your MCP client, select Streamable HTTP and enter `https://your-domain.ngrok-free.dev/mcp`. In [Postman](#try-the-api-in-postman), set `baseUrl` to `https://your-domain.ngrok-free.dev` without `/mcp`, then send **MCP discovery → List tools**. Expect HTTP 200 and 17 tools.

#### Troubleshoot a 403 from /mcp

Loading `/profile.json` confirms the tunnel works. Only `/mcp` checks the request’s `Host` and, when present, `Origin`. If you see `Host or Origin is not allowed`, inspect the request at [ngrok’s local inspector](http://127.0.0.1:4040).

- **Host** must match a hostname from `PUBLIC_BASE_URL` or `ALLOWED_ORIGINS`. You can keep the local `PUBLIC_BASE_URL` when testing through ngrok.
- **Origin** must match an allowed origin exactly, including scheme and port. If a client sends a separate trusted HTTP(S) origin, add it to the comma-separated list. The server rejects non-HTTP(S) origins such as `vscode-webview://vscode-resource`. In that case, retry with the standalone Postman desktop app.

### MCP hosts

Follow [Test MCP through ngrok](#test-mcp-through-ngrok) and keep both the server and tunnel running. Use the full HTTPS endpoint, such as `https://your-domain.ngrok-free.dev/mcp`, for either host. These cloud connections cannot reach your Mac through `localhost`. Your workspace may restrict custom connections.

#### ChatGPT

1. In ChatGPT on the web, open **Plugins → + → Add custom MCP server**.
2. Name it **Me, Myself and MCP** and describe it as a read-only professional profile. Under **Connection**, enter the HTTPS endpoint and choose no authentication.
3. Review the warning, select **Create as a plugin**, and check that ChatGPT discovered 17 tools.
4. Install the plugin. In a new chat, type `@` and select **Me, Myself and MCP** before sending a test prompt.

See [OpenAI’s connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) for troubleshooting and the private Secure MCP Tunnel option.

#### Claude

1. Open **Connectors → Add → Custom → Web** in Claude.
2. Name the connector **Me, Myself and MCP**, paste the HTTPS endpoint, and select **Continue**.
3. Review the detected authentication settings. This server requires no credentials. Finish adding the connector.
4. In a new chat, open **+ → Connectors** and enable **Me, Myself and MCP**.

See [Claude’s connector guide](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) for workspace permissions and tool access.

#### Verify tool calls

Try these prompts with the fictional example data. Watch the server terminal for `MCP tool invocation` and check the `tool` field to confirm which tool the host called. These messages appear at the default `info` log level.

| Prompt | Expected result |
| --- | --- |
| Use `get_profile` to tell me the candidate’s name. | Alex Morgan |
| Use `search_experience` to find jobs related to “field mapping”. | Matching work experience |
| List the case studies, then use the field mapping case study’s ID to summarize its outcome. | `get_case_studies` followed by `get_case_study` with ID `field-mapping-case` |

If the host reports a 403, [check the Host and Origin headers](#troubleshoot-a-403-from-mcp). Stop the public tunnel when you finish testing.

### Automated tests and MCP Inspector

```sh
npm test
npm run test:load
npm run inspect -- --cli http://localhost:3000/mcp --protocol-era modern --method tools/list --strict
npm run inspect -- --cli http://localhost:3000/mcp --protocol-era legacy --method tools/call --tool-name search_experience --tool-arg query="field mapping"
```

The automated tests and load harness use fictional data and isolated fixtures. Start the local app with the fictional profile before running the Inspector commands above.

## HTTP endpoints

| Path | Use |
| --- | --- |
| `POST /mcp` | Connect with a Streamable HTTP client. The SDK handles modern discovery and legacy initialization. |
| `GET /profile.json` | Complete public profile with stable IDs and data metadata. |
| `GET /resume.json` | JSON Resume-compatible export. |
| `GET /profile.md` | Human- and AI-readable profile. |
| `GET /llms.txt` | Index with absolute links to the profile exports and MCP endpoint. |
| `GET /health` | Lightweight health check. |

Share the public JSON or Markdown URL with assistants that can retrieve web pages. MCP tool discovery and execution require a compatible connector. Modern requests use JSON responses. For legacy clients the SDK uses short-lived, per-request event streams. The server keeps no MCP sessions.

### Tools

| Tool | Arguments |
| --- | --- |
| `get_profile` | None |
| `get_bio` | Optional `length` (`short` or `long`) |
| `get_resume` | None |
| `get_experience` | Optional `company`, `skill`, `domain`, `role` |
| `get_company_experience` | Required `company` |
| `get_achievements` | Optional `company`, `skill`, `domain`, `keyword` |
| `get_skills` | Optional `category` (`technical`, `product`, `domain`) and `keyword` |
| `search_experience` | Required `query` and optional `company`, `skill`, `domain`, `role` |
| `get_case_studies` | Optional `company`, `skill`, `domain`, `keyword` |
| `get_case_study` | Required `id` |
| `get_education` | None |
| `get_certifications` | None |
| `get_patents` | None |
| `get_testimonials` | Optional `company` |
| `get_job_preferences` | None |
| `get_contact` | None |
| `get_full_profile` | None |

Company and skill filters match an exact ID or name, case-insensitively. Role and domain filters accept partial matches. Search requires every query word to appear somewhere in the indexed public experience and related records. It returns newest jobs first and reports the total before truncation.

## Configuration

Copy [.env.example](.env.example) to `.env` to customize the server. Environment variables override the file.

| Setting | Default or behavior |
| --- | --- |
| `NODE_ENV`, `HOST`, `PORT` | `development`, `127.0.0.1`, `3000` |
| `PUBLIC_BASE_URL` | `http://localhost:3000`. Set to the external HTTP(S) origin, including any nonstandard port. |
| `ALLOWED_ORIGINS` | Optional comma-separated origins. MCP accepts a supplied Origin only if it matches this list or the public base origin. |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_REQUESTS` | 60,000 ms and 120 requests per IP per window |
| `GLOBAL_RATE_LIMIT_PER_SECOND` | 20 requests per second per process |
| `MAX_CONCURRENT_REQUESTS` | 20 active requests per process |
| `MAX_REQUEST_BODY_SIZE`, `REQUEST_TIMEOUT_MS` | 32 KiB and a 5-second application deadline |
| `MAX_SEARCH_RESULTS` | 20 |
| `TRUST_PROXY` | `false`. Behind a trusted proxy, set only the proxy IP addresses or CIDRs. |
| `LOG_LEVEL` | `info`. Logs are structured JSON and omit request bodies and sensitive headers. |

The MCP Host allowlist uses hostnames from the configured origins and includes loopback names when the server binds to loopback. A proxy should preserve the public Host or use an allowed hostname. Public exports cache for five minutes. MCP responses use `Cache-Control: no-store`.

Rate limits are shared by requests from the same IP or IPv6 subnet. AI-platform clients may share an egress IP, so tune limits using observed traffic. Rate-limited requests get HTTP 429 and concurrency rejections get HTTP 503. Both include `Retry-After`. In-memory counters apply separately to each process. The local load check exercises admission controls and reports latency, CPU and RSS changes for the combined client and server process. Measure capacity in the actual hosting environment.

## Author

[Nihar Sawant](https://nihar.sawant.me)
