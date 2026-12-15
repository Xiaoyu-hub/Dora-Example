# Dora-SSR test programs

Run these tests through the engine checkout's `xmake test-suite` command. Set
`DORA_TEST_REPO` to this checkout while developing; CI fetches the latest published
default branch once per job and executes a revision snapshot.

`manifest.json` maps each test to its original source location, so relocated
programs can read current engine code and resolve production JS modules.
`suites.json` assigns runnable cases to suites. `ci-coverage.json` records the
previous CI coverage and manual acceptance exclusions; the contract audit catches
missing or duplicate cases and missing push/PR trigger inputs.

- `Engine/`: native HTTP/SQLite/shutdown, Lua services, platform and manual desktop checks.
- `Frontend/`: Web IDE unit/proxy/lifecycle tests and Studio source checks.
- `WebIDE/`, `BuildScripts/`, `DoraStudio/`: previously migrated acceptance and build tests.

From the engine root:

```sh
xmake test-suite --repo=/path/to/Dora-Example --suite=engine
xmake test-suite --repo=/path/to/Dora-Example --suite=ui
xmake test-suite --repo=/path/to/Dora-Example --suite=studio
xmake test-suite --repo=/path/to/Dora-Example --case=check_ci_test_coverage.test
xmake test-suite --repo=/path/to/Dora-Example --case=test_shutdown_watchdog -- --engine /absolute/path/Dora
xmake test-suite --repo=/path/to/Dora-Example --case=test_http_access_native -- --engine /absolute/path/Dora --require-lan
```

Graphical, paid-model, and project-specific acceptance programs remain manual,
with their required arguments and disposable-profile guards preserved. They are
listed in the CI coverage manifest instead of silently treated as automated CI.
Fixtures for browser/native HTTP acceptance are under `Engine/fixtures/`.

For Android lifecycle acceptance, open a continuously rendering scene in the
SDL3 QA app on an unlocked device with ADB enabled. The test presses Home and
reopens the existing task. Each cycle requires surface removal, the same PID
and new frames presented on the replacement SurfaceView. This requires a
device exposing BLAST layer names and SurfaceFlinger latency timestamps.

```sh
xmake test-suite --repo=/path/to/Dora-Example --case=test_android_resume -- 10
```

Select a device with `ANDROID_SERIAL`. A second argument may specify a different
installed Dora application ID using the same MainActivity.

The project-link parser and activation regression runs in Engine Tests. These
four Lua cases use xmake's Lua environment for process and fixture management.
Content launches a built Dora executable. Binary metadata and PBR use an already
running matching instance. Content and binary metadata require
`zip` or `7z`. Binary metadata and PBR require FFmpeg, including `ffprobe` for the
metadata case.

```sh
xmake test-suite --case=test_project_links
xmake test-suite --case=test_content_read -- /absolute/path/Dora
xmake test-suite --case=test_agent_binary_metadata -- /absolute/path/Dora
xmake test-suite --case=test_base_color_pbr -- --dora /absolute/path/Dora
```

Native Agent acceptance starts its own engine in a disposable user profile. Both
Content and Catalog tests work without a connected Web IDE. The lifecycle case
also checks cleanup after assertions, Lua failures, CLI/startup timeouts and an
unresponsive engine. Run the three cases sequentially (they use ports 8866/8868):

```sh
xmake test-suite --repo=/path/to/Dora-Example --suite=native-agent -- --engine /absolute/path/Dora
```

`--dora` remains an alias for `--engine`; both now launch an isolated service.
An occupied port is a prerequisite error; tests never attach to or stop an
existing service. macOS and Linux profile isolation is supported. On headless
Linux, provide Xvfb/Mesa and run the command under `xvfb-run -a`.
These cases remain explicit native acceptance, outside the lightweight CI suites;
no full engine build or graphical environment is added to ordinary Engine Tests.

Godot integration tests, fixtures, source audits and manual acceptance tools live in
[`Godot/`](Godot/README.md); the original Metal probe is in `LibGodotMetalProbe/`.
Run `xmake test-suite --repo=/path/to/Dora-Example --suite=godot-contract` from
the engine root. Native test-host builds use `DORA_TEST_REPO` or
`--dora_test_repo=/path/to/Dora-Example`; normal runtime builds need no test checkout.

For the SDL3 native input regression, build the engine with
`xmake f --dora_native_tests=y --dora_test_repo=/absolute/path/to/Dora-Example`
and `xmake build Dora`. Run this Lua in that build, in a fresh process.

```lua
local app = Dora.App
local found = false
for _, name in ipairs(app.testNames) do
    if name == "SDL3InputCpp" then found = true end
end
assert(found, "SDL3 native test build required")
assert(app:runTest("SDL3InputCpp"))
```

This case drives the touch dispatcher, keyboard and controller directly. It
checks gesture geometry and swallowing, contact cancellation, Cocoa trackpad
events, extended key transitions and legacy gamepad platform mappings. It adds
a synthetic gamepad mapping for the life of the test process. SDL2 builds skip
registration of this case.

IME and Agent input regressions live in `WebIDE/test-ime-input.mjs` (included in
UI CI) and `WebIDE/test-agent-input-browser.mjs` (explicit browser acceptance).
The browser case uses disposable Chrome profiles and synthetic composition/key
events; it does not require an engine service or call an LLM. Set
`DORA_TEST_CHROME` if Chrome/Chromium is not at a standard install path. Reports
and screenshots are written to the engine's `build/agent-input-qa/` directory.
It covers draft clearing during delayed responses, failure without draft
restoration, continued typing, attachments, and immediate message-editor closure
on resend. System IME acceptance remains a separate manual check.

```sh
xmake test-suite --repo=/path/to/Dora-Example --suite=ui --case=test-ime-input
xmake test-suite --repo=/path/to/Dora-Example --suite=web-ide --case=test-agent-input-browser
```

### Independent main session live acceptance

`xmake test-suite --suite=agent-main-sessions --repo=/path/to/Dora-Example`
requires a caller-owned native Dora service on 127.0.0.1:8866 serving the engine
checkout under test. These live HTTP/provider tests never launch or stop Dora;
they create disposable project folders and isolated loopback LLM configurations,
remove their LLM configurations, and retain project/session fixtures for restart
inspection. Do not run them against another developer's service. The lifecycle
case verifies the served asset root. A current native build and rebuilt Agent
runtime Lua are required. Run individual cases with `--case=test-agent-main-sessions`,
`test-agent-main-plans`, `test-agent-main-questionnaires`, `test-agent-main-conversation`,
or `test-agent-main-concurrency` (held provider requests prove overlapping tasks,
independent queues/stops/children, and shared project file bytes).
`test-agent-main-status` needs frontend dependencies but no running engine: it mounts
the real AgentPanel and observes selected/background statuses, content isolation and
authoritative recovery through its service boundary.

`test-agent-project-groups` mounts the production project navigation and exercises
empty/nested groups, main-conversation selection/creation, and directory changes
through the rendered controls and HTTP service boundary. No engine is needed.
`test-agent-project-discovery` requires the caller-owned engine serving the exact
engine checkout under test. It temporarily switches the working directory to
disposable fixtures, verifies nested `init.*` recognition and file ownership,
creates independent empty-project conversations, then restores the previous
working directory and removes its fixture files. Run it only during an exclusive
runtime window. `-- --probe-discovery` performs only the read-only discovery request.
`test-agent-project-groups-browser` uses that same exclusive service and a caller
started Web IDE at `http://127.0.0.1:3006` (`-- --url=...` overrides the loopback
URL). It launches headless Chrome with a new temporary profile, operates the real
sidebar/New/session controls, checks regrouping, and saves screenshots under
`build/test-results/project-groups-browser`. It never attaches to an existing
browser or writes native editing history. Set `DORA_TEST_CHROME` for a nonstandard
Chrome path. Its disposable workspace is restored and removed on completion.

Targeted deletion cases are `test-agent-session-delete`,
`test-agent-session-delete-running`, `test-agent-session-delete-artifacts`, and
`test-agent-session-delete-waiting`. They verify idle/last-session deletion,
target-only cooperative cancellation and rejected concurrent input, late provider
responses, completed sub-agent artifact ownership, and waiting questionnaire/task
cleanup. Each verifies the live asset root. The waiting case compares public
storage usage before/after deleting its own task, so run it without concurrent
task creation or storage maintenance. These cases keep project fixtures for
inspection and remove their uniquely named provider configurations.

`test-workspace-sessions` renders the production conversation selector with real
React/MUI and the HTTP/event boundary adapter. It covers file-to-project following,
last selection, deterministic fallback, explicit New and last-conversation Delete.
`test-ide-project-chat` is the live isolated Chrome acceptance case: start the exact
frontend at `http://127.0.0.1:3007`, obtain a stable runtime window, then run
`xmake test-suite --suite=web-ide --case=test-ide-project-chat --repo=<this checkout> -- --asset-root=<served Assets>`.
`--url=<loopback URL>` and `DORA_PERF_CHROME` override the frontend/executable.
It launches only a new temporary browser profile, preserves shared editing history,
checks the wide split, real editor edits, conversation/project switching, narrow
controls, empty New and retained Delete, and saves screenshots/report under
`build/test-results/ide-project-chat`. Project fixtures stay available for inspection;
`--keep-profile` also retains the isolated browser profile. It never attaches to a
user's browser or starts/restarts the engine. The live case belongs to the explicit
`agent-main-sessions` suite; the offline selector case belongs to `web-ide`.

Fork acceptance cases `test-agent-session-fork` and `test-agent-session-fork-running`
run against the caller-owned engine whose `/status` asset root must match
`DORA_ENGINE_ROOT/Assets`. They use uniquely named deterministic loopback providers,
verify inclusive message boundaries, completed tool context, exclusion of later
messages/current source memory, continued built-in requests, source deletion,
unchanged project bytes, and no cloned running task or queued input. Run individually
with `xmake test-suite --suite=agent-main-sessions --case=<name> --repo=<this checkout>`.
`test-agent-session-fork-browser` additionally needs the exact frontend running at
`http://127.0.0.1:3005` (`-- --url=<loopback URL>` overrides) and Windows Chrome
(`DORA_TEST_CHROME` overrides its executable). It uses only a new isolated profile,
protects shared editing history, never switches the writable directory, and bounds
browser shutdown. It checks real message action/confirmation/selection, provenance,
source deletion and reload. Screenshots and the durable fixture report are written
under `build/test-results/session-fork-browser`; fixtures/profiles remain for review.
After normally restarting the owned engine, run `test-agent-session-fork-persistence`
with `-- --report=<absolute path to that report.json>` to verify restored provenance
and a new built-in continuation using the inherited context after source deletion.
All four are explicitly manual caller-owned acceptance cases; none starts Dora or
uses a paid/external model. The persistence case is intentionally separate from the
ordinary suite because its engine restart must be coordinated by the caller.

### Agent workspace browser acceptance

`test-agent-workspace` belongs to the explicit `agent-main-sessions` manual suite. It requires a caller-owned stable Dora service, installed Chrome (`DORA_PERF_CHROME` override), and the current frontend served at `http://127.0.0.1:3008` (`--url` override). Run with `xmake test-suite --suite=agent-main-sessions --case=test-agent-workspace --repo=<tests> -- --asset-root=<served-engine>/Assets --keep-profile`. The exact asset root is checked before fixtures are created. The test starts its own isolated Chrome profile/target and never attaches to a user browser or changes the working directory or provider defaults. Its deterministic loopback provider is created with a unique ID and removed in finally. It checks actual mode switching, grouped project selection, tree/file/back, same Monaco DOM and dirty content, conversation drafts, narrow file overlays, explicit message links and real background Agent writes. Browser shutdown is bounded; fixtures/profiles can be retained for evidence. No paid model is used.

### Workspace reload and unload restoration

`test-workspace-restore` is caller-owned manual acceptance in `agent-main-sessions`. Start a stable compatible native Dora service and current production frontend served by that native engine on loopback8866, then run `xmake test-suite --suite=agent-main-sessions --case=test-workspace-restore --repo=<tests> -- --url=http://127.0.0.1:8866 --asset-root=<served-engine>/Assets`. `--profile` reuses a previously owned fixture profile; `--url` and `DORA_TEST_CHROME` override frontend and installed Chrome. The test reuses the discovery regression, checks the real default directory once with a bounded request, then temporarily selects its small fixture directory and restores the prior directory independently before browser shutdown. It uses a minimal same-origin image document as its control transport, genuine browser fetch, verifies the exact asset root before creating its own projects/chats, intercepts only native editing history and keeps actual localStorage across reload and new documents. It never attaches a user browser, restarts Dora, or cleans worktrees/temp profiles. Browser shutdown is bounded; retained output is under `build/test-results/workspace-restore`.

Local CLI independent-conversation acceptance (Windows desktop, manual caller-owned runtime):

- `xmake test-suite --suite=ui --case=test-agent-local-new --repo=<Dora-Example>` runs the real rendered AgentPanel offline and belongs to normal UI CI.
- `xmake test-suite --suite=agent-main-sessions --case=test-agent-local-continuation --repo=<Dora-Example>` asserts exact served `DORA_ENGINE_ROOT/Assets` before mutations, then compiles a small deterministic .NET Framework executable fixture. It exercises all four actual native CLI protocol adapters, fresh fork reference, normal resume and missing-resume replay. No paid/installed model CLI is invoked. It retains its own fixture report at `build/test-results/local-cli-continuation.json` for the following restart check.
- `xmake test-suite --suite=agent-main-sessions --case=test-agent-local-browser --repo=<Dora-Example> -- --url=http://127.0.0.1:3010` requires the caller's own frontend at that URL. It clicks the real Local CLI New button, checks an empty independent main/selection, and verifies the source history and resume ID survive.
- Run `test-agent-local-persistence -- --prepare`, normally close/restart the exclusively owned native engine with the same Assets, then run `test-agent-local-persistence` without `--prepare`. It verifies independent IDs and unsent inherited context after restart/source deletion, failure before provider ID, simultaneous native CLI mains, target-only child-process stop/delete, and an explicit oversized-context result.

These native/browser cases use new isolated temporary Chrome profiles and genuine browser-generated same-origin API requests. They never attach to a user browser, forge origin headers, or switch the workspace directory. Set `DORA_TEST_CHROME` if Chrome is elsewhere. Windows/.NET Framework `csc.exe` is required by this test fixture only; macOS and paid provider generation are not claimed covered. Calls and browser cleanup are bounded; successful fixture directories remain available for review. Use an exclusive runtime/compile lease and preserve the reported paths until the coordinator's final cleanup.
# Native work-view acceptance

The existing `ui` cases `native-ide-run.test` and `websocket-lifecycle.test`
cover the shared message and document/socket lifecycle boundaries through
`xmake test-suite --suite=ui --case=<case> --repo=<this checkout>`.
Actual native controls additionally require the caller-owned built host:

1. Copy `Frontend/fixtures/native-work-view` to a uniquely named directory
   inside the host's current writable workspace. Open `i11-native-switch.lua`,
   make an unsaved edit, and enter an unsent conversation draft.
2. Use the native left-edge Switch menu for IDE → Agent → IDE,
   IDE → Repository → Agent, and Agent → Repository → IDE. Check that each
   menu lists the other two destinations and its action enters that view.
3. Check the same project, selected conversation, draft, unsaved text and
   editor position after reopening. The fixture's disk bytes must remain
   unchanged. Repository must disconnect the embedded page; reopening owns
   one connection, and closed pages must not reconnect later.
4. Check normal keyboard input, enabled/disabled/reloaded host behavior and
   reachable controls at supported window sizes. On Windows, the menu stays
   readable while pointing at its entry/options and dismisses after leaving.
   Record physical IME and platform checks separately from bridge simulation.

Keep generated workspace data and evidence for the coordinating owner's final
cleanup. This recipe does not claim macOS or Android acceptance from Windows.

## Game resources acceptance

Run `xmake test-suite --suite=ui --case=test-game-resources --repo=<this checkout>`
with the current packaged Web IDE and an idle, caller-owned Dora serving this
engine checkout's Assets on port 8866. The test uses one isolated Chrome profile
and the native message channel contract with a real game and service. It checks
both work views, the resource dialog and profiler, run-scoped Exit, and ordinary
browser Close. Screenshots go under `build/test-results/game-resources`.

Copy `Frontend/fixtures/game-resources` into the host's test workspace and run
the fixture from IDE and Agent. Open Resources,
confirm the log and performance controls, and use Back to Game twice while
confirming the same game keeps running. Exit once from the game and once from
the panel. Check the launch view, current file, conversation and draft on
return. Repeat with the other launch view and record each platform tested.
