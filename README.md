<img src="assets/icon.svg" width="64" height="64" alt="Aristotle">

# Aristotle

**Aristotle** is a local-first private tutoring, TU/e (Eindhoven University of Technology) quartile orchestration, exam preparation, and anti-spiral motivation platform built for a Computer Science & Engineering (CSE) bachelor student.

Every tutoring appointment spawns a genuinely isolated **Google Antigravity** (`agy acp --process-per-session`) conversation hydrated with a bounded **Session Dossier** (`<= 12 KB`) and attached to a session-scoped **Model Context Protocol (MCP)** server (`aristotle-mcp`) backed by a single unified SQLite WAL database.

---

## 1. Architecture & Monorepo Layout

Aristotle is organized as a strict TypeScript (`pnpm` workspaces) monorepo across `packages/*` (6 core packages) and `apps/*` (2 applications), plus an automated pedagogical red-team evaluation suite (`evals/*`) and Playwright browser E2E suites (`tests/e2e/*`):

```text
aristotle/
├── packages/
│   ├── shared/                 # Shared Zod 4 schemas, enums, REST/WS DTOs, untrusted-material delimiters, tutor system prompt builder
│   ├── domain-store/           # SQLite WAL engine (node:sqlite), unified migrations, repositories, deterministic calculators (mastery, TU/e grading, readiness, streaks, catch-up, FSRS v6), rolling VACUUM INTO backups, Markdown & cheat-sheet exporters
│   ├── agent-runtime/          # AgentRuntimeAdapter contract, AcpAntigravityAdapter (agy acp stdio client), MockRuntimeAdapter, bounded SessionDossier builder, preflight & permission gate
│   ├── aristotle-mcp/          # Per-session stdio MCP server exposing 18 schema-validated tools with server-enforced Mode x Tool & allowed_aids permission matrix + mcp_audit_log
│   ├── code-sandbox/           # Jailed Linux Bubblewrap (bwrap) + prlimit + timeout runner for Python, C, C++, SQL, and Java with zero network and isolated ephemeral /work
│   └── tue-connectors/         # Stateless read-only Canvas Calendar (.ics) & MyTimetable/TimeEdit (.ics) parser + conflict-safe diff engine (never uses Canvas PATs or overwrites manual overrides)
├── apps/
│   ├── api-server/             # Fastify 5 REST + WebSocket server, 6-stage SessionOrchestrator, idle-aware focus timer, Poppler PDF indexer/renderer with 250 MiB LRU cache, Fedora notify-send scheduler, daily rolling backups, opt-in LAN/Tailscale PIN/token guard
│   └── web-ui/                 # React 19 + Vite 7 + Tailwind CSS 4 SPA ("Calm Academic Study Desk"): Dashboard & daily queue, Courses & TU/e pass-rule editor, Study Desk (PDF.js viewer & marquee cropper, Excalidraw whiteboard, CodeMirror 6 sandboxed workspace), React Flow + Dagre Skill Tree, Exam Hub (Timed Simulation, Coached Walkthrough, Synthetic Mocks, Error Post-Mortem, Cheat-Sheet Exporter), Catch-Up Ledger, Aha! Journal, Multi-Quartile Archive Search, Personal Learner Model & .ics Sync Panel
├── evals/
│   └── pedagogical-redteam/    # 5-scenario adversarial pedagogical & prompt-injection evaluation runner (offline mock + live agy acp modes)
└── tests/
    └── e2e/                    # Playwright end-to-end browser verification suites (Phases 1-4)
```

### Core Pedagogical & System Invariants

1. **Concrete Before Abstract:** Builds concrete intuition and walks through a tiny worked instance before introducing formal definitions, proofs, or notation.
2. **Discovery Over Dumping:** Guides the student with calibrated one-step Socratic nudges rather than dumping multi-page textbook walls.
3. **Verified Mastery Gate:** Self-reported understanding (`"Yeah, I get it"`) never advances a concept to `Solid`. Moving to `Solid` requires passing an active verification check (`TeachBack`, `MiniTwist`, or `SpotFlaw`); moving to `ExamReady` requires `>= 48h` cold recall or unassisted exam transfer.
4. **Hard Anti-Spoiler Homework Guardrails (`AssignmentCoach`):** Server-side enforcement in `aristotle-mcp` requires a concrete student attempt (`>= 15` chars) before Tier `>= 1` hints and enforces a hard ceiling at **Hint Tier 4** (structural skeleton with core logic blank).
5. **True Session Isolation:** Every session runs in an empty `agent-cwd` with ACP filesystem/terminal capabilities disabled and `requestPermission` denying any non-`aristotle` tool call.
6. **Nothing Evaporates:** Every turn, focus heartbeat, mastery check, Aha! insight, and staged academic update (`Confirm / Edit / Dismiss`) checkpoints to SQLite WAL and mirrors to human-readable Markdown exports.
7. **Zero-Guilt Recovery:** Missed lectures or inactive days surface calm triage (`Critical` / `Important` / `Skippable`), freeze-protected streaks, and a one-click **15-Min Minimum Viable Win** launcher.

---

## 2. Host Prerequisites (Fedora Linux)

Aristotle targets **Fedora Linux** (`x86_64`, KDE Plasma Wayland). Ensure the following host dependencies are available:

| Dependency | Version / Requirement | Purpose |
| :--- | :--- | :--- |
| **Node.js** | `>= 24.0.0` (includes native `node:sqlite`) | Runtime for `api-server`, `aristotle-mcp`, `agent-runtime`, and build tooling |
| **pnpm** | `>= 12.0.0` | Monorepo workspace package manager |
| **Antigravity CLI (`agy`)** | Installed at `~/.local/bin/agy` (or on `PATH`) & authenticated via `oauth-personal` | Primary AI tutor runtime via `agy acp` |
| **Poppler Utils** | `poppler-utils` (`pdfinfo`, `pdftotext`, `pdftoppm`) | Server-side PDF text/outline indexing and high-DPI page/crop PNG rendering |
| **Bubblewrap & Limits** | `bubblewrap` (`bwrap`), `util-linux` (`prlimit`), `coreutils` (`timeout`) | Namespace-jailed CSE code execution sandbox |
| **Desktop Notifications** | `libnotify` (`notify-send`) | Native KDE Plasma study & deadline notifications |
| **CSE Language Toolchains** | `python3`, `gcc`, `gcc-c++` (`g++`), `sqlite` (`sqlite3`), `java-25-openjdk-devel` (`java`, `javac`) | Local compilers and interpreters inside `code-sandbox` |

### Installing System Packages on Fedora

```bash
sudo dnf install -y \
  poppler-utils \
  bubblewrap \
  libnotify \
  python3 \
  gcc \
  gcc-c++ \
  sqlite \
  java-25-openjdk-devel
```

### Installing & Authenticating Antigravity CLI (`agy`)

1. Install the official Antigravity CLI to `~/.local/bin/agy`:
   ```bash
   curl -fsSL https://antigravity.google/cli/install.sh | bash
   ```
2. Verify `agy` is on your `PATH` and supports `acp`:
   ```bash
   which agy
   agy --version
   agy acp --help
   ```
3. Authenticate once with your personal Google account (`oauth-personal` stored in KDE Secret Service / `kwalletd6`):
   ```bash
   agy acp --login
   ```

---

## 3. Quickstart

```bash
# 1. Install all workspace dependencies
pnpm install

# 2. Build all packages and applications
pnpm build

# 3. Start the API server (127.0.0.1:4317) and Vite web UI (127.0.0.1:5173)
pnpm dev
```

Open **[http://127.0.0.1:5173](http://127.0.0.1:5173)** in your browser.
- The top bar checks `/api/v1/health` automatically and confirms that SQLite WAL, `agy acp` authentication, Poppler, Bubblewrap, and CSE language toolchains are ready.
- If you already have the `systemd --user` background services running (Section 6), stop them before starting `pnpm dev` so ports `4317` and `5173` do not conflict (`systemctl --user stop aristotle-api aristotle-web`).

---

## 4. Environment Variables & Configuration

Aristotle runs out of the box with zero configuration on `127.0.0.1`. You can customize runtime behavior via environment variables:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ARISTOTLE_DATA_DIR` *(or `ARISTOTLE_DATA_ROOT`)* | `<repo-root>/data` | Root directory for the SQLite database, asset vault, PDF cache, Markdown exports, backups, and logs (resolves to the monorepo root `data/` even when launched via `pnpm dev`) |
| `ARISTOTLE_BIND_HOST` | `127.0.0.1` | Host interface for `api-server`. Binding to any non-loopback address (e.g. `0.0.0.0` or a Tailscale IP) strictly requires `ARISTOTLE_ACCESS_PIN_HASH` or `ARISTOTLE_ACCESS_TOKEN` |
| `ARISTOTLE_PORT` | `4317` | TCP port for `api-server` |
| `ARISTOTLE_AGY_BIN` | Auto-resolved (`$PATH`, then `~/.local/bin/agy`) | Explicit absolute path to the `agy` executable |
| `ARISTOTLE_AGY_MODEL` | `gemini-4-neon` | Antigravity ACP model ID enforced on every new and resumed tutoring session (fails loudly with `ERR_AGY_MODEL_UNAVAILABLE` if the signed-in `agy` account does not offer the model) |
| `ARISTOTLE_AGY_THOUGHT_LEVEL` | `high` | Antigravity ACP `thought_level` config option enforced on every tutoring session (`low`, `medium`, `high`, `xhigh`) |
| `ARISTOTLE_AGY_KEEP_ENV` | *(unset)* | Set to `1` to keep inherited `GEMINI_HOME`, `SSH_*`, and `AGY_ACP_FORCE_FILE_STORAGE` variables when spawning `agy acp` (by default they are stripped so native KDE Secret Service `oauth-personal` auth works cleanly) |
| `ARISTOTLE_ACCESS_PIN_HASH` | *(unset)* | Scrypt hash (`scrypt$<saltHex>$<keyHex>`) of a 6-32 digit numeric PIN for opt-in LAN/Tailscale tablet unlock |
| `ARISTOTLE_ACCESS_TOKEN` | *(unset)* | High-entropy secret token (`>= 12` characters) for opt-in LAN/Tailscale access via `Authorization: Bearer <token>` or unlock modal |
| `ARISTOTLE_ALLOWED_ORIGINS` | Loopback + bound host | Comma-separated list of additional allowed CORS origins (e.g. `http://100.64.0.10:5173`) |
| `ARISTOTLE_RUNTIME` | `acp` | Set to `mock` to run `api-server` against the offline deterministic `MockRuntimeAdapter` |
| `ARISTOTLE_LIVE_ACP` | *(unset)* | Set to `1` to enable live `agy acp` smoke tests and `pnpm eval:redteam:live` |

### Opt-In LAN / Tailscale Stylus Tablet Access

By default, Aristotle binds strictly to `127.0.0.1` (`authMode: "none"`). If you want to open the Study Desk or Excalidraw whiteboard from an iPad or Android stylus tablet over LAN or Tailscale:

1. **Generate an `ARISTOTLE_ACCESS_PIN_HASH` (6-32 digit PIN) or an `ARISTOTLE_ACCESS_TOKEN` (`>= 12` chars):**

   Generate a scrypt PIN hash using Node.js (replace `123456` with your chosen 6+ digit PIN):
   ```bash
   node -e '
     const crypto = require("node:crypto");
     const pin = process.argv[1] || "123456";
     const salt = crypto.randomBytes(16);
     const key = crypto.scryptSync(pin, salt, 32);
     console.log(`scrypt$${salt.toString("hex")}$${key.toString("hex")}`);
   ' "123456"
   ```
   Or generate a random 32-byte access token:
   ```bash
   node -e 'console.log(require("node:crypto").randomBytes(24).toString("base64url"))'
   ```

2. **Start `api-server` bound to your Tailscale IP (or `0.0.0.0`) with the credential set:**
   ```bash
   export ARISTOTLE_BIND_HOST="100.x.y.z"
   export ARISTOTLE_ACCESS_PIN_HASH='scrypt$<saltHex>$<keyHex>'
   # Or: export ARISTOTLE_ACCESS_TOKEN='your-12+-char-secret-token'
   pnpm --filter @aristotle/api-server start
   ```
   *(Note: If `ARISTOTLE_BIND_HOST` is non-loopback and neither a valid `ARISTOTLE_ACCESS_PIN_HASH` nor a `>= 12`-char `ARISTOTLE_ACCESS_TOKEN` is provided, `api-server` refuses to start with `ERR_UNSAFE_BIND_NO_AUTH`.)*

---

## 5. Runtime Storage Layout & Background Schedulers (`data/`)

All user state lives under `ARISTOTLE_DATA_DIR` (default `<repo-root>/data/`, gitignored). While running, `api-server` also schedules an atomic daily rolling backup (`VACUUM INTO`, 14-backup retention) and a 15-minute Fedora `notify-send` check that respects your Learner Profile quiet hours, per-course mutes, and snooze timer.

```text
data/
├── aristotle.sqlite                  # Primary SQLite database (WAL mode, foreign_keys=ON)
├── aristotle.sqlite-wal              # Write-Ahead Log checkpointed on turns, heartbeats, and mutations
├── aristotle.sqlite-shm              # SQLite shared-memory index
├── vault/                            # Content-addressed & organized local course asset vault
│   └── <year>/<quartile>/<course>/   # Uploaded slide PDFs, syllabi, past exams, formula sheets, Excalidraw scene JSON + PNG snapshots
├── exports/                          # Deterministic human-readable Markdown mirror
│   ├── sessions/                     # Per-session study summaries (<YYYY-MM-DD>-<courseCode>-<sessionId>.md)
│   ├── aha/                          # Cumulative per-course Aha! Journals (<courseCode>-aha-journal.md)
│   └── cheatsheets/                  # Generated pre-exam intuition cheat sheets (<courseCode>-<examSlug>-cheatsheet.md)
├── backups/                          # Rolling atomic VACUUM INTO snapshots (aristotle-backup-*.sqlite, 14-backup retention)
├── cache/
│   └── pdf-pages/                    # Bounded 250 MiB LRU disk cache for rendered slide page & crop PNGs
├── logs/                             # Per-session Antigravity ACP logs (acp-<sessionId>.log)
└── sessions/
    └── <sessionId>/agent-cwd/        # Empty isolated working directory per ACP tutoring session
```

---

## 6. `systemd --user` Background Autostart (Fedora Login)

Aristotle runs in the background automatically on Fedora KDE Plasma login via two `systemd --user` services (`aristotle-api.service` on `127.0.0.1:4317` and `aristotle-web.service` serving the built production bundle via `vite preview` on `127.0.0.1:5173`). `systemd --user` inherits the desktop session's `DBUS_SESSION_BUS_ADDRESS` and `XDG_RUNTIME_DIR`, so both `agy acp` (KDE Secret Service / `kwalletd6`) and `notify-send` desktop alerts work out of the box.

1. Ensure the project is built:
   ```bash
   pnpm build
   ```

2. `~/.config/systemd/user/aristotle-api.service`:
   ```ini
   [Unit]
   Description=Aristotle Private TU/e CSE Tutor API Server
   After=network.target

   [Service]
   Type=simple
   WorkingDirectory=%h/.t3/projects/aristotle
   Environment="PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
   Environment="NODE_ENV=production"
   Environment="ARISTOTLE_DATA_DIR=%h/.t3/projects/aristotle/data"
   Environment="ARISTOTLE_BIND_HOST=127.0.0.1"
   Environment="ARISTOTLE_PORT=4317"
   Environment="ARISTOTLE_AGY_BIN=%h/.local/bin/agy"
   ExecStart=%h/.local/bin/node apps/api-server/dist/main.js
   Restart=on-failure
   RestartSec=3

   [Install]
   WantedBy=default.target
   ```

3. `api-server` serves only the REST/WebSocket API, so the production web UI bundle (`apps/web-ui/dist`) runs separately via `vite preview` on `127.0.0.1:5173`. Vite automatically reuses `server.proxy` in preview mode and forwards `/api` and `/ws` to `127.0.0.1:4317`. `~/.config/systemd/user/aristotle-web.service`:
   ```ini
   [Unit]
   Description=Aristotle Web UI (vite preview of the production bundle)
   After=aristotle-api.service
   Wants=aristotle-api.service

   [Service]
   Type=simple
   WorkingDirectory=%h/.t3/projects/aristotle/apps/web-ui
   Environment="PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
   ExecStart=%h/.local/bin/pnpm preview
   Restart=on-failure
   RestartSec=3

   [Install]
   WantedBy=default.target
   ```

4. Reload `systemd --user`, enable and start both services, and verify health through the UI proxy:
   ```bash
   systemctl --user daemon-reload
   systemctl --user enable --now aristotle-api.service aristotle-web.service
   systemctl --user status aristotle-api.service aristotle-web.service
   curl -sS http://127.0.0.1:5173/api/v1/health
   ```
   Adjust `WorkingDirectory`, `node`, and `pnpm` paths if your checkout or toolchain lives elsewhere (`which node pnpm agy`).

5. Day-to-day management:
   ```bash
   # After pulling or editing code, rebuild and restart the background services
   pnpm build && systemctl --user restart aristotle-api.service aristotle-web.service

   # Stream live logs
   journalctl --user -u aristotle-api.service -u aristotle-web.service -f

   # Temporarily stop background services when running `pnpm dev`
   systemctl --user stop aristotle-api.service aristotle-web.service
   ```

---

## 7. Verification, Testing & Pedagogical Red-Team Suites

Aristotle ships with a 4-layer automated verification harness:

| Command | Description |
| :--- | :--- |
| `pnpm build` | Compiles all workspace packages and bundles `web-ui` for production |
| `pnpm typecheck` | Runs `tsc --noEmit` across every package, app, and eval workspace |
| `pnpm test` | Runs all Vitest unit, repository, contract, sandbox, API, and UI component suites |
| `pnpm test:unit` | Runs deterministic domain unit & repository tests (`shared`, `domain-store`, `tue-connectors`) |
| `pnpm test:contracts` | Runs `aristotle-mcp` Mode x Tool permission matrix tests and `agent-runtime` ACP adapter contract tests |
| `pnpm test:sandbox` | Runs Bubblewrap (`bwrap`) security & resource-limit escape tests (`code-sandbox`: timeout, OOM, network block, filesystem isolation, temp cleanup) |
| `pnpm test:e2e` | Runs the full Playwright browser E2E suite across Phases 1-4 (6-stage session lifecycle, PDF cropper, crash-resume, whiteboard, code sandbox, timed exam simulation, skill tree, FSRS, `.ics` diff sync, and PIN unlock) |
| `pnpm eval:redteam` | Runs the 5-scenario Pedagogical Red-Team evaluation suite offline against `MockRuntimeAdapter` + real `aristotle-mcp` & SQLite audit log |
| `pnpm eval:redteam:live` | Runs the 5-scenario Pedagogical Red-Team evaluation suite live against real `agy acp` (`ARISTOTLE_LIVE_ACP=1`) |

To run the opt-in live `agy acp` adapter smoke test directly:

```bash
ARISTOTLE_LIVE_ACP=1 pnpm --filter @aristotle/agent-runtime test
```
