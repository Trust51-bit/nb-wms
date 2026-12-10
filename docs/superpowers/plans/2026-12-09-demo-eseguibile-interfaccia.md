# Eseguibile demo con interfaccia grafica · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A double-clickable NB WMS executable (Windows, macOS, Linux) that creates a populated demo database, starts the server on 127.0.0.1 and opens a polished Italian web interface covering every M1 function.

**Architecture:**
- **Browser access.** Human login with a cookie session is added to the existing Fastify server; the same routes accept a session or a token. New read endpoints feed the UI. Every write still goes through `executeCommand`.
- **Interface.** The UI is a React + Vite SPA in `apps/web`, served by the same server (same origin).
- **Executable.** `apps/desktop` bundles server and UI with esbuild into a Node Single Executable Application (SEA), built and smoke-tested in GitHub Actions on all three systems.

**Tech Stack:**
- Already in the repo: Node 26.15, TypeScript 6, Fastify 5, Zod 4, Kysely on `node:sqlite`, Vitest 4, Biome 2.
- New: React 19, Vite, esbuild, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-demo-eseguibile-interfaccia-design.md` (read it first; its "Scelte di dettaglio" section is binding).

## Global Constraints

- **Languages.** User-facing text is Italian, centralized in `apps/web/src/testi.ts`. Code and comments are English.
- **Dependencies.**
  - New dependencies are only `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `esbuild`, `@playwright/test` (+ `@types/react`, `@types/react-dom`). Each one gets an entry in `docs/DECISIONS.md` (E-04).
  - No UI kit, no CSS framework, no router library, no native addons.
- **Writes.** Stock and master data are written only through `executeCommand`. The only declared exception is the demo seed inserting `UNITA_PRODOTTO` rows (spec §7).
- **Network.** Listen only on `127.0.0.1`. Demo port 8420, or the first free port above it.
- **Passwords and sessions.**
  - Passwords use `scrypt` from `node:crypto` (N=16384, r=8, p=1, 32-byte salt, 64-byte key), stored as `scrypt$<saltB64>$<keyB64>`, compared with `timingSafeEqual`.
  - Session token: 32 random bytes in base64url, stored as a SHA-256 hex digest. Cookie `nbwms_sessione`, `HttpOnly; SameSite=Strict; Path=/`. Lifetime 8 h, sliding (renewed on use, at most once per minute).
- **Login lockout.** 5 consecutive failures lock the user for 30 s, using the existing columns `UTENTE.tentativi_falliti` and `UTENTE.bloccato_fino`.
- **Demo users** exist only in a demo database, and all use password `demo`:

  | User | Role |
  |---|---|
  | `admin` | amministratore |
  | `magazzino` | tecnico_magazzino |
  | `logistica` | logistica |
  | `consulta` | consultazione |

  The login identifier is `UTENTE.email`, holding `admin@demo.nbwms` and so on. The UI accepts the short name and appends `@demo.nbwms` when no `@` is typed.
- **Response format.** Every new endpoint uses the existing envelope and error codes. Messages are Italian.
- **Quality gate.** `npm run typecheck && npm run lint && npm test` is green before every commit. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage only your own files (no `git add -A`).
- **UI resolution.** Minimum 1280×720, usable down to 1024 px. Light and dark themes. AA contrast. Visible focus. Every action is reachable by keyboard.

## Review Focus

1. **Session expired or server restarted while the UI is open.** The next call gets 401. The UI returns to the login screen with "Sessione scaduta, accedi di nuovo" and keeps no stale data on screen. → Task 5 test `redirects to login on 401`.
2. **Double click or double Enter on an action.** Exactly one effect: the panel disables submit while pending and reuses the same Idempotency-Key for a retry. → Task 6 test `submits once with a stable idempotency key`.
3. **Demo started twice, or a second copy already running.** The second instance opens the browser on the running one and exits 0. It never starts a second writer on the same database. → Task 3 test `second demo instance reuses the running one`.
4. **Executable location not writable** (zip opened inside a read-only folder, or the macOS translocation path). The data folder falls back to the user data directory and the path is printed. → Task 3 test `falls back to user data dir when exe dir is read-only`.
5. **Login brute force or unknown user.** Same message and similar timing for an unknown user and a wrong password; 30 s lockout after 5 failures. → Task 1 tests `unknown user and wrong password are indistinguishable` and `locks after 5 failures`.

---

### Task 1: Human login and sessions

**Files:**
- Create: `packages/db/src/migrations/0011_sessioni.ts` (register it in `migrations/index.ts`; regenerate `schema.generated.ts` with the existing `gen-types` script)
- Create: `apps/server/src/passwords.ts`, `apps/server/src/sessions.ts`, `apps/server/src/routes/session.ts`
- Modify:
  - `apps/server/src/auth.ts`: `requireScope` becomes role-aware, `authenticateRequest` is added;
  - `apps/server/src/app.ts`: auth hook and origin guard;
  - `packages/shared/src/permissions.ts`: `ADMIN_READ`.
- Test: `apps/server/test/session.test.ts`, `apps/server/test/passwords.test.ts`

**Interfaces:**
- Produces:
  - `hashPassword(plain: string): Promise<string>`
  - `verifyPassword(plain: string, stored: string): Promise<boolean>`: `false` for `'!'` or a malformed value.
  - `createSession(db, userId: number, now?: Date): Promise<{ token: string; scadeIl: string }>`
  - `resolveSession(db, token: string, now?: Date): Promise<Actor | null>`: returns `{kind:'utente', userId, role}` and slides the expiry.
  - `revokeSession(db, token: string): Promise<void>`
  - `authenticateRequest(db, headers): Promise<Actor>`: Bearer token first, otherwise the `nbwms_sessione` cookie, otherwise NON_AUTENTICATO.
  - Routes:
    - `POST /api/v1/sessione` with body `{utente: string, password: string}` → `{ok:true, dati:{utente:{id, nome, cognome, email, ruolo}}}` and a Set-Cookie. No auth needed, but the origin guard applies.
    - `GET /api/v1/sessione` → the same `dati`, or 401.
    - `DELETE /api/v1/sessione` → revokes the session and clears the cookie.
  - Table `SESSIONE`: `id_sessione INTEGER PK`, `hash_token TEXT UNIQUE NOT NULL`, `id_utente INTEGER NOT NULL REFERENCES UTENTE`, `creato_il TEXT NOT NULL`, `scade_il TEXT NOT NULL`, `revocato_il TEXT`.
  - `requireScope(actor, scope)`:
    - integration tokens: unchanged;
    - users: `wms:read` → any role; `wms:admin` → only `amministratore`; other scopes → allowed when the role holds at least one command with that scope in `COMMAND_PERMISSIONS`.
  - Origin guard: a request whose `Origin` equals `http://<Host header>` is always allowed; other origins only when in `allowedOrigins`. Requests without `Origin` are unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `passwords.test.ts`:
    - `hashes and verifies`
    - `rejects wrong password`
    - `rejects unusable '!' hash`
    - `two hashes of same password differ`
  - `session.test.ts` (buildApp + a test db with a user created via `hashPassword`):
    - `logs in and reads /sessione with the cookie`
    - `cookie is HttpOnly SameSite=Strict Path=/`
    - `unknown user and wrong password are indistinguishable`: same status 401 and the same message `Utente o password non validi.`
    - `locks after 5 failures`: the 6th attempt with the correct password → 429 with `Troppi tentativi, riprova tra 30 secondi.`; at +31 s (injected clock) it succeeds and the counter resets.
    - `logout revokes`: after DELETE the old cookie gets 401.
    - `expired session is 401`: +8 h 1 min.
    - `consultazione cannot run MoveStock`: 403.
    - `tecnico_magazzino can run MoveStock`
    - `session cookie with foreign Origin is 403`: `Origin: http://evil.example`.
    - `same-host Origin is accepted on 127.0.0.1 and localhost`
    - `bearer tokens still work unchanged`
    - `inactive user cannot log in`
- [ ] **Step 2:** Run `npx vitest run apps/server/test/session.test.ts apps/server/test/passwords.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the migration, then the modules, then wire the routes.
  - Login reads the user by email (lowercased, trimmed). It checks `attivo`, then `bloccato_fino > now` → 429, then the password.
  - On failure: increment `tentativi_falliti`; at 5, set `bloccato_fino = now + 30 s` and reset the counter. On success: reset both.
  - For an unknown user, still run `verifyPassword` against a fixed dummy hash, so timing matches a wrong password.
  - Write an audit event for each login (`ACCESSO`, `ACCESSO_FALLITO`) through the existing audit helper, if one exists outside `executeCommand`; otherwise skip it and note it.
  - Add the rate-limit error code `TROPPI_TENTATIVI` (HTTP 429) to `ERROR_CODES` and to the status mapping.
- [ ] **Step 4:** Run the full gate. Expected: all green.
- [ ] **Step 5:** Commit `feat(server): human login with cookie sessions and role-based access`.

### Task 2: Read endpoints for the interface, and token API

**Files:**
- Create: `apps/server/src/routes/dashboard.ts`, `apps/server/src/routes/master-data-read.ts`, `apps/server/src/routes/system.ts`; read queries in `packages/domain/src/queries/` (one file per area: `dashboard.ts`, `master-data.ts`, `anomalies.ts`, `system.ts`).
- Modify:
  - `apps/server/src/routes/read.ts` and its query module: movement filters, stock search;
  - `apps/server/src/routes/openapi.ts`: document every new path;
  - `docs/api/CRM.md`: a short section listing the new reads.
- Test: `apps/server/test/ui-reads.test.ts`

**Interfaces:**
- Consumes: `authenticateRequest` and `requireScope` (Task 1).
- Produces (every list uses keyset pagination: `limite` default 50, max 500, and `dopo` as an opaque cursor; the answer is `{elementi:[…], prossimo: string|null}`):
  - `GET /api/v1/cruscotto` → `{articoli_a_stock, pezzi_disponibili, pezzi_riservati, pezzi_bloccati, pezzi_in_controllo, anomalie_aperte, avvisi_crm_in_coda, avvisi_crm_in_errore, ultimi_movimenti: Movimento[10], riserve_scoperte: {id_articolo, codice, descrizione, id_sede, libera}[]}`
  - `GET /api/v1/anagrafiche/articoli?cerca=` (matches codice or descrizione case-insensitively, NFC)
  - `GET /api/v1/anagrafiche/sedi`, `…/clienti?cerca=`, `…/fornitori?cerca=`, `…/ordini?stato=&cerca=`, `…/ordini/:id` (header plus righe with article codice and descrizione)
  - `GET /api/v1/anomalie?stato=aperta|chiusa&tipo=`
  - `GET /api/v1/sistema` → `{versione, avvio_il, outbox:{in_coda, in_errore, ultimo_errore}, database:{percorso}|null}`. `percorso` is only present for `amministratore` or an `wms:admin` token.
  - `GET /api/v1/movimenti` gains `id_articolo`, `id_ubicazione`, `causale`, `dal` and `al` (ISO dates, inclusive).
  - `GET /api/v1/giacenze` gains `cerca`, matching article codice or descrizione.
  - `GET /api/v1/token`, `POST /api/v1/token` with body `{nome, ambiti, scade_il?}` → `{id, token}` (shown once), `POST /api/v1/token/:id/revoca`. All require `wms:admin`. They reuse `createToken`, `revokeToken`, `listTokens` and `ensureTechnicalUser` from `auth.ts` and get the same validation as the CLI.
  - All read scopes: `wms:read`, except tokens and `sistema.percorso` as stated above.

- [ ] **Step 1: Write the failing tests** in `ui-reads.test.ts`. Seed with the existing `test/fixtures.ts` helpers and commands.
  - `dashboard counts match giacenze`
  - `riserve_scoperte lists negative libera`
  - `master data lists paginate with cursor`
  - `cerca matches codice and descrizione case-insensitively`
  - `ordine detail includes righe`
  - `movimenti filtered by causale and date range`
  - `sistema hides percorso for magazzino`
  - `token API: admin creates, lists without hash, revokes; magazzino gets 403`
  - `invalid filters give 400 with campi`
  - `unknown anagrafica tipo is 404`
- [ ] **Step 2:** Run it. Expected: FAIL (404s).
- [ ] **Step 3: Implement.** Queries go in the domain `queries/` modules, routes stay thin. Reuse the cursor helpers already in `read.ts`.
- [ ] **Step 4:** Run the full gate. Expected: green.
- [ ] **Step 5:** Commit `feat(server): read endpoints and token API for the web interface`.

### Task 3: Demo data, static UI serving, and the `nbwms demo` command

**Files:**
- Create:
  - `packages/domain/src/demo/seed.ts`: dataset and seeding through commands;
  - `apps/server/src/demo.ts`: data dir, instance lock, port pick, browser open;
  - `apps/server/src/static-ui.ts`: serves UI assets.
- Modify: `apps/server/src/cli.ts`, which gains the `demo` command and help text.
- Test: `packages/domain/test/demo-seed.test.ts`, `apps/server/test/demo.test.ts`, `apps/server/test/static-ui.test.ts`

**Interfaces:**
- Produces:
  - `seedDemo(db: Kysely<DB>, now?: Date): Promise<{ creato: boolean }>`
    - Idempotent: it returns `{creato:false}` when the `IMPOSTAZIONE` row `demo.versione` exists. It writes that row last, in the same transaction as the final command, or checks every step idempotently.
    - Dataset: the spec's "Dati demo" section. 2 sites ("Sede principale – Milano", "Magazzino secondario – Bologna"). In the main site, 3 zones × 40 locations from GenerateLocations. 25 articles: notebook, monitor, SSD, RAM, cables, docking, keyboards; 5 of them serial with 3–6 units each. 3 customers, 2 suppliers, 4 customer orders with lines.
    - Stock spread over `disponibile`, `controllo` and `bloccato` (with motivo). About 60 historical movements via AdjustAuthorized, MoveStock and BlockStock, with `creato_il` spread over the last 30 days if the ledger allows it; if not, current time, noted.
    - 2 active reservations, one of them uncovered (C-29).
    - Users `admin`, `magazzino`, `logistica`, `consulta`, created with `hashPassword('demo')`.
    - A demo marker stored in `IMPOSTAZIONE` as `demo.attivo = 1`. Demo credentials are refused by login unless that marker is present.
  - `resolveDataDir(exeDir: string, platform = process.platform): string`
    - Uses `<exeDir>/nbwms-dati` when writable.
    - Otherwise falls back to `%APPDATA%\NB-WMS` on Windows, `~/Library/Application Support/NB-WMS` on macOS, and `$XDG_DATA_HOME/nb-wms` or `~/.local/share/nb-wms` on Linux.
    - macOS translocation (`/AppTranslocation/` in the path) counts as not writable.
  - `acquireInstanceLock(dataDir): {release(): void} | {runningUrl: string}`
    - Lock file `nbwms.lock` holding `{pid, url}`.
    - A stale lock (pid not alive) is replaced.
    - A live lock returns its URL.
  - `pickPort(preferred = 8420, attempts = 20): Promise<number>`
  - `openBrowser(url): void`
    - Runs `open` on macOS, `cmd /c start "" <url>` on Windows, `xdg-open` on Linux.
    - Failure is non-fatal: it prints "Apri il browser su <url>".
  - `registerStaticUi(app, assets: UiAssets)`, with `type UiAssets = { get(path: string): {body: Buffer, type: string} | undefined }`
    - `loadUiAssetsFromDir(dir)` and `loadUiAssetsFromSea()` (via `node:sea` `getAsset`) build the asset source.
    - Unknown non-API GET paths serve `index.html` (SPA).
    - Paths with `..`, NUL or backslashes are rejected with 404.
    - Cache headers: `no-cache` for index.html; `immutable` for hashed assets under `/assets/`.
  - `nbwms demo [--porta N] [--no-browser]`
    1. Resolve the data dir.
    2. Take the lock; if another instance is running, open its URL and exit 0.
    3. Open or create `nbwms-demo.sqlite`, migrate, `seedDemo`.
    4. Start the server with the UI on `127.0.0.1:<port>`, with no CRM webhook.
    5. Print in Italian: URL, data folder, demo users, and "Per chiudere premi Ctrl+C o chiudi questa finestra".
    6. Open the browser.
    - The UI assets directory defaults to `apps/web/dist`, resolved relative to the server package. The SEA uses embedded assets (Task 8).

- [ ] **Step 1: Write the failing tests.**
  - `seedDemo creates the dataset and is idempotent`: run twice; check the counts and `verifica-saldi` clean.
  - `seeded data respects invariants`: no negative fisica; the uncovered reservation exists.
  - `demo users log in only on a demo database`
  - `falls back to user data dir when exe dir is read-only` (chmod 500 dir; skip on win32 with a reason)
  - `translocated path falls back`
  - `second demo instance reuses the running one` (a live lock gives back the URL; a stale lock with a dead pid is replaced)
  - `pickPort skips a busy port`
  - `static UI serves index for SPA routes and 404 on traversal` (`/../package.json`, `/%2e%2e/`, `/assets/x\0`)
  - `api 404 stays JSON envelope`
  - `demo command end-to-end`: spawn `bin/nbwms.mjs demo --no-browser --porta 0` in a temp cwd with `NBWMS_DEMO_DIR` overriding the exe dir. Wait for the "in ascolto" line, log in as admin, GET /cruscotto, then SIGTERM with exit 0. Use the Windows-safe cleanup pattern from `bin.test.ts`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** `NBWMS_DEMO_DIR` is honored only by `demo`.
- [ ] **Step 4:** Run the full gate. Expected: green.
- [ ] **Step 5:** Commit `feat: demo dataset, static UI serving and the nbwms demo command`.

### Task 4: Web app foundation, login and dashboard

**Files:**
- Create:
  - `apps/web/index.html`, `apps/web/vite.config.ts` (dev proxy `/api` → 127.0.0.1:8420);
  - `apps/web/src/main.tsx`, `src/app.tsx`, `src/router.ts`: hash router with routes `#/accesso`, `#/`, `#/giacenze`, `#/disponibilita`, `#/movimenti`, `#/ubicazioni`, `#/riserve`, `#/anagrafiche/:tipo`, `#/anomalie`, `#/sistema`;
  - `src/api.ts`, `src/session.tsx`, `src/testi.ts`, `src/theme.ts`;
  - `src/styles/{tokens.css, base.css, components.css}`;
  - `src/components/{Layout, Sidebar, Topbar, DataTable, StatCard, Badge, EmptyState, Spinner, Toast, SidePanel, Field, ConfirmDialog}.tsx`;
  - `src/pages/{Login, Dashboard}.tsx`;
  - `public/logo.svg`.
- Modify:
  - `apps/web/package.json`: scripts `build` (vite build) and `dev`; dependencies;
  - `apps/web/tsconfig.json`: jsx react-jsx, DOM lib;
  - root `vitest.config.ts`: a jsdom or happy-dom environment for `apps/web` only, when needed. jsdom is NOT in the allowed list: test pure logic (api client, router, format helpers) under node, and leave UI behaviour to Playwright in Task 7.
  - `docs/DECISIONS.md`: dependency entries.
- Test: `apps/web/test/{api.test.ts, router.test.ts, format.test.ts}`

**Interfaces:**
- Produces:
  - `api.get<T>(path, query?)` and `api.command<T>(nome, body, key?)`. `api.command` sends `Idempotency-Key` (crypto.randomUUID when no key is given). Both throw `ApiError {status, codice, messaggio, campi?}`. On 401 they call a registered `onUnauthorized` callback.
  - `useSession()` → `{utente, ruolo, login(utente, password), logout()}`
  - `can(ruolo, comando: CommandName): boolean`, mirroring `COMMAND_PERMISSIONS` (import it from `@nbwms/shared` through the Vite alias; no copy).
  - Format helpers in `src/format.ts`: `formatQty(n)` (it-IT, up to 3 decimals), `formatDateTime(iso)`.
  - Design tokens in `tokens.css`:
    - 8 px grid, system font stack, radii 6/10 px;
    - state colors `--stato-controllo` (amber), `--stato-disponibile` (green), `--stato-bloccato` (red), `--stato-riservato` (blue);
    - light and dark palettes via `[data-tema]`, defaulting to `prefers-color-scheme`, persisted in localStorage.
  - Login page: logo, user and password fields, and a "Utenti demo" box listing the four users with their role. Clicking a user fills the fields. Errors show inline.
  - Dashboard:
    - 6 StatCards: articoli a stock, disponibili, riservati, bloccati, anomalie aperte, avvisi CRM;
    - the last 10 movements;
    - the uncovered reservations, with negative `libera` highlighted.

- [ ] **Step 1: Write the failing tests:**
  - `api.command sends Idempotency-Key and parses envelope errors`
  - `redirects to login on 401` (the callback fires)
  - `router parses routes and params`
  - `formatQty uses it-IT`
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** Write the CSS by hand. The layout is a fixed 240 px sidebar with sections and icons (inline SVG, no icon library), and a topbar with site, user, role, theme toggle and Esci.
- [ ] **Step 4:** Run `npm -w @nbwms/web run build`, then the full gate. Expected: green; `apps/web/dist/index.html` exists.
  - `dist` is gitignored. The server test for static UI uses a fixture dir, not `dist`.
- [ ] **Step 5:** Commit `feat(web): app shell, login and dashboard`.

### Task 5: Stock screens and action panels

**Files:**
- Create:
  - `apps/web/src/pages/{Giacenze, Disponibilita, Movimenti}.tsx`;
  - `apps/web/src/actions/{MoveStock, BlockStock, ReleaseStock, AdjustAuthorized, ReverseMovement, Reserve}.tsx`;
  - `apps/web/src/actions/useCommand.ts`.
- Test: `apps/web/test/useCommand.test.ts`

**Interfaces:**
- Consumes: `api`, `can`, and the components from Task 4; the read endpoints from Task 2.
- Produces: `useCommand(nome)` → `{submit(body), pending, error}`
  - One idempotency key per panel opening, reused for retries of the same submit.
  - Submit is disabled while pending.
  - Server `campi` errors are mapped to fields.
  - On success: toast "Operazione registrata", close the panel, refresh the list.

**Screens** (spec table):
- **Giacenze:** search, site/state filters and "Carica altri". Row actions, shown only when `can()` allows them: Sposta, Blocca, Rilascia, Rettifica.
- **Disponibilità:** columns fisica, controllo, bloccata, disponibile, riservata, libera, with negative `libera` in red and a tooltip "Riserva scoperta". Action: Riserva.
- **Movimenti:** filters for article, location, causale and period. Action: Storna (admin only), with a ConfirmDialog asking for a motivo; the motivo_blocco field appears when the reversal lands in bloccato, following the server's `campi`.
- **Rettifica:** requires motivo and a confirmation.

- [ ] **Step 1: Write the failing tests:**
  - `submits once with a stable idempotency key` (two rapid submits make one call; a retry after a network error reuses the key)
  - `maps campi errors to fields`
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement** the screens and panels.
- [ ] **Step 4:** Run the build and the full gate. Expected: green.
- [ ] **Step 5:** Commit `feat(web): stock, availability and movements with action panels`.

### Task 6: Locations, reservations, master data, anomalies, system

**Files:**
- Create:
  - `apps/web/src/pages/{Ubicazioni, Riserve, Anagrafiche, Anomalie, Sistema}.tsx`;
  - `apps/web/src/actions/{CreateLocation, UpdateLocation, GenerateLocations, ImportLocationsCsv, ReleaseReservation, CreateToken}.tsx`.
- Test: `apps/web/test/csv-preview.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4 and 5.
- Produces:
  - `previewGeneratedCodes(params): string[]` in `src/locations.ts`. It mirrors the server's code pattern for the preview only; the server stays authoritative.
  - `parseCsvPreview(text): {righe, errori}`, for a client-side preview with the same `;` separator and header as the server.

**Screens:**
- **Ubicazioni:** list with state and contents count; create and edit; generate with a live preview of the first 10 codes and the total (max as the server); CSV import with a file picker, preview and per-row server errors.
- **Riserve:** filter by order; new reservation; release.
- **Anagrafiche:** tabs Articoli, Sedi, Clienti, Fornitori, Ordini, read-only; order detail with lines.
- **Anomalie:** list with type, state and description.
- **Sistema:** version, CRM notices, and the database path (admin); tokens (admin) with create (the token is shown once in a dialog with "Copia") and revoke.

- [ ] **Step 1: Write the failing tests:**
  - `previewGeneratedCodes matches server for a sample` (compare with the domain function's output in the same test via import)
  - `parseCsvPreview flags missing columns`
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the build and the full gate. Expected: green.
- [ ] **Step 5:** Commit `feat(web): locations, reservations, master data, anomalies and system screens`.

### Task 7: End-to-end flow and visual review

**Files:**
- Create: `apps/web/e2e/demo.spec.ts`, `playwright.config.ts` (root; webServer runs `node apps/server/bin/nbwms.mjs demo --no-browser --porta 8431` with `NBWMS_DEMO_DIR` set to a temp dir).
- Modify:
  - root `package.json`: script `e2e`;
  - `.github/workflows/ci.yml`: a job `e2e` on ubuntu-latest that runs `npx playwright install --with-deps chromium && npm -w @nbwms/web run build && npm run e2e`.
- Output: screenshots in `.superpowers/sdd/<plan>/screenshots/` (local only).

- [ ] **Step 1: Write the e2e test** `demo flow`:
  1. Log in as admin through the demo box.
  2. The dashboard shows the 6 cards.
  3. Giacenze: rectify +2 on the first row with motivo "Collaudo", then see the toast.
  4. Riserve: a new reservation.
  5. Movimenti: reverse the rectification.
  6. Log out.
  7. Log in as consulta: action buttons are absent.
  8. Reload the page after logout: back on the login screen.
- [ ] **Step 2:** Run `npm run e2e`. Expected: PASS (the UI exists from Tasks 4–6; fix the UI if not).
- [ ] **Step 3:** Add a screenshot test `visual tour` that captures every screen in light and dark at 1280×720 and at 1024×768. The controller reviews these images; fix overflow, truncation and contrast issues they reveal.
- [ ] **Step 4:** Run the full gate and e2e. Expected: green.
- [ ] **Step 5:** Commit `test(web): end-to-end demo flow and visual tour`.

### Task 8: Executables, fallback scripts, README

**Files:**
- Create:
  - `apps/desktop/src/entry.ts`: SEA entry; loads UI assets from SEA and runs `main(['demo', ...process.argv.slice(2)])`;
  - `apps/desktop/scripts/build-sea.mjs`: esbuild bundle → `apps/desktop/dist/nbwms-bundle.cjs` (CJS, platform node, target node26, all workspace packages inlined); `sea-config.json` with assets (every file of `apps/web/dist`) and `disableExperimentalSEAWarning: true`; `node --build-sea`; on macOS `codesign --sign - --force`; output `apps/desktop/dist/NB-WMS[.exe]`;
  - `apps/desktop/test/build-sea.test.ts`;
  - `scripts/avvia.sh`, `scripts/avvia.command` (executable bit), `scripts/avvia.bat`. Each checks `node --version` ≥ 26.15, runs `npm ci` if `node_modules` is missing, builds the web app if `apps/web/dist` is missing, then runs `node apps/server/bin/nbwms.mjs demo`. Errors are explained in Italian with the Node download link;
  - `README.md` (Italian).
- Modify:
  - `.github/workflows/ci.yml`: a job `eseguibili` with matrix `windows-latest`, `macos-latest`, `macos-15-intel` (drop it if the runner label is unavailable and note that in the README), and `ubuntu-latest`. Steps: build web and SEA, then a smoke test that starts the executable with `--no-browser --porta 8432` and `NBWMS_DEMO_DIR` set to a temp dir, polls `/api/v1/openapi.json`, logs in as admin, GETs `/cruscotto`, and kills the process. Upload the artifact `NB-WMS-<os>-<arch>`.
  - `docs/DECISIONS.md`: T-entry for SEA and the ad-hoc signing.
  - `docs/CHANGELOG.md`.

**README.md content:**
1. Cosa è.
2. Avvio rapido per sistema (doppio clic).
3. Primo avvio su macOS: Impostazioni di Sistema → Privacy e sicurezza → "Apri comunque", or right click → Apri.
4. Primo avvio su Windows: SmartScreen → "Ulteriori informazioni" → "Esegui comunque".
5. Utenti demo.
6. Cosa provare (a 10-step tour).
7. Dove sono i dati and how to reset them (delete `nbwms-dati`).
8. Piano B: the scripts, which need Node 26.15+.
9. Per sviluppatori: `npm ci`, `npm test`, `npm run e2e`, `nbwms serve`, API docs link.
10. Limiti noti: unsigned executables; Mac Intel if no runner.

- [ ] **Step 1: Write the failing test** `build-sea.test.ts`: `bundle runs demo --help without the type-stripping hooks`. Run esbuild to a temp dir and spawn `node bundle.cjs --help`; expect exit 0 and Italian help text. The full SEA build runs in CI only.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** Resolve Node-26-specific SEA details (`--build-sea`, the assets API) from the official Node docs; if `node --build-sea` is unavailable, use the documented `postject` flow and add it to DECISIONS.
- [ ] **Step 4:** Build locally on macOS. Run `npm -w @nbwms/desktop run build-sea && ./apps/desktop/dist/NB-WMS --no-browser --porta 8433` and check that login works. Then the full gate. Expected: green.
- [ ] **Step 5:** Commit `feat(desktop): single executable for Windows, macOS and Linux, fallback scripts and README`.

## After the tasks (controller)

1. Push. Wait for CI: test on 3 OS, e2e, and executables on 3–4 runners, all green.
2. Download the artifacts with `gh run download`.
3. Build 6 identical zips in `/Users/simonefanelli/NBComputers/consegna/`, named `nb-wms <Nome Cognome>.zip`. Each holds `git archive HEAD`, the executables under `eseguibili/`, and the scripts.
4. Unzip one zip into an empty temp dir and verify it from zero: run the macOS executable, log in, run one action; run `npm ci && npm test` from the sources.
