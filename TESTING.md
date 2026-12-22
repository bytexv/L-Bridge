# Release verification

Use disposable folders and synthetic data. The regular suite needs no account keys. Do not target a running installation or a real workspace. The package contains code and fixtures. Test dependencies and provider CLIs are installed separately. The optional offline Mac edition includes local model weights.

## Local checks

Use Go 1.26.12, Python 3.11 or later, Node 22 and PowerShell 7. Windows PowerShell syntax should also be checked on Windows.

```sh
go vet ./...
go test -race -count=1 ./...
for file in web/*.js docs/site.js scripts/voice-worker.js; do node --check "$file" || exit 1; done
node --test scripts/input_test.js
python3 scripts/build_test.py
pwsh -NoProfile -File scripts/update_test.ps1
go build -trimpath -o ./bridge-test .
python3 scripts/team_integration.py ./bridge-test
python3 scripts/connection_integration.py ./bridge-test
```

Check both orders in Advanced Cross-check, continuation, a stopped or failed first turn and a first turn without a draft. The checker should only receive a request after work is available. In Easy, confirm temporary runner messages disappear on Stop, a new chat opened by Cue preserves the original draft and a failed integration leaves both contributions visible.

The team fixture uses two deterministic runner programs and real stdio adapters. In the shared-file exercise each process generates a unique value, exchanges it through a handoff and writes the other process’s value into its own file. It checks both directions and the saved line changes. It covers collaboration, per-goal authorization, MCP leases and receipts, interruption, no progress, recovery, automatic transfer and solo completion. The connection test stresses simultaneous reconnection and five rapid stops, then checks that no delayed instance revives the service. It temporarily reserves 127.0.0.1 port 48471 for an unrelated listener. Run it on a free test machine. Never stop a process to make room for this check.

Use `python3 scripts/restart_integration.py OLD NEW` with an actual 0.4.2 binary to exercise authenticated migration in a fresh profile. The test checks messages, settings, a Unicode project folder, the same port, duplicate startup and clean stop. It then saves newer work separately, restores both previous snapshots and reopens the old executable on the same port to check manual rollback. With an isolated service already running, `python3 scripts/integration.py EXE /path/to/test/endpoint.json` exercises two manual stdio clients. The latter writes a test goal and text file. Never point it at production data.

For the separate RC3 profile path, run `python3 scripts/profile_integration.py OLD_RC3 NEW_STABLE --codex /path/to/codex` on Mac or Windows x64 with Chrome and Playwright. Pass extracted apps or executables in different locations. The optional Codex CLI checks configuration discovery in a temporary home. The fixture creates an RC3 goal, exercises the native stable window with an explicit profile, checks the rendered dashboard and a real stdio adapter again after restart, and runs an independent default stable window. It also reconnects a stopped profile copy and checks that a conflicting host entry is left untouched. No desktop host, user account or paid inference is needed.

The verification workflow pins the Go patch version to keep native and cross-built Windows binaries comparable. For a matching local rebuild, run `go version` first. If needed, set `GOTOOLCHAIN=go1.26.12` for the build process only. The hosted Intel Mac builds the Universal archive on release branch pushes, checks both architectures, the minimum OS versions and the ad-hoc signature, then opens the packaged app twice through LaunchServices. Download the same archive on an Apple silicon Mac and repeat the window test there. Run model tests with the separate Apple silicon offline edition.

## Model, usage and selection checks

A plain source checkout can run Go tests without a speech download. For a development app with dictation run `python3 scripts/speech.py` once before `go build`. It requires an empty `web/voice` path. Packaged builds always recreate the assets from pinned sources in their own clean stage. An unsigned local rebuild is separate from the published package.

With the packaged executable, Playwright, Chrome and its WebKit browser installed, exercise both views on macOS.

```sh
python3 scripts/easy_smoke.py "$binary" --browser chrome --screenshots /tmp/bridge-easy
python3 scripts/easy_smoke.py "$binary" --browser webkit
python3 scripts/usage_smoke.py "$binary" --browser chrome --screenshots /tmp/bridge-usage
python3 scripts/usage_smoke.py "$binary" --browser webkit
python3 scripts/site_smoke.py --browser chrome --screenshots /tmp/bridge-site
python3 scripts/site_smoke.py --browser webkit
python3 scripts/studio_smoke.py "$binary" --browser chrome --screenshots /tmp/bridge-studio
python3 scripts/studio_smoke.py "$binary" --browser webkit
```

Use `--axe /path/to/axe.min.js` for accessibility checks. Add `--audio clip.f32` for a synthetic 16 kHz mono little-endian float32 recording containing the English words “button” and “page”. The harness replaces the audio device with an in-memory stream. No hardware capture is required. It exercises the two model controls, distinct provider readings, cancellation, temporary Claude meter, text scopes, stale files, image review, revocation and narrow layouts. Use the official CLI smoke separately to check actual argument handling with synthetic loopback responses.

Use `--browser chromium` with the Easy and Studio scripts to select bundled Playwright Chromium. Studio also checks access descriptions, runner recovery, handoff receipts, changed-line previews, external edits and missing files. The Easy test inspects both handoffs and the combined model input, separate draft review, independent comparison, request counts and returning from Cue. It uses disposable model programs to exercise effort, speed, self-selected and assigned roles, bounded helpers, retries, Cue, draft retention, clearing old microphone notices on retry, cancellation and deletion. Add `--local-fixtures` with ports 11434, 1234 and 8080 free to test the three local servers without sending credentials. Use `--builtin` separately on the optional offline build. Usage seeds multi-day chat and project history, duplicate attempts and test plan readings. It checks totals, token share, current plan windows, genuine zero readings, reset boundaries, time ranges, search focus across updates, keyboard navigation, large data lists, both themes and resizing. The website test uses an isolated project path. Pass `--live` after deployment to verify the public copy and its links. All four scripts accept `--axe /path/to/axe.min.js`.

For manual acceptance, use a test microphone and a non-sensitive sample window. Deny, cancel and retry both permission prompts. Check that closing a preview stops capture, the microphone ends after Finish, no transcript is sent automatically and only the selected crop is offered to the team. Compare account windows after a refresh with the provider's signed-in dashboard. Run the previous and new builds through `scripts/restart_integration.py` on disposable profiles only.

## Packaged desktop entry and host registration

Run `python3 scripts/window_smoke.py "/path/to/L-Bridge.app"` on Mac or `python scripts/window_smoke.py release/L-Bridge.exe` on Windows x64. This launches the normal app twice with a disposable profile, checks both authenticated embedded renders, verifies one service owner, then stops the service. The Windows test also finds and resizes the EXE’s own top-level window, closes it and reopens it against the running service. No external browser is used by this test.

With Playwright and Chrome installed, run `python3 scripts/desktop_integration.py ENTRY` for a separate test of setup and removal. Add `--browser webkit` for WebKit or `--codex /path/to/codex` for discovery against the installed Codex CLI with isolated settings. The test mocks launch requests, confirms no automatic edits, checks backups and invokes both configured MCP commands. It directly checks tool discovery, recent activity, cold start and one shared goal. It also checks keyboard focus across theme changes and the single-app handoff using a temporary clipboard. It uses no signed-in desktop chats.

## Browser and native app

Install Playwright for Python, Chrome and a local copy of axe-core. The explicit `--browser` compatibility flag and a POSIX launch fixture intercept the browser destination for an isolated Chrome context. On Mac, pass the extracted application to test two launches through LaunchServices. You can also pass a development executable.

```sh
python3 scripts/gui_smoke.py '/path/to/L-Bridge.app' --inline
python3 scripts/gui_smoke.py '/path/to/L-Bridge.app' --screenshots ./captures --axe /path/to/axe.min.js
python3 scripts/gui_smoke.py '/path/to/L-Bridge.app' --color-scheme dark --screenshots ./dark --axe /path/to/axe.min.js
```

The suite exercises the actual dashboard, Open text chooser, simulated drop events, cancellation, invalid and duplicate data, checked folder paths, keyboard navigation, drafts across polling and reload, browser-only resources, mock handoff and login, start and stop, transcript export and shutdown. It checks the selected WCAG A/AA rules automatically on captured screens. This is not a complete manual accessibility audit. Picker replies, desktop launch responses and the sign-in UI are simulated. The tests do not drive personal desktop chats.

For an additional Mac-only check, run `python3 scripts/picker_smoke.py '/path/to/L-Bridge.app'` from the exact checkout that built the app. It opens the real system folder chooser in a temporary profile. Leave it untouched. The test verifies that a second dashboard cannot open a competing dialog and that stopping the test service closes the first one. Manual Choose and Cancel still need a person.

The full suite follows simulated system changes, checks both manual overrides, changes text size and motion, synchronizes two tabs, rejects a failed save and resets the display. It checks a draft selection, a running task and unsaved workspace settings during those changes. The Go tests reopen a saved profile on another port and verify first paint, invalid data and failed writes.

Optional tests use explicit fixtures.

- Add `--local-server builtin --local-model qwen3-0.6b` for the offline Mac edition. This also checks the input limit, child process cancellation, absence of a TCP listener, completion and shutdown.
- Add `--local-model MODEL_ID` to the second GUI command with a trusted test model already running under llama.cpp on port 8080. For Ollama or LM Studio, also pass `--local-server ollama` or `--local-server lmstudio` with a matching local model name. Run the same suite with `--browser webkit` or `--browser firefox` when the corresponding Playwright browser is installed. The suite sends only a synthetic keyboard-navigation question. It checks the private response and unsent draft. Unit tests cover request bounds, redirect rejection and model selection.
- `LBRIDGE_TEST_VAULT=1 go test -run TestDisposableNativeVault -count=1` creates, updates and deletes one random test-only item in the native vault. Use a test account. Never enter a real credential.
- On a Mac with Python 3.14 or later, `python3 scripts/cli_smoke.py EXE CLAUDE CODEX` takes absolute paths to the bridge and the two official CLI programs. It uses fresh home and configuration directories, synthetic keys, a local HTTP fixture and local proxy settings for child processes. The test supplies canned model events, verifies real MCP calls, observes role assignment and checks the returned transcript. It exercises client compatibility without paid inference.

## Build from a reviewed commit

The source ZIP is an allowlisted snapshot without Git metadata. To run the release builders, use a Git checkout of the release and commit any intended source changes first. If working from a snapshot, review its contents, initialize a new local repository and commit it. That produces a new build identity. For ordinary development, `go build .` works directly from the source snapshot.

```sh
python3 scripts/build.py /path/to/new-windows-output
python3 scripts/build_mac.py /path/to/new-mac-output --universal
python3 scripts/compact.py /path/to/downloads --windows /path/to/new-windows-output --mac /path/to/new-mac-output
python3 scripts/compact.py /path/to/downloads
```

Both package builders verify the exact Vosk Browser and English model SHA-256 values in `scripts/speech.py`. For offline packaging set `LBRIDGE_SPEECH_ASSETS` to a directory with the two original archives named `vosk-browser-0.0.8.tgz` and `vosk-model-small-en-us-0.15.zip`. Release apps contain the generated resources. The source ZIP contains the reproducible recipe.

The Windows builder targets amd64 v1 with cgo disabled. The Windows build embeds a multi-size Explorer icon and File and Product version fields using the build-only winres dependency pinned in go.mod. Check Properties → Details on the EXE against `BUILD.txt`. Use the same Go patch version on each host when comparing builds. `go tool buildid release/L-Bridge.exe` should show the exact commit. The ID is a source reference. Compare SHA-256 separately to verify the actual file. The Mac builder requires macOS, Apple command line tools and cgo for the Keychain implementation. The Universal app contains native arm64 and x86_64 executables. Omit `--universal` on Apple silicon for a smaller arm64-only build. Both variants have ad-hoc signatures. Use a new, empty directory for each output. The staging step reads the committed Git blobs, ignores untracked files and refuses unexpected tracked paths, links, submodules and dirty tracked files. Each package carries the source commit. The Windows build compares executable contents across plugin and bundle locations.

For the optional offline edition, place the exact files listed in `scripts/offline.json` under `inputs` into a separate directory. Each input has its source URL and SHA-256. Use `python3 scripts/build_mac.py /path/to/new-offline-output --offline-inputs /path/to/inputs`. The builder reads the pinned manifest from Git, validates each input and extracts only the listed regular runtime files. It never downloads a model automatically.

Verify each SHA-256 manifest from its own directory. On Mac, use `shasum -a 256 -c SHA256SUMS.txt`. Inspect the extracted signature with `codesign --verify --deep --strict 'L-Bridge.app'`. Run `xcrun vtool -show-build 'L-Bridge.app/Contents/MacOS/L-Bridge'` to check the minimum OS target. Expect 13.0 for the standard package and 13.3 for the offline package. The builder also checks every bundled model runtime binary. The Mac executable prints its semantic version and source commit with `--version`. The dashboard and authenticated health endpoint also report the build.

The public stable inventory is `L-Bridge.exe`, `L-Bridge.dmg` and `SHA256SUMS.txt`. The Mac-only `compact.py` check requires the same clean source commit. It verifies the sorted two-space manifest, Windows build ID and disk image, mounts the image read-only and checks the app, application link, exact bundle inventory, build metadata, ad-hoc signatures and both deployment targets. Packaging also compares the Mac executable with the original Universal app and checks the standalone Windows copy against the build kit. The kit ZIPs, plugins and optional offline package are developer outputs. The older `verify_release.py` command checks the separate eight-file developer layout.

After publishing, download each asset without credentials. Compare SHA-256 values with the checked staging directory and GitHub’s asset digests, rerun `compact.py` on the downloads and check the latest stable endpoint.

## Windows and updater validation

The updater fixture substitutes the network and process boundaries and performs file operations in temporary directories. It tests stable version selection, digest and manifest errors, occupied or busy installations, authenticated stop, ownership changes, healthy replacement, a second digest check before launch and restoration of the program, project state, backup, chat history and display preferences. The rollback fixtures include an absent state file or backup, and a different process taking ownership. No update is downloaded into a real installation.

The Windows job builds from committed source and runs both the standalone EXE and the identical copy from the ZIP. To repeat this on Windows x64 with Chrome and Playwright installed, run `python scripts/build.py release` in a clean checkout with no previous release directory, then `python scripts/entry_smoke.py release/L-Bridge.exe`. Compare the printed SHA-256 with your local file before relying on the result for a particular build.

The check uses `--no-open` with an isolated Chrome session, a temporary profile and an ephemeral loopback port. It verifies the running executable and commit, Open text, simulated drops, invalid input, cancellation, Unicode paths, settings, restart and shutdown. A separate Windows job step exercises Credential Manager with a disposable item.

Before public distribution, check Explorer double-click, window appearance and keyboard shortcuts, native folder and secret dialogs, official desktop app registration, the separate plugins, runner process cancellation and a disposable upgrade and rollback on a clean Windows desktop. Review live provider and external-tool behavior separately with explicit permissions.
