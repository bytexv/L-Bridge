# Local data and access

## What stays on this computer

L-Bridge uses the `L-Bridge` folder in your operating system’s user configuration directory. This is the same profile as v0.4.2. Prerelease profiles under `L-Bridge RC` stay separate. Settings shows the exact path. `LBRIDGE_HOME` or `--data-dir` overrides it. Keep the profile outside shared folders and source control.

- `appearance.json` holds the profile’s Easy or Advanced mode, theme, text size and motion choice. The window gets these display preferences with the initial local page. They stay separate from project snapshots and exports.
- `easy.json` contains Easy chat preferences and sent conversations, including prompt text, selected passages, roles, helper notes, model choices, contributions, shared answers, Cue origin, request times and reported token counts. This file is readable by accounts and processes with access to your profile.
- `state.json` contains goals, settings, workspace paths, runner history, messages, handoff sync status, summaries, task evidence and file change metadata. A bridge save records the file path, author, times, hashes, byte counts and available changed line ranges. The change record contains no copy of the file text. The preview reads current text on demand. `state.json.bak` holds the previous valid snapshot. An update can create additional local backups.
- `workspaces` contains new project folders. A folder you select already exists independently. External tool receipts may include images and private output.
- `endpoint.json` is the private connection record for the running service. It contains a random bearer token. The native window receives it in memory. The optional browser view uses the initial URL fragment and removes it from the address bar. Reopen L-Bridge if a window loses its connection. Keep launch links, profile files and screenshots of credentials private.
- The desktop window uses a private WebKit data store on Mac or a separate temporary WebView2 data folder on Windows. Windows cleanup is best effort if the runtime is still using the folder. Unsent drafts and temporary choices such as help visibility can disappear when you close the window. Export produces a goal transcript with paths, messages and receipts. Review it before sharing.
- A text import reads one selected document in memory. The resulting draft is editable. Selecting a file does not upload it or start work. Hidden names and common key-file extensions are rejected, but a normal text file can still contain secrets.

## Easy chats and Cue

The website shows scripted examples. It has no prompt submission, analytics, microphone, storage or connection to your local bridge. Its host handles ordinary web requests. Following a download or external link takes you to that service.

Chat, Work and Code send text through the selected CLIs or local servers. Each receives the new prompt, its role, and up to eight recent successful exchanges of its own in that chat. Local history also requires the same model. A new model for the same cloud provider may receive that provider’s prior exchanges. L-Bridge does not automatically supply a project or file tools in Easy. Only text you choose to promote is copied to an Advanced project draft.

While an Easy turn runs, a temporary preview may show the latest user-visible text message from the selected runner. This preview is excluded from saved chat history and peer prompts. Completed contributions are saved with the conversation.

Work together sends the first agent’s current contribution and reported role to its partner, then sends both contributions back to the first agent for integration. Cross-check passes the draft and reported role to a reviewer. Compare keeps the answers separate. Optional subagents send an extra copy of this prompt to the matching provider. Each helper’s notes go to its own primary agent. Contributions and drafts can reflect those notes. A local and cloud pairing requires confirmation. The local server controls its logs and any upstream routing.

Cue passes the draft to its new window with a one-use identifier. Unclaimed handoffs expire after one minute. Selected passages appear above the composer. Sending includes the passage in the saved prompt. The project version of Cue has additional file and screen controls described below.

Delete a chat or project through Chats and projects. Project deletion keeps the workspace files. Deletion removes the record from current history. It cannot recall provider requests, exports, OS backups, update recovery copies or content already visible in other windows. Chat history is excluded from project exports and MCP project listings.

## Desktop connections

Choosing **Connect my apps** checks the two desktop registrations and whether an app is open. Reviewing Connections reads the relevant local settings files. Only the status, L-Bridge command, destination and approval information are returned to the interface. L-Bridge receives no host account credentials through the setup form.

Confirming a connection or its removal changes the selected host’s settings. Existing files get uniquely named, private backups in the same directory. These are complete local copies and may contain unrelated secrets. A hidden setup lock coordinates changes. Keep the backups private and remove obsolete copies after verifying setup. No host settings or backups belong in a project export.

Desktop hosts can start the adapter in the background, list available goals and request bridge tools. Scope the profile accordingly. The adapter periodically signals its role to an already-running local service after a handshake. Only a per-role last-seen time is held in memory. This check sends no chat content and never starts an agent. Stopping the service ends its session. A later explicit tool call can start it again.

## Accounts and keys

CLI sign-in is managed by Claude Code or Codex. L-Bridge does not collect account passwords or expose login output in the dashboard. For optional API keys, the dashboard sends an operation, a provider and a runner approval fingerprint. Key entry takes place in a separate masked OS dialog. The UI receives only the mode and outcome.

Remembered keys use macOS Keychain or Windows Credential Manager. They are scoped to the profile path and provider. The service keeps an enabled key in memory until you disable it or stop the service. Closing the tab leaves that service running. Save failures fall back to session use when a key is available. Other systems support session use only with a suitable masked dialog. If the dialog is unavailable, use CLI sign-in.

Each approved runner receives only its matching API key through its process environment. L-Bridge checks the resolved executable and launcher contents before use. An update to that runner may require another approval. Only authorize trusted software and check its own provider, proxy, logging and account settings. A process running under your user account may be able to inspect other processes. The OS and provider tools have their own security and retention policies.

L-Bridge does not put configured keys into goal data, command arguments, URLs, dashboard JSON, exports, or release files. It rejects direct echoes of active keys in runner events and tool inputs. Never paste secrets into goals, tool arguments, logs or model prompts. No filter can detect every transformation or unrelated secret in project text. Remove a key before deleting or moving the profile. To revoke a key at its source, use the issuing provider's account controls.

## Model usage, voice and previews

The profile stores managed model choices and reported run counts. Each provider's plan windows, model catalogs and any account lifetime total are temporary. Checking models, status or plan usage can contact the relevant provider through the installed CLI. Managed Claude Code runs can report limits. An optional status line reads only the five-hour and seven-day percentages and reset times from one Claude Code session. It uses a temporary settings file in the profile. Disconnect removes that unchanged file and ends the link. No account check sends a prompt. Dashboard links open the provider website.

Usage graphs are built locally from saved chat titles, project titles, timestamps and reported counts. The report is available to the authenticated dashboard. It is excluded from MCP tools, project exports and the public website. For each plan, the latest 96 readings stay in service memory. For each project, the latest 100 completed local reviews contribute only their start times, provider and token counts for the session. Stopping the bridge clears these temporary samples. The report does not read private desktop app history or send a prompt. Check usage or refresh your models to request new readings from the provider.

Microphone capture is opt-in for each recording. L-Bridge processes audio in memory with the bundled English recognizer. Finishing adds words to an editable draft, subject to the same draft and message handling as typed text. L-Bridge does not upload or save the audio. Normal operating system permission decisions may persist. Cancel or Escape discards a recording.

Cue project previews are local. The single-window picker is optional. L-Bridge does not send a full preview or record screen audio. On Send, a selected text excerpt, location or image reference becomes part of the saved conversation, including applicable exports. If you confirm a crop, the bridge holds a re-encoded JPEG in memory for up to 15 minutes, accessible to joined agents on that active goal. It is excluded from the saved profile, backups and exports. Revoke access in the sending window or stop the service to prevent future retrieval. Agents and their providers may keep a copy or repeat content after retrieval. Review selections for confidential material.

## What can leave the computer

- Connected desktop chats and managed CLI runs may send prompts, relevant files, history and tool results to their providers. Opening a desktop app only requests launch. You select the chat, send each starter and manage the host's tool approvals. A manual host connector can discover live goals in its profile. Use a separate profile for unrelated projects.
- **Web research** enables provider search and, for Claude, page fetching. Disabling web research does not block the network for programs, desktop apps or external tools.
- In Advanced, the optional offline Mac edition checks its bundled Qwen3 and llama.cpp assets before use. A short-lived process receives the question through a private Unix socket. Its environment omits your account keys and its output logs are discarded. The question and answer are not saved to the goal by this action. Adding a reply to a draft puts it in tab storage. Sending shares it with the goal.
- Advanced local review uses fixed loopback addresses. Refresh lists models. Ask sends the selected model name, the text you review and a short instruction. No provider key, tool definitions, workspace files or chat history are automatically attached. The local server may keep logs or route requests elsewhere. Trust its configuration and disable cloud features before sharing private material.
- Windows setup and update tools contact their respective publishers when you request installation, sign-in or an update. The updater fetches release metadata and verified assets from the official GitHub repository.

## Access and stopping

Bridge file tools stay in the selected workspace and reject symlinks. Writes require the expected file hash. **Files + commands** allows programs and enabled MCP servers to act with your OS permissions, including outside the folder. Testing a trusted connector starts its configured program. Desktop hosts can have additional permissions independent of L-Bridge.

Pause or stop from the workspace. Inspect files and external tools before continuing after any interruption. Stopping a process cannot undo earlier edits or cancel work that an external service has already accepted. Treat task progress, completion votes and reported token counts as information to review. The action allowance is not a spending limit.
