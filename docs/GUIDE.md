# Using L-Bridge

[Get L-Bridge](https://bytexv.github.io/L-Bridge/) · [Downloads and checksums](https://github.com/bytexv/L-Bridge/releases/tag/v0.6.0) · [Upgrading](#upgrading) · [Keep an RC profile](#keep-a-preview-workspace)

## First launch

Save `L-Bridge.exe` on Windows x64 in a folder you plan to keep. Windows uses Microsoft WebView2. On macOS 13 or later, open `L-Bridge.dmg`, drag L-Bridge into Applications and eject the image. The same app supports Apple silicon and Intel. Check the [download](#verify-a-download) first.

Open L-Bridge. A fresh profile starts in **Easy → Chat** with a dark theme. Closing the window leaves the bridge available for desktop clients. Use **Advanced → Settings → Stop local bridge** to quit the service. Open the app again to return. A browser view is available with `--browser`. Keep its private launch link to yourself.

## Easy mode

**Chat, Work and Code are text only.** Opening a text file adds its contents to your draft. The agents cannot save changes to that file from Easy. Choose **Use a project** for a folder and review access before creating the project.

1. Choose **Connect agents**. Install and sign in to the relevant [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli/) command-line app. Choose **Check sign-in**. For a local-only chat, open **2 models → Local**, choose your server and select **Find models**. [Local setup](#other-local-models)
2. Pick **Chat** for a question, **Work** for a draft or plan, or **Code** to discuss code. Use the model button to search. Choose **Only** for a single agent. A checkmark removes one of two selected agents. The provider’s default is available without a model check. **Check models** asks the installed tools for their supported options. This can contact your provider without sending the draft.
3. Type a prompt, click **Dictate** or select **+ → Open text**. You can drop one UTF-8 document directly into the composer. Review what you’re about to share. Press Enter to send. Shift+Enter inserts a line break. Stop cancels remaining requests, including a pending handoff or final integration. A provider may already have processed a request.
4. Follow the three stages of a shared answer. Select a stage to inspect the work. Live steps show elapsed time and the latest visible runner message when available. Some tools only return a reply at the end. In-progress previews stay in memory and are excluded from the handoff. Open **Handoffs** for the two contributions, then copy or promote the shared answer below. Each agent sees up to eight recent exchanges from its own history in this chat. The same local model must be selected for its history. Long context or drafts can be shortened.
5. Use **Cue** to follow a chat and request a focused change. Select text in an answer in the Cue window. The passage appears above the input. Type or dictate what should change, inspect the selected text and send. Remove the selection to ask a general question. Scrolling back or selecting text pauses automatic scrolling. Choose **Follow latest** to clear the selection and return to the newest reply. Opening Cue never sends a prompt. Use **View Cue result** in the main window to jump back to the exact answer, including a chat started in Cue. Other unsent drafts stay in their original window. Sent Cue turns are marked in chat history.

### Roles and subagents

Select the collaboration control beneath the prompt. It shows the total number of planned requests, including any optional subagents. Each cloud call can use plan capacity or incur charges. Choose **Swap order** to change who goes first.

- **Work together** is the default for two agents. In three requests, the first agent starts one part, the second receives that work and adds a complementary part, then the first receives both pieces to produce one shared answer. With a mixed pairing, both agents can receive the other’s current contribution. A failed step leaves the completed work available and skips dependent calls. Long handoffs may be marked as excerpts.
  If the second agent copies the first contribution, L-Bridge keeps both replies and skips the third request. A final answer that matches an earlier contribution is flagged. This checks for repeated text only. Open the handoffs to judge how well the answer uses each part.

- **Cross-check** uses two requests. One agent drafts a complete answer and the other checks it. If the draft fails, the second answer is labelled independent. Older draft-and-review conversations appear here.
- **Compare answers** gives each agent its own request and keeps their new replies separate. Two local servers take turns. Select **Only** on a model for a single response.

Open **Roles**. **Agents choose** asks each agent to name its specialty as it answers. The next participant in a handoff can see the reported role. If a model omits a role, L-Bridge shows the answer without inventing a title. **I’ll assign** lets you set each specialty yourself. The assigned role is a text instruction. It grants no tool permissions.

**Subagents** are optional, extra L-Bridge requests. Choose one to check assumptions and two to add an edge-case check. Each receives only this prompt and returns brief notes to its own primary agent. Helpers use that agent’s requested model and effort at standard speed. Each provider can have up to two helpers for one send. The confirmation shows the total request count before any work starts. Expand the helper row for notes, progress, failures and token counts. Additional requests can increase costs. The counters cover helpers launched here. Private activity inside an external app is unavailable.

### Thinking, speed and usage

- **Uniform** pairs matching levels the selected tools report. Quick uses low, Balanced uses medium, Deep uses high, Extra deep uses extra high, and Maximum uses max. A model without effort controls uses its own settings. Choose **Individual** for different levels or options unique to one model. Auto uses the provider default.
- **1×** opens speed controls. Check models, choose a compatible model and opt into Fast separately for each agent. Fast can use extra credits. It clears after one send and does not carry to Cue. Access depends on the installed CLI, organization, account and provider. A requested speed or model is never a guarantee.
- **Top right** shows used plan percentages, with the shortest matching window preferred. The average uses unrounded readings with equal weight, rounded to the nearest whole percent. For example, 24.6% and 51.4% give 38%. Open Usage to see periods, timestamps, L-Bridge subagents and reported input/output tokens. If readings cover different periods, both periods appear. A missing or expired reading, or API billing in place of a subscription, leaves the average blank. [Set up plan readings](#models-and-usage)

### Usage graphs

Open **Usage** beside Code or in the Advanced sidebar. Choose **All agents**, **Claude**, **ChatGPT** or **Local**. The last 7, 30 or 90 days include today. **All time** includes the records you still have in this profile.

- **Tokens** adds reported input and output, including L-Bridge subagents. It counts cache tokens once. A dash means the client supplied no count. Partial reporting leaves unavailable counts out of the total.
- **Share %** shows each agent’s share of the reported tokens in that time interval. With one agent selected, the graph still compares that agent to all providers. In the table, **Share** compares each record to the token total at the top. Filtering the list by title or type leaves the comparison total unchanged.
- **Plan %** plots actual usage readings for the current limit window of each cloud agent. Select a point or press the arrow keys for the time and percentage. A single check makes one point. New observations in a later minute add to the graph. A reset starts a new line. Local models and API billing have no subscription reading here.
- **Activity** counts a prompt once even when both agents answer. Each managed project attempt counts once. Local project reviews include the latest 100 completed reviews per project in this session. Chats and projects count when created or used during the selected period. Filtering by agent requires a matching entry.
- **Plan usage** shows each provider’s current reading separately from your date and agent filters. The chart and small trend lines use up to 96 observations per provider in memory. They start fresh when the bridge service restarts. The rounded average is a quick comparison. Each provider enforces its own plan.

Point to a bar or select it with the arrow keys. Home and End jump to either end. Dates use your computer’s local time and the start of each request. Longer periods group several days per bar. Search the breakdown or sort by token count. Open any title to return to the original work. Demo goals, deleted records and private desktop conversations are excluded. The totals describe retained L-Bridge activity and may differ from a provider’s bill.

### Settings, history and deletion

The gear opens **Easy settings**. Choose your theme, text size and motion preferences, a starting task, whether to compare by default, the Enter key behavior and token visibility. If Enter adds a line, use Command+Enter or Ctrl+Enter to send.

Open **Chats and projects** to search saved titles, resume a conversation or delete a record. Confirm the exact title. Deleting a project removes the L-Bridge record and in-memory crops for that goal. Its actual folder, private backups and external exports remain. Deleting a chat removes its local history. Provider retention is separate. Easy history is limited to 200 conversations, 100 prompts per conversation and 16 MiB for the profile. Copy important answers before deleting a chat.

## Advanced projects

Switch to **Advanced** for goals, project files, desktop clients and approved tool access. A new goal can use agent-chosen roles or assignments you type for Claude and ChatGPT. **View sample** opens a read-only example. **Use a project** from Easy and **Project** under a reply copy text into an editable, read-only goal proposal. Review it before creating. Creation alone starts no agent.

Use **Guide** in the top bar to look up models, usage, dictation and Cue. See **Settings → Learning & help** for the walkthrough.


### Appearance

Choose **System**, **Light** or **Dark** just below the L-Bridge logo. The same choices appear first in **Settings → Appearance**, even before creating a goal.

- **System** follows the light or dark preference reported by your device. A change takes effect while the app is open. Choose **Light** or **Dark** to override it.
- **Text size** offers Standard, Large and Extra large. Adjust this independently from the window size.
- **Reduce motion** turns off transitions. If your device already requests less motion, L-Bridge honors it automatically.
- **Reset appearance** restores Dark, Standard text and the device motion preference. It leaves goals, accounts and permissions alone.

Use Tab to reach the theme choices and the arrow keys to switch. Edits take effect immediately. Other windows using this profile pick them up on refresh. If a change cannot be saved, L-Bridge restores the last saved choice and shows a message.

### Text and folders

- Type the instructions, select **Open text**, or drop one UTF-8 document on the instructions field or drop area. Plain text and Markdown work. The full instructions must fit in 32,000 bytes. Review the draft after importing. Choosing the same unedited text twice leaves one copy.
- Use **Browse** to select an existing directory. Alternatively, paste or drop an absolute local path as plain text. The app checks that the directory exists. A folder dragged directly from Finder or Explorer may have no usable path in a browser. Use Browse in that case. Blank creates a new workspace.
- Cancel leaves the existing draft, access and folder intact. No file selection, drop or goal creation launches a model.
- Files can contain sensitive data or instructions from other people. Review them before sharing. The bridge rejects common credential filenames but cannot judge the contents of every document.

### Access and limits

Read only permits inspection through bridge file tools. Read + write files is the default for new goals. Files + commands permits local programs and enabled shared tools with your OS permissions. A workspace path sets their starting directory. Programs can access other files and networks.

The default allowance is 120 bridge work actions. Updates, writes, command and tool starts, and completion votes consume actions. Reads, joins and syncs do not. Raise the allowance in Settings and resume if it runs out. This limit does not control a provider bill. Model usage appears only when reported by a runner.

**Web research** is off by default. Enabling it permits Claude web search and fetching and Codex live search where supported. **Auto switch** is optional. If one managed CLI fails, the remaining runner may take ownership of unfinished work. Solo completion is labeled and has no second-agent review. Neither option starts work.

## Desktop apps

Choose **Connect my apps** beside your new goal, inside a goal or under **Connections**. Installed apps are preselected. Clear either checkbox to skip it. If an app is missing, follow its official download link and check again. Setup is optional. You can write a goal or use a local model without connecting anything.

Keep L-Bridge where you plan to use it. Review **What will change?** for exact paths. Choose **Connect & open** to save and request a launch. Clear **Open apps after setup** to save only. If an app was open already, save your work and quit it completely, then reopen it. L-Bridge never force quits your apps. In a new local chat, enable L-Bridge if asked. Keep the host’s normal tool approval settings.

**Configured** means the settings file contains this copy of L-Bridge. A recent response means an MCP client for that role initialized or requested tools within the last 25 seconds. This check does not establish account sign-in or approval for a specific tool. If you see **Waiting for app**, open a supported local chat, check that the L-Bridge tools are enabled and make sure that the signed-in app uses the same profile. Some managed installations restrict local tools. Use **Check again** to reread the settings.

Select a real goal. **Copy goal message** appears when at least one app responds. Paste the message into each chat you want to use, review it and send it yourself. To add a second app later, choose **Connections → Connect my apps**. Each host decides when a conversation runs. A manual connector can list the goals in the configured profile. No keys or cloud account credentials are needed by L-Bridge for desktop setup.

**To disconnect**, use **Connections → Remove** for the selected host, confirm and fully restart the host. Each modification of an existing configuration creates a private backup alongside it. Expand **Backup locations** after setup. Backups can contain other servers’ secrets. If manual recovery is necessary, fully exit the host and compare the backup to the current file before restoring any entry. Removing a connection keeps your goals.

The usual files are `~/.codex/config.toml` (or an absolute `CODEX_HOME`), and `~/Library/Application Support/Claude/claude_desktop_config.json` on Mac or `%APPDATA%\Claude\claude_desktop_config.json` on Windows. Use **Manual setup and host guides** if your desktop app uses a different profile or a remote environment such as WSL. A conflicting entry is preserved. Remove or adjust it in the host before retrying. If you plan to move L-Bridge, disconnect first, move it, then connect again.

### Open apps and manual setup

Use **Connections** for manual handoff. Choose **Claude**, **Codex** or **Open both** on macOS or Windows. L-Bridge asks the OS to open installed desktop apps. Codex may be part of the ChatGPT app. A launch request does not verify sign-in, select a chat, send text or start a turn. A missing app leaves the other launch available. Use the CLI route if an app or account lacks local MCP support.

1. **Claude Desktop** — In Connections, review the generated JSON. Merge the `l-bridge` entry into the existing `mcpServers` object in the local desktop configuration. Preserve other entries. See the [Claude Desktop local MCP guide](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop). Windows users can instead install the supplied MCPB where supported.
2. **Codex** — Review the generated TOML. Merge the `mcp_servers.l-bridge` table into the configuration used by the local Codex app. The usual user file is `~/.codex/config.toml`. Keep other servers. Use a local project that supports MCP. See [Codex MCP configuration](https://developers.openai.com/codex/mcp/). On Windows, the provided local plugin source is an alternative for hosts that support it.
3. Use one connector per host. Fully restart the host after changes. Check the tool list and retain host approvals. Select a live goal in L-Bridge. Use **Copy host starter**, review the text and send it yourself in each connected chat.
4. Watch each agent join. If a host stops generating, resume it there. L-Bridge cannot wake an idle desktop conversation. A copied starter identifies the selected goal. A manual connector can list the live goals in its profile.

The generated configuration uses the current absolute executable path and data directory. Regenerate it after moving either. On Windows, packaged plugins include their own executables. Upgrade those separately and restart both hosts. The standalone EXE updater does not replace installed plugin binaries.

## Managed runs

In **Team & tools**, install [Claude Code](https://code.claude.com/docs/en/setup) and [Codex CLI](https://developers.openai.com/codex/cli/). Follow the official installation guide on Mac. Windows offers explicit installation buttons. Codex installation through npm requires Node.js. Installation is separate from account authorization.

Choose **Sign in** for each installed CLI, complete the provider's own flow, then **Check connections**. macOS delegates browser sign-in to the CLI. Windows opens a setup window. Terminal login is also available with `claude auth login` or `codex login`. Desktop sign-in may be independent. The check runs each CLI's version and sign-in status commands. It does not validate an API key, account quota, model access or billing.

If an executable is missing, expand **Advanced agent settings**, enter a trusted full executable path and save. Finder may have a smaller search path than Terminal. Choose optional models separately in **Models & limits**. Save runner changes before checking or granting key access.

Choose **Team mode** beside **Start Team**. Changing the selection leaves the runners idle until you explicitly start or continue the project.

- **Work together** is the default. Claude Code and Codex run in parallel, claim complementary tasks and exchange work through a shared task board, handoffs and files. Each round starts with an updated snapshot.
- **Cross-check** lets you choose **Claude first** or **Codex first**. The first agent works, then the second sees that round’s contribution and checks it. A failed or empty first turn skips the check. If both agents have not joined yet, the first returns on the next round to confirm the checked result. A check can take two rounds even on a small task.
- **Continue task** starts from saved work and defaults to the last run’s mode. **Previous attempts** lists each attempt’s mode, status, models and available token counts, newest first. The regular round limit and per-turn timeout still apply. Neither selection changes the folder, access, models or Auto switch. A solo fallback cannot provide a second opinion.

**Start Team** starts new Claude Code and Codex processes. Each turn gets the goal, summary, tasks and recent directions. Runners use scoped bridge tools and temporary working folders. The bridge enforces the selected goal's permissions. Desktop chat controls remain separate. You can **Stop Team**, add a direction and **Continue task** later. If a provider fails, inspect the latest runner activity and the connection before continuing. Saved state survives restart. Interrupted work does not restart automatically.

### Models and usage

Open **Models & limits**. Pick **Claude** and **ChatGPT** separately, then **Save models**. The next managed run uses those choices with Claude Code and Codex. **Runner default** removes that override. Choose **Custom model ID** for a model your provider supports, including dated versions. Available models depend on the CLI, account and plan. Stop a managed team before changing choices. If another window saved first, **Reload saved** and review both selections.

Open a provider's model control on the goal to jump to its settings. The models in the official desktop apps are selected in those apps. A desktop starter cannot change them. Local review has its own picker.

- **ChatGPT**. Choose **Refresh from Codex**. The signed-in Codex CLI reads its available model list, reported plan windows and lifetime tokens when available. This makes a read-only account check without sending a prompt. Cancel a slow check or open [ChatGPT usage](https://chatgpt.com/codex/settings/usage). Supported calls are documented in the [Codex app server guide](https://learn.chatgpt.com/docs/app-server).
- **Claude**. A managed turn can report a limit, warning or percentage. For more detail choose **Connect Claude meter → Prepare command**. Review the command, copy it and run it in Terminal or PowerShell from a folder you trust. This opens an interactive Claude Code session with a temporary status line. Use that session normally. When the subscription supplies limits after a response, the meter reads the five-hour and seven-day windows. **Manage Claude meter → Disconnect** removes the temporary settings and stops these readings. Closing that Claude session also stops its updates. The link expires when the bridge service stops. Your usual Claude settings stay intact. See [Claude Code status lines](https://code.claude.com/docs/en/statusline), [model configuration](https://code.claude.com/docs/en/model-config) and [Claude usage](https://claude.ai/settings/usage).
- **Plan usage** shows the percentage consumed, reset time and last check when supplied. These are snapshots. API-key billing is separate. Compare the stamped readings with the provider dashboard if you switch accounts outside L-Bridge.
- **Run tokens** are the input and output totals the managed client reported for this goal. Cache reads and Claude cache writes are included in input once. A missing reading is shown as a dash. Partial totals omit turns that did not report. Saved runs cover the current attempt and up to ten retained attempts per goal. Private desktop chat tokens and conversation message counts do not enter these totals.

### Provider keys

For accounts billed through an API, open **Team & tools → Provider API keys**. Review the conditions of your provider account before enabling a key.

1. Select Anthropic or OpenAI. Choose **Session only**, **Save in Keychain** or **Save in Credential Manager**, as available. Check the runner paths in the confirmation. Cancel if any path is unfamiliar.
2. Enter the value only in the masked system dialog. The workspace never receives the value. The approved process receives the corresponding credential for managed CLI work. See [Claude Code authentication](https://code.claude.com/docs/en/authentication) and [Codex non-interactive authentication](https://developers.openai.com/codex/noninteractive/).
3. If saving is unavailable, L-Bridge reports session-only use. Session access lasts until you disable it or stop the service. After restarting, choose **Use saved** to authorize a stored key for the current runner. A changed runner needs fresh approval.
4. **Use CLI sign-in** disables key use for the service. **Remove key** also deletes the saved item for that provider and profile. Stop active work first. To revoke the credential everywhere, use your provider's console. [Privacy details](../PRIVACY.md)

## Local model review

No Claude or Codex account is required. Create a live goal, then choose **Ask local model**. The sample goal is a read-only tour.

### Offline Mac edition

The compact Mac download supports local servers. For an embedded model, [build the optional offline edition](../TESTING.md#build-from-a-reviewed-commit) on Apple silicon with macOS 13.3 or later. In a project, select **Built in · This Mac**. Edit the text and choose **Ask model**. This runs Qwen3 0.6B locally for one short review. The question can contain up to 6,500 UTF-8 bytes. The model is small, so check its suggestions carefully. It cannot inspect files, use tools, send messages or run the project.

L-Bridge verifies the bundled files before each request. The model loads on demand, uses a private Unix socket and stops after the answer, cancellation or normal shutdown. There is no extra TCP listener. If verification fails, reopen a trusted copy of the offline app. No fallback provider receives your text. The standard Mac and Windows downloads contain no weights. Stop the local bridge in Settings before switching Mac editions because they share the candidate profile.

The offline edition includes unmodified [Qwen3 0.6B Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) under Apache 2.0 and selected [llama.cpp b13335](https://github.com/ggml-org/llama.cpp/releases/tag/b13335) binaries under MIT. License texts and third-party notices are in `L-Bridge RC.app/Contents/Resources/OfflineReview`. Choose Show Package Contents in Finder to view them.

### Other local models

Start a trusted server on this computer and load a chat model yourself.

| Server | Loopback port | Setup reference |
| --- | --- | --- |
| Ollama | 11434 | [Local API compatibility](https://docs.ollama.com/api/openai-compatibility) and [disabling cloud features](https://docs.ollama.com/faq) |
| LM Studio | 1234 | [Local OpenAI-compatible server](https://lmstudio.ai/docs/developer/openai-compat) |
| llama.cpp | 8080 | [llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) |

Use an Ollama version that reports text generation in the [model details](https://docs.ollama.com/api-reference/show-model-details). L-Bridge checks this before sending the prompt. In LM Studio, load a language model first. L-Bridge uses the [v1 model list](https://lmstudio.ai/docs/developer/rest/list) to identify loaded language models and exclude embeddings and decision models.

Select the server, refresh its model list, choose an installed chat model, and edit the visible text. **Ask model** sends just that text, a short review instruction and generation settings. A local review has no bridge tools. You can cancel a pending request, though the server might continue computing it.

Inspect the preview. **Add to draft** appends it to the current goal's unsent direction. Edit it or delete it before you send. Closing the preview discards the answer. If you see no models, check the port, local server and model loading. Only unauthenticated loopback requests are supported. Cloud-labeled entries are filtered. The bridge cannot enforce what a local server does after receiving a request.

## Dictation

Choose **Dictate** under the instructions, conversation, local review or Cue prompt. Allow microphone access when asked. Speak in English while **Listening** is shown. Choose **Finish** to insert the transcript at the cursor or replace selected text. If you typed during capture, it appends to your new draft. Check names, code and punctuation before sending. Capture stops at 90 seconds.

**Cancel** or Escape discards the recording. On a denied request, check microphone privacy settings or type. Moving to another app page, hiding the document or closing the window stops capture. Audio is processed locally using bundled Vosk speech recognition. No speech account is needed.

## Speak to Change

1. Open a live goal. Click **Cue · Speak to Change**. The compact desktop window stays in front while you work. In browser mode a popup or an in-window view appears. Use the close control to return. Closing SPC leaves your existing goal and team running.
2. **Work** follows recent contributions and saved files. The **Open** line identifies the current preview. **Newer save available** lets you know when a paused file has changed. **Refresh** loads the new version and clears any pinned passage. Choose **Latest file** to open the newest file saved through the bridge. Selecting a file pauses following and keeps your typed direction. The activity line continues updating as you read. Pick a message, task, summary or goal from the list, or choose **Files** to open UTF-8 text inside the goal folder. File previews are limited to 512 KiB. Hidden paths and symbolic links are excluded. Select a passage with the mouse or Shift and the arrow keys. The label shows the source and line. Attaching a selection pauses automatic following. Choose **Follow latest** to return.
3. For a visual change, open **Screen**. Open or paste a PNG, JPEG or WebP screenshot up to 16 MB. Where available, **Share a window** uses the system picker. The native Mac picker requires macOS 14 or later. Windows support depends on WebView2. Only the local preview updates. No screen audio is requested. Click or drag to freeze and mark a detail. With keyboard focus on the image, use arrows to move the box, Shift with arrows to resize it and Enter to attach it. Escape stops a live preview. Close the preview to discard it.
4. Check any attached text and crop. Use the adjacent remove buttons to clear them. Type or dictate a direction. To include an image, confirm the exact crop displayed. Select **Send** or press ⌘ Enter or Ctrl Enter. If a file changed, **Refresh** and reselect the passage. Your draft remains available.
5. A direction is an ordinary shared message. It does not start a team, run commands, change permissions or click an external app. Agents read it at the next bridge sync or managed round. Resume idle hosts yourself. Use **Stop Team** for a managed run or **Pause** to stop new bridge actions. A pause cannot undo an external edit.

A selected passage up to 2,048 bytes becomes part of the message. The full message, including references, is limited to 8,000 bytes. The local service makes an approved crop available to joined agents on this active goal for up to 15 minutes through `bridge_files` with `op=selection`. At most eight live crops can be held. Access ends on expiry, service shutdown or **Revoke access** in the sending window. Copies already obtained by providers may remain. Some clients cannot display image tool results. Include enough text to identify the change.

## Reviewing work

Use the arrow keys, Home and End to move among Conversation, Task board and Saved files. **⌘ K** or **Ctrl K** switches goals. **⌘ Enter** or **Ctrl Enter** sends a direction. **Raw messages** reveals the original shared text. The summary is written by the agents. **Export** downloads a JSON transcript. Review paths and contents before sharing it.

**Saved files** lists the latest bridge save per path. Open **Save history** for authors, timestamps, byte counts and changed line ranges. **Preview changes** reads the current text through the same protected preview as Cue. When its hash matches the latest bridge save, changed lines are highlighted. Use **Jump to an edit** to move between separate changes. For a file longer than 1,200 lines, **Previous lines** and **Next lines** let you read the entire file. **Back to edit** takes you to the selected change. A horizontal dashed line marks a deletion. A newer bridge save leaves your place intact and adds a notice. Choose **Reload preview** to check the file again. If a file changed outside the bridge, the preview labels that fact and omits stale highlights. Removed line numbers remain available without saving deleted text. Large or complex edits show an affected range or byte counts only. Hidden, protected, binary and oversized files cannot be previewed. Commands, host tools and manual edits are outside the save history.

Each agent card shows its current claim and latest reported activity. **Handoffs** shows compact work sent using `bridge_send` with `kind=handoff`. **Shared** means a message is available. **Included in peer sync** means the partner’s sync contained the message. **Included in peer prompt** means a managed runner completed a turn that included the full handoff in its prompt. Neither receipt can establish that a model understood the work. Managed rounds also include the latest partner handoff even when other activity fills the recent message list.

Task progress is the share of listed tasks marked done. There is no percentage until a plan exists. New tasks can move the estimate down. The final 100% waits for completion confirmation. Inspect the evidence yourself. A second vote is required in normal two-agent work. Any further work resets completion votes.

## Shared tools and Roblox Studio

Use **Team & tools → Add MCP server** for a trusted local stdio server. For Roblox Studio, open the intended place, enable Studio as an MCP server in the Assistant settings, then choose **+ Roblox Studio**. Test the connection. This starts the configured program. Enable it for the selected goal and choose **Files + commands** before using it.

Agents use one shared connection and take an exclusive lease while editing. Receipts let the other agent review results. If an edit is interrupted, inspect the external app, stop the team and use **Reviewed · reconnect** only after checking the outcome. A connection retry must never repeat an uncertain edit.

## Upgrading

### Recovery and updates

Version 0.6.0 uses the **same stable profile as v0.4.2**. Find it under **Settings → Local data**. Defaults are `%APPDATA%\L-Bridge` on Windows, `~/Library/Application Support/L-Bridge` on Mac and `$XDG_CONFIG_HOME/L-Bridge` or `~/.config/L-Bridge` on Linux. `LBRIDGE_HOME` and `--data-dir` can select another folder.

The default service listens on loopback port 48471. It can choose a free port when an unrelated app uses that one. If your window loses access, reopen L-Bridge to reconnect. Never stop another process just because it uses that port.

### Verify a download

Use the **same release** for the app and `SHA256SUMS.txt`. Match the exact file name and all 64 characters. For the standalone Windows EXE, run `Get-FileHash -Algorithm SHA256 .\L-Bridge.exe` in PowerShell. On Mac, use `shasum -a 256 L-Bridge.dmg`. For a complete download set, `shasum -a 256 -c SHA256SUMS.txt` checks all the files.

A checksum verifies the bytes against the selected manifest. Check the source of the download separately. The EXE is unsigned. The Mac app is ad-hoc signed and lacks Developer ID signing and notarization. Keep system protections enabled. If your system blocks the download, use a reviewed local build or wait for a signed distribution.

### Upgrade from v0.4.2

1. Finish active work. Record the **Local data** path. Quit connected apps and stop the old bridge using Settings or `Stop L-Bridge.cmd`. Closing its window or browser tab leaves the service running.
2. Save a private copy of the entire stopped profile, the previous program and any workspaces outside the profile. A profile contains absolute paths. Trying a copied profile can still change your original projects. Use a new test folder for experiments.
3. After verifying the download, keep the new program in a permanent folder. On Windows, open `L-Bridge.exe`. On Mac, open `L-Bridge.dmg`, drag L-Bridge to Applications and eject the image.
4. Check a saved goal, its project path and access choices before continuing. If you moved the program, check **Connections** and update any old host registrations. Replace any separately installed plugin copies as well. Each plugin has its own executable.
5. Keep the backup until you have verified your projects. Interrupted teams require review before you choose **Continue task**.

### Keep a preview workspace

The dashboard and the Codex MCP adapter must open the **same data folder**. An older registration can still point to `L-Bridge RC` while a normal 0.6.0 launch opens `L-Bridge`. An empty dashboard in this situation does not mean your goals disappeared. Changing a registration does not change which profile a normal launch opens.

1. Note **Settings → Local data** in the preview app and the folder after `--data-dir` in the host’s L-Bridge entry. Finish active work. From **Connections**, remove the preview connection if you used the guided setup. Quit the host and stop the preview bridge. Back up the entire stopped profile and the project folders.
2. **Reuse** the original preview directory or **copy** it to an empty, private directory. For a copy, omit `endpoint.json`, `startup.lock` and `service.lock`. Do not merge profiles or replace a populated `L-Bridge` folder. A copy preserves saved workspace paths. They can still point to files in the original location. Keep that location and review the paths before editing.
3. Launch the stable program with the chosen folder. The examples use the usual preview path. Substitute the actual executable and absolute data directory. Make sure you selected the folder containing your saved `state.json`. A new directory opens an empty workspace.

**Windows PowerShell**

```powershell
$profileDir = Join-Path $env:APPDATA 'L-Bridge RC'
if (Test-Path -LiteralPath (Join-Path $profileDir 'state.json')) {
    & 'C:\Apps\L-Bridge\L-Bridge.exe' --data-dir $profileDir
}
```

**Mac Terminal**

```sh
profile_dir="$HOME/Library/Application Support/L-Bridge RC"
test -f "$profile_dir/state.json" && "/Applications/L-Bridge.app/Contents/MacOS/L-Bridge" --data-dir "$profile_dir"
```

4. Check a familiar goal. From **that window**, open **Connections** and connect Codex again. The command must point to the stable executable. The arguments include `--mcp --agent chatgpt --data-dir` followed by the same absolute folder as a single argument. Keep approval prompts enabled. If a different registration remains, review it in the host. Back up the host settings and change only its L-Bridge entry using the generated configuration. [Manual setup](#desktop-apps)
5. Restart Codex, enable L-Bridge if asked and compare the saved goal in both places. Use this same launch command each time, or save a shortcut with the same quoted folder argument. An ordinary launch without a profile override still uses `L-Bridge`. If you chose a new copy, review provider access again. Do not move credentials between folders.

### Windows update helper

In Advanced, the **Settings** update button checks the newest stable GitHub release. It updates the standalone EXE only. Close connected apps before updating to release their file handles. The helper in **v0.4.2** checks the GitHub SHA-256 digest for `L-Bridge.exe` and keeps the prior executable and a `state.before-update.json` copy if main state exists. It does **not** automatically restore that snapshot.

The **0.6.0 helper** also requires GitHub’s digest for `SHA256SUMS.txt` and one matching EXE line. It checks the running installation, refuses active work and verifies the replacement service before opening a window. A failed readiness check triggers a recovery attempt for the program, project snapshots, chat history and display preferences. Keep any files marked `.previous-`, `.before-` or `.failed-` until recovery is complete. If ownership changes or a file is locked, read the update window and use manual recovery.

### Roll back safely

1. Stop the bridge and quit connected apps. If another bridge owns the profile, stop it through its own Settings first. Preserve the current profile and projects separately so you can recover work created after the upgrade.
2. Restore the previous app or the saved `L-Bridge.exe.previous-…exe` under its original name. Restore the matching stopped profile from your backup. Leave out stale connection and lock files. Restore the previous host registrations and plugin versions if you changed them.
3. With only an updater snapshot, keep copies of `state.json` and `state.json.bak` first. Inspect `state.before-update.json` or the matching `.before-` copies. Restore a known-good main snapshot as `state.json` and the corresponding previous backup as `state.json.bak` if available. A single snapshot cannot recover the rest of the profile.
4. Reopen the previous app and check goals, messages, settings and paths. Profile recovery cannot undo changes to external projects or tools. Restore those separately if needed. [Testing and recovery checks](../TESTING.md)
