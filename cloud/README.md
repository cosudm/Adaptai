# AdaptAI 0.3 cloud execution foundation

## Architecture

The Electron desktop remains the client. A small single-tenant HTTPS-authenticated control plane owns the provider credential, session registry, isolated repository checkout, lifecycle, remote file API, Git actions and bounded command jobs. The E2B provider adapter implements create, connect, pause, kill, checkout, files, Git and commands. Replace the adapter to integrate another managed Linux environment.

The control plane is independent of OpenRouter. The existing desktop AI agent continues to require individual native approvals before its cloud tool calls. Direct manual terminal and Git actions run in the selected sandbox. There is no automatic git push, pull request creation, or deployed production modification.

## Configuration

Install Node.js 24, obtain an E2B API key from the E2B console, and use a dedicated project/account with provider-side spend and concurrency limits.

In the repository root:

    cd cloud
    npm install
    npm run check

Set these environment variables on the machine or hosting service running the control plane. Use a dedicated random ADAPTAI_CONTROL_TOKEN of at least 32 characters. Example: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

| Variable | Meaning |
|---|---|
| E2B_API_KEY | Server-only E2B credential |
| ADAPTAI_CONTROL_TOKEN | Single-tenant API bearer token, separate from OpenRouter |
| ADAPTAI_ALLOWED_REPOS | Comma-separated GitHub owner/repo allowlist |
| ADAPTAI_ALLOW_NETWORK | Explicit opt-in (1) to allow networking for Git clone and development commands; default off |
| ADAPTAI_ALLOW_OUT | Optional comma-separated IP/CIDR egress allowlist passed to E2B; without it, enabling network allows broad internet access |
| ADAPTAI_GITHUB_TOKEN | Optional short-lived read-only GitHub installation/access token with access to only the approved private repositories; rotate externally |
| ADAPTAI_E2B_TEMPLATE | Linux template, defaults to base; must include Git and Python 3; use a custom Node-enabled template if needed |
| ADAPTAI_MAX_ACTIVE | Active/unknown environment quota, default 3 |
| ADAPTAI_IDLE_MINUTES | Idle pause interval, default 10, allowed 5–30 |
| ADAPTAI_RETENTION_DAYS | Paused retention, default 7; verify provider plan/console |
| ADAPTAI_STATE_FILE | Durable file path, default data/sessions.json |
| ADAPTAI_BIND_HOST | Default loopback 127.0.0.1 |
| PORT | Default 8787 |

Run npm start in cloud/. For local development the desktop can reach http://localhost:8787. For an actual cloud deployment, host the control plane as a single replica using the provided Dockerfile, attach encrypted durable storage at /app/data (owned by the non-root node user), inject environment secrets via your hosting platform, and put it behind an HTTPS reverse proxy with restricted network access and request rate limits. Do not directly expose its unencrypted HTTP port. The system is single tenant; never share its token across independent users.

The operator must explicitly enable network access and authorize the repo before provisioning. Optional GitHub token is provided to the clone command as a temporary environment-scoped Git configuration header rather than persisted in origin URL, logs or model context. This release does not mint or refresh installation tokens automatically. Restrict scope and expiration externally. Do not enter credentials in terminal commands or prompts.

## Desktop

Launch AdaptAI, choose Cloud session, then Configure gateway. Enter control plane HTTPS URL (or loopback development URL) and access token. Save and check connection. The desktop encrypts the token through system storage where available. Credentials stay separate from the OpenRouter configuration.

Return to Cloud session, enter an allowlisted repo and optional base branch, and confirm explicit provisioning consent. A new project and conversation record are associated with a unique cloud sandbox. Use the Files, Terminal, Changes and AI agent panels as usual. The terminal streams bounded command output via polling; it is not a full PTY. Files are text-only under 2 MB; paths are canonicalized against the cloned checkout. An approved remote shell has broader access within that sandbox, but not to the desktop host.

### Lifecycle

- Provision: create private sandbox, clone one repository, create a dedicated conversation branch.
- Running: commands, remote file operations and Git operations; user-approved agent actions use the same API.
- Pause: idle sweeper requests a filesystem-only pause after inactivity; a provider-side timeout is also configured to pause rather than kill. Pause retains files, not running processes. The desktop also exposes explicit Pause.
- Resume: reconnect explicitly using stored sandbox ID. If status is uncertain after a control plane restart or provider error, do not recreate a sandbox automatically.
- Destroy: explicitly confirm permanent termination. Uncommitted cloud files may be lost; local conversation history remains.

The sandbox template determines CPU and memory sizing; this release enforces active-environment quota and per-command/runtime timeouts, not an aggregate monetary cap. The registry is atomic JSON on persistent disk and retains the last 200 lifecycle events. Running jobs and their bounded live output are held in memory; restart may lose live logs, so write important build results into files in the sandbox. Repository state is preserved by provider pause; export/commit important work before retention expiry. Local conversation history is stored on the desktop. Status is the last confirmed control-plane state; provider console is authoritative for billing and actual sandbox availability. No external object store, database, distributed queue, automatic merge coordination, multi-tenant auth, usage billing ledger, or remote HTTP preview proxy is implemented in this foundation.

## FreedomDRIVE reference acceptance

Confirm the actual repository owner/name and access. The reference in the supplied recording was FreedomOperations/freedomdrive; GitHub connector access has not been verified. Set ADAPTAI_ALLOWED_REPOS appropriately and supply authorized, least-privilege private-read credentials if required. Do not grant production credentials to the sandbox.

1. Open a new Cloud session, select FreedomDRIVE, approve provisioning, and observe Running.
2. Confirm Terminal pwd and git status show the isolated clone and adaptai branch. Use Files to inspect repository structure.
3. Configure OpenRouter and send: "Inspect this repository, identify one reproducible issue, propose a correction, and wait for approval before making changes." Enable Agent tools and approve only the intended read actions.
4. Approve relevant remote edits and run the appropriate repository tests. Review the actual output and Git diff. No automated push is performed.
5. Pause, resume, and verify the changed file and branch still exist. Create a second conversation and confirm its branch and filesystem are independent.
6. Preserve work before destroying or retention expiry. Confirm no active sandbox remains in provider console.

No live FreedomDRIVE checkout, paid sandbox provisioning or authenticated cloud acceptance test has been performed in the development environment. Run the included mock orchestration tests and this end-to-end acceptance sequence with your authorized environment.

## Hosted browser edition (live cloud)

The public static preview cannot provision a sandbox on its own. The control plane now serves the browser UI at its root URL, so browser commands are routed to the same authenticated backend as the desktop. Build the browser-enabled image from the repository root:

```sh
docker build -f cloud/Dockerfile.web -t adaptai-web .
```

Deploy one replica with the environment variables described above, durable storage at /app/data, and HTTPS/rate limiting at the reverse proxy. Restrict access to the gateway; the static root contains no credentials but the API bearer token controls the entire single-tenant workspace. Choose an approved GitHub repository and configure E2B spend limits before authorizing any provisioning. The E2B and optional GitHub credentials stay server-side. Do not embed them in source code or the container image.

Open that dedicated HTTPS URL, select **Cloud session → Configure gateway**, enter the same gateway URL and the **ADAPTAI_CONTROL_TOKEN**, and save. A successful authenticated health check is required before provisioning. In the public CDN preview, use **Open hosted workspace** to navigate to your gateway rather than entering the token there. The browser client deliberately restricts cloud credentials to its own origin and retains them only in memory. After a reload, reconnect to manage any existing sessions. Sessions may persist or incur charges after closing the browser; use Pause/Destroy and confirm in the E2B console.

The hosted UI routes cloud provisioning, file operations, shell commands, Git and lifecycle actions to the real backend. Local folders use browser-scoped permissions; local shell and Git still require desktop or cloud. Live OpenRouter agent actions in a running cloud session are individually approved. Browser navigation continues to use web frames, so websites with framing restrictions require a separate tab or native desktop. This deployment path requires a live acceptance test with authorized credentials and a real sandbox before production use.

## Unified cloud development and private app preview

The browser workspace now supports live OpenRouter tool calls on a running cloud project (enable Allow tools), with explicit approval before each file, Git, or shell action. The app preview uses a separate HTTPS origin per preview so project code cannot access the control-plane UI or tokens. E2B sandboxes use private public-traffic settings; the gateway attaches the E2B traffic credential server-side and never sends it to the browser.

Set these additional server environment variables for app previews:

- `ADAPTAI_APP_ORIGIN`: dedicated HTTPS URL of the AdaptAI gateway, e.g. https://work.example.com.
- `ADAPTAI_PREVIEW_DOMAIN`: dedicated wildcard DNS suffix, e.g. sandbox-preview.example.com. Route *.sandbox-preview.example.com to this same single control plane with valid wildcard TLS, preserving the Host header. Use a dedicated domain not shared with sensitive applications.
- `ADAPTAI_PREVIEW_PORTS`: comma-separated approved development ports, default 3000,4173,5173,8000,8080.

Run your development server on 0.0.0.0 and its approved port in the cloud environment. Open **Workbench → App preview**, enter that port, and select Open app. Preview tickets are single-use; the browser exchanges the ticket for a short-lived host-scoped HttpOnly cookie. Each preview expires after 30 minutes and is revoked on pause/destroy; a separate tab may be required if iframe cookies or the application's frame policy prevent embedding. Do not use the preview for production credentials. HTTP responses are proxied, including app assets and navigation; WebSocket hot reload is not yet implemented, so use Refresh or reopen the app after an edit. Preview grants are in memory and lost on gateway restart. Review reverse-proxy access logs to avoid retaining ticket query strings. This deployment requires a live private E2B acceptance test and DNS/TLS configuration.
