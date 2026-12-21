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
- **AI:** Open Settings and enter an OpenAI-compatible API base URL, model identifier and (if required) API key. Hosted HTTPS services and local HTTP services on localhost are supported. The default is the OpenAI API with `gpt-4.1-mini`; a valid key/provider account is needed to use it. Local options can include compatible Ollama or LM Studio endpoints (choose a model supporting the intended features). API use is subject to the selected provider's terms and billing.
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

The tests cover filesystem navigation, exclusive creation, containment and escaping links, and URL validation. The smoke test exercises renderer startup, IPC, and native browser creation. The GitHub Actions workflow builds packages for all three desktop operating systems and uploads them as run artifacts. This initial implementation has not been packaged or visually verified on every target OS.

## Source layout

- `src/main.cjs`: Electron main process, desktop services, provider client, browser and approval dialogs.
- `src/core.cjs`: filesystem, Git, shell and URL utilities.
- `src/preload.cjs`: narrowly scoped IPC bridge.
- `src/index.html`, `src/styles.css`, `src/renderer.js`: desktop interface.
- `test/core.test.cjs`: built-in Node tests.
