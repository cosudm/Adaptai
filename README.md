# AdaptAI Desktop

A local-first, cross-platform AI development workspace. AdaptAI brings a configurable AI assistant, local projects, file editing, shell commands, Git operations and an embedded Chromium browser together in an original navy-and-teal interface.

## Quick start

Requirements: Node.js 24 LTS (or a compatible current Node release), npm, and Git. The Electron download requires internet access on first install.

```sh
git clone https://github.com/cosudm/Adaptai.git
cd Adaptai
npm install
npm run check
npm start
```

The desktop app opens directly; there is no separate web server or login required.

## Core workflows

- **Projects and chats:** Open a local directory, pin, rename, reveal or remove it from the workspace. Conversations are associated with projects and can be searched, archived, renamed or deleted. Conversations and preferences persist on the computer.
- **AI gateway:** OpenRouter is the default for new installations. Existing gateway settings are retained. In Settings select **Use OpenRouter**, then enter a key from https://openrouter.ai/keys and save. Other OpenAI-compatible HTTPS and localhost HTTP services remain supported. API use is subject to the configured gateway's terms and billing.
- **OpenRouter model discovery:** Click the model label in the composer for a searchable live catalog. Filter for zero advertised text rates or tool calling, see context size and input/output rates, select a primary model or manually enter a compatible model ID. The app refreshes the catalog at startup and on demand, with a short in-memory cache.
- **Conversation routing:** Select a primary model, up to three explicitly chosen fallback models in priority order, and an upstream endpoint discovered for the primary model. Automatic provider routing is the default; a chosen provider can be preferred or strictly restricted across the fallback chain. Model and endpoint choices persist in each conversation; only new chats use the global default. OpenRouter performs model failover on the server. Agent requests require tool-compatible routing; known incompatible models are blocked before submission.
- **Usage & cost:** Every returned completion records the actual served model and provider when reported, input/output/total tokens, and API-reported OpenRouter cost. Click Usage to view conversation and workspace totals and request details. Unknown/unreported usage is distinct from zero. Deleted conversations remove their local usage records. Failed requests may still incur costs not reflected locally. The free-model filter is a catalog filter (not a budget limit); costs and fallback pricing may vary. Use OpenRouter account limits and Activity for authoritative billing.
- **Agent mode:** Enable Agent tools in the composer to permit the model to request project directory listing, reading/writing text files, Git status and shell execution. Each action requires approval in a native dialog. Arguments and results are shown in the conversation. Tool calls are bounded to six response cycles per submitted message. File content and approved tool results are sent to the configured provider. Manual File context attaches the active editor file explicitly.
- **Browser:** Navigate HTTP(S) pages, search, open many native Chromium tabs, switch tabs, go back/forward, reload, stop loading, and open the current page in the system browser. Cookies and site storage persist in a separate browser session. The browser is isolated from the privileged application renderer.
- **Files:** Browse and search project-relative files, expand directories, create files/folders, open multiple editor tabs, save changes, and attach text to AI chat. Text files up to 2 MB are supported; binary files and common build directories are omitted. Existing files are checked for external changes before saving.
- **Terminal:** Run actual local shell commands in the selected project directory, stream stdout/stderr, send input to a running process, stop it, clear output and revisit command history. Uses cmd.exe on Windows and the default shell on macOS/Linux. Each submitted command starts a new subprocess; this is a command runner, not a full PTY terminal emulator. Interactive full-screen TUIs are not supported.
- **Changes:** View Git status and staged/unstaged tracked diffs; initialize a repository, create/switch branches, stage, unstage, and commit. Review with AI attaches the current tracked diff to the next prompt; untracked files can be attached directly. Git must be installed locally.
- **Appearance:** Midnight and Daylight themes.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| Ctrl/Cmd+O | Open project |
| Ctrl/Cmd+Shift+N | New conversation |
| Ctrl/Cmd+S | Save current editor file |
| Ctrl/Cmd+L | Focus browser address |
| Enter | Send conversation message |
| Shift+Enter | Insert newline in conversation |
| Up/Down in terminal input | Command history |

## Build desktop packages

```sh
npm run pack   # unpacked app for current platform in release/
npm run dist   # installer/distribution packages for current platform
```

Windows: NSIS installer and portable executable. macOS: DMG and ZIP. Linux: AppImage and portable tar.gz archive. Build for each platform on that platform; signing/notarization and distribution credentials are not included. Unsigned builds may trigger OS security prompts.

## Security model

- The UI uses context isolation, sandboxing, CSP, and a narrow IPC bridge. Remote pages run in separate sandboxed WebContentsViews without Node or preload access.
- Project filesystem reads and writes resolve canonical paths and reject paths outside selected roots, including escaping symlinks. A path is not a security sandbox for shell commands: approved commands run with the current OS user's privileges and may access other files. Only approve actions you understand.
- API keys are kept in the main process and encrypted with Electron safeStorage if a secure platform backend is available; otherwise new keys remain in process memory. Changing the base URL clears the previous key to avoid sending it to a different service.
- Embedded page permissions and downloads are denied by default. Browser redirects are restricted to HTTP(S). Popup links open as independent tabs; site flows relying on a separate window opener, DRM or browser extensions may require the system browser.
- Chat history is retained locally in browser storage and is **not encrypted**. Do not attach sensitive project content unless the provider is authorized to receive it.
- The assistant is an independent configurable implementation, not an integrated ChatGPT/Codex subscription. No proprietary interface or assets are copied.

## Verification

```sh
npm run check
npm run smoke   # requires a graphical desktop (or Xvfb on Linux)
```

The tests cover filesystem navigation, exclusive creation, containment, escaping links, URL validation, OpenRouter catalog normalization, fallback/provider routing, tool compatibility, cached discovery, and usage accounting. The smoke test exercises renderer startup, IPC, and native browser creation. The GitHub Actions workflow builds packages for all three desktop operating systems and uploads them as run artifacts. This initial implementation has not been packaged or visually verified on every target OS.

## Source layout

- `src/main.cjs`: Electron main process, desktop services, provider client, browser and approval dialogs.
- `src/core.cjs`: filesystem, Git, shell and URL utilities.
- `src/router.cjs`: OpenRouter discovery, routing and API-reported usage normalization.
- `src/preload.cjs`: narrowly scoped IPC bridge.
- `src/index.html`, `src/styles.css`, `src/renderer.js`: desktop interface.
- `test/core.test.cjs`, `test/router.test.cjs`: built-in Node tests.


## Cloud execution (AdaptAI 0.3)

Local projects still work directly on the computer. Click **Cloud session** to create a separate conversation-scoped Linux workspace. The desktop routes file editing, Git status and commits, remote shell jobs, and approved AI tool actions to that workspace. Each cloud conversation receives a distinct checkout branch (`adaptai/<conversation UUID>`) and sandbox. Local and cloud sessions coexist; this first version does not automatically synchronize your local filesystem with the cloud checkout.

See [cloud deployment and FreedomDRIVE acceptance guide](cloud/README.md) for setup, security boundaries, retention, lifecycle behavior, and verification instructions. This phase is a single-tenant control plane with a durable disk session registry and an E2B adapter, not a production multi-tenant hosted service. No E2B account, cloud service, credentials, or FreedomDRIVE checkout is provisioned by the source alone.
