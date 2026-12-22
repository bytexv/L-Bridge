# L-Bridge 0.6.0

- Work together passes a shared goal from the first contributor to a partner and back for a single answer. Cross-check and Compare are separate options. Easy shows each step and the planned request count.
- Managed projects default to parallel contributions. Cross-check waits for the selected agent’s work, then launches the other agent to check it. Continuing a project remembers the mode.
- Advanced shows current work and handoffs, guides runner and workspace setup, and records the lines changed by file saves. Preview checks the current file against the last bridge save.
- Return directly to a Cue result in Easy or preview the latest saved file in Advanced. Preserve drafts and assigned roles when navigating help.
- Skip the third request on a repeated contribution. Flag a final answer that matches either part.
- Keep completed work on interruption. Ignore unchanged file writes and reject writes that omit content.

# L-Bridge 0.5.0

- Start in dark Easy Chat. Switch to Work or Code, use Light or System, and choose your default task and send keys in Settings. Easy and Advanced remember your choice.
- Ask one agent, have a second agent review a draft or compare separate answers. Pair supported thinking levels, set each independently or choose one-time Fast where available. Connect Ollama, LM Studio or llama.cpp for local replies.
- Let agents choose specialties or assign your own. Confirm optional text subagents and the total number of requests before sending. Review their notes and counts.
- Explore the new Usage tab in either mode. Graph reported tokens, token share, plan percentages and activity. Filter by agent and period, search chats and projects, and compare both current plan readings and their rounded average.
- Use Cue to follow answers and dictate changes to selected text. In projects you can also review and approve a screen crop. English dictation runs locally and always leaves a draft.
- Choose project folders, review text files from Open or drop, set permissions and watch tasks. Delete a saved chat or project without removing workspace files.
- Connect Claude Desktop and Codex to project tools through reviewed MCP setup. Managed CLI runs have separate controls. Configure optional provider credentials with platform vaults or session-only access.
- Download one Windows EXE or one Universal Mac disk image. Explore sample handoffs on the [website](https://bytexv.github.io/L-Bridge/). Review terms and privacy in the app.
- Keep the stable profile from v0.4.2. Preview profiles stay separate. The Windows helper checks both asset digests and the checksum manifest, protects running work, and restores profile files after a failed start when it is safe to do so. [Upgrade and recovery](docs/GUIDE.md#recovery-and-updates)

# L-Bridge 0.5.0-rc.3 — Speak to Change

- Keep a live goal in a floating SPC window. Follow activity, browse project text, mark an exact passage or select a region of a screenshot or supported window. Refresh a stale passage before sending.
- Dictate English prompts locally in new goals, shared directions, local review and SPC. Review or cancel before sending.
- Select Claude Code and Codex models independently for managed teams. See plan readings when available, reported models, cache usage and separate run token totals.
- Read Codex account limits and model availability on request. Connect one optional Claude Code status line without editing its default configuration.
- Reach System, Light or Dark directly from the sidebar or the first panel in Settings.
- Preserve the previous candidate profile, approval controls and stable update channel. Bundle checksum-pinned speech resources with the app.

# L-Bridge 0.5.0-rc.2 — Desktop connection setup

- Double-click the Windows EXE or Mac app for a dedicated desktop window. Closing it keeps the local bridge available to connected apps. Choose Settings → Stop local bridge to end the session.
- Copy a goal message as soon as one app responds. Add another app from Connections whenever you need it.
- Switch button labels and backgrounds together when the system changes theme.
- Use one Universal Mac download on Intel and Apple silicon. The offline edition remains Apple silicon only. Packaging verifies each architecture and its minimum macOS version.
- Choose Connect my apps. Review the detected apps and confirm once. Setup preserves unrelated settings, makes local backups and never sends a chat or force quits another app.
- Check saved settings and recent MCP responses independently. Remove a connection from the same screen. Manual registration, desktop plugins and managed CLI runs remain available.
- Keep service ownership checks during Windows updates. Verify the updated service before opening the new window.
- Allow independent locked profiles to pick free ports without interrupting each other.

# L-Bridge 0.5.0-rc.1 — preview

- Match the device theme automatically, or select Light or Dark in Settings. Adjust text size and motion independently of your goals. Display preferences follow the local profile across tabs and restarts.
- Start directly in a goal editor. Review text files from Open text or drag and drop. Select an existing workspace through Browse or an absolute path.
- Use keyboard-accessible views, task evidence and summaries without losing a draft or cursor when new messages arrive.
- Open Claude and Codex desktop apps independently or together and send a manual MCP starter. Managed runs still use the official CLI programs.
- Review a draft with the optional built-in Qwen3 model on Apple silicon or connect Ollama, LM Studio or llama.cpp. Choose what to add to the draft.
- Authorize optional provider keys through a masked system dialog. Use Keychain on Mac, Credential Manager on Windows or session memory. Keys require fresh authorization after restart.
- Preserve a recovered Codex turn after a transport retry. Keep stop controls and task ownership checks. Start new goals with file access and require an explicit choice for commands.
- Elect a single launcher when both adapters reconnect. A pending second launch can no longer reopen the bridge after a stop. Shutdown retries a blocked Windows endpoint cleanup and leaves replacement services alone.
- Package an Apple silicon app and a Windows x64 EXE from reviewed Git blobs. Verify the published checksum manifest, asset digests, owned service and rollback before accepting a Windows update.


# L-Bridge 0.4.2 — Desktop connection recovery

- Keep the desktop plugin running after an oversized request. Split the content and continue in the same chat.
- Recover when the service disappears before an edit connects. Check the outcome manually if an edit was already sent.
- Keep the open dashboard form intact during a connection outage. Retry immediately, or reopen the executable when the tab needs a fresh sign-in link.

# L-Bridge 0.4.1 — Auto switch, plugin reliability and progress

- Add per-goal Auto switch (off by default) for Start Team: hand remaining work to the surviving runner after a peer failure or unavailable executable.
- Transfer unfinished task ownership and preserve shared context/evidence; explicitly label solo completion without inventing peer approval.
- Preserve stop controls, budgets and uncertain-MCP-edit review; stop if both runners fail.
- Add an Estimated progress bar based on task completion; wait for a task plan and reserve 100% for confirmed completion.
- Retry bounded read-only adapter requests after interrupted connections and refresh explicitly rejected desktop service tokens; never replay an uncertain mutation.
- Wait for a competing adapter's startup instead of treating an early contender exit as a disconnected service.
- Raise authenticated adapter/HTTP request limits to 8 MiB so valid escaped file content does not close the plugin connection.
- Send periodic progress notifications during long MCP calls when supported by the host.
- Preserve the tail of runner errors to keep the useful final error message visible.

# L-Bridge 0.4.0 — web research, recovery and updates

- Optional per-goal web research: Claude WebSearch/WebFetch and Codex live search, with shared source handoffs.
- Continue task starts a new attempt from the saved goal, tasks, conversation and prior error; retain the last ten attempts.
- A failed runner lets its peer finish its bounded turn instead of abruptly cancelling a possible edit.
- Persist request errors and unsent message drafts in the interface.
- Refuse continuation until uncertain MCP edits have been reviewed.
- Bound MCP writes by their request deadline, including a server that stops reading.
- Keep a previous valid state backup before saving.
- Reject slash-rooted file paths consistently on Windows as well as Unix.
- Add the Windows GitHub updater, GUI action, --update and Update L-Bridge.cmd; verify download digest, preserve state, keep a previous EXE and attempt startup rollback.
- Publish generic setup, privacy and recovery documentation with release download links.

# L-Bridge 0.3.0 beta — easier Windows setup

- First-run setup cards with Install, Sign in and Check connections buttons.
- Visible Windows setup/login windows; official native Claude installer and Codex npm installer.
- Node.js download guidance when Codex prerequisites are missing; Node discovery after installation.
- Plain MCP connection form; Roblox preset saved immediately; advanced JSON remains available.
- Check connections saves edited settings before probing agents.
- Direct portable EXE distribution alongside both desktop plugin packages and source.
- Existing port recovery, shared tool receipts, editing leases and tutorial settings retained.

# L-Bridge 0.2.1 beta — startup and connection recovery

- Recognize an authenticated older service instead of attempting to bind its occupied port.
- Offer a graceful restart during Windows upgrades, or reopen the running version if declined.
- Add Restart L-Bridge.cmd, Stop L-Bridge.cmd, --restart and --stop.
- Reuse compatible running services and handle simultaneous plugin connections.
- Select a free loopback port if another application occupies the default.
- Hold an OS-owned service lock per data folder, released on normal exit or crash.
- Include the GUI data directory in copied MCP configurations.
- Use authenticated lightweight readiness checks and clearer connection errors.
- Restrict endpoint URLs to loopback; do not follow redirects or stop unverified processes.
- Explain that closing the browser tab leaves the service running.
- Preserve existing saved goals and messages during restart.

# L-Bridge 0.2.0 beta

- Start Team launches Claude Code and Codex from one goal in the GUI.
- Automatic bounded rounds, stop/pause cancellation, interrupted-run recovery, and provider failure reporting.
- Live agent status and bounded activity feed; token usage is shown only when reported by runners.
- Shared local stdio MCP connections, with a Roblox Studio preset and per-goal access selection.
- Exclusive editing leases protect read/edit/test sequences; shared receipts preserve text and images for peer review.
- Ambiguous tool outcomes block further calls until the user reviews and reconnects; warnings survive restart.
- Scoped temporary adapter credentials, separate runner working directories, and no automatic restart after a crash.
- Built-in eight-step walkthrough and contextual information icons, with a persistent browser setting to hide/show help.
- Existing manual desktop plugins and v0.1 goal data remain supported.

Start Team requires installed, signed-in Claude Code and Codex CLI. The Windows executable does not include model runtimes or provider accounts. See README.md and TESTING.md for setup and verification limits.
