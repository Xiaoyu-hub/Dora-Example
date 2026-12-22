# Dora-SSR test programs

Run these tests through the engine checkout's `xmake test-suite` command. Set
`DORA_TEST_REPO` to this checkout while developing; CI fetches the latest published
default branch once per job and executes a revision snapshot.

## Web IDE V2 live-engine checks (opt-in)

Start an isolated local Dora engine serving Web IDE V2 with a complete Web
Player and working WebSocket connection. Set `DORA_PREVIEW_URL` to its IDE
URL and `DORA_PREVIEW_ROOT` to the absolute path of that engine's writable
project directory. The test creates and removes a temporary project there.

Install Playwright with `pnpm --dir Test/DoraStudio install --frozen-lockfile`
and `pnpm --dir Test/DoraStudio exec playwright install chromium` from this
checkout, or set `STUDIO_PLAYWRIGHT_MODULE` to an existing Playwright module
path and `DORA_BROWSER_CHANNEL` to an installed channel such as `msedge`.
From Dora-SSR run
`xmake test-suite --repo=/absolute/path/to/Dora-Example --case=test-game-preview`.

Use `--case=test-webide-navigation` with the same environment to check the
dashboard, local pairing UI, licenses, community, tools, Dora session and cover.
Use a local connection with the packaged LICENSES, Doc directory and tools.
The community case needs the real catalog or a populated cache. Neither case
needs a paid model. Use a disposable engine profile since it stores recent tabs.

### Desktop acceptance

1. Start the packaged application on port 8866. Check that the embedded IDE
   opens the project dashboard and neither vertical MENU nor IDE handle appears.
2. Launch BlocklyCoder, TexturePacker and YarnTester from Tools. Focus a
   control inside each native panel, especially the texture filter input.
   Click Back to tools without using a shortcut. Verify the button remains
   accessible and the original tools list is active after every return.
   Open Repository Importer from Tools and click Done without entering a URL.
   Check the tools list returns instead of the connected idle screen.
3. Cancel the external folder picker and verify the path stays unchanged.
   Select a disposable external project, verify reconnection and its file tree,
   then switch back. Fail on process exit or a persistent reconnect overlay.
4. Restart and check the handles again. Check the log for missing LICENSES
   or Doc files. Browser-only tests cannot exercise these native transitions.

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
