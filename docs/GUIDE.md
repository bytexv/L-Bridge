# Using L-Bridge

## First launch

Extract the package and keep the app in a stable location. Open **L-Bridge RC.app** on Mac or **L-Bridge.exe** on Windows x64. The Universal Mac app targets Intel and Apple silicon on macOS 13.0 or later. The offline edition needs Apple silicon and macOS 13.3 or later for its model runtime. Windows uses Microsoft WebView2. Closing the window leaves the bridge available for your apps. Open L-Bridge again to return to the same workspace. Use **Settings → Stop local bridge** when you want to quit.

The first screen is an editable goal. **View sample** creates a read-only example. To work on your own project, use the plus beside Goals or **New goal**. Choose a test folder while you try the candidate. It has a separate local profile by default.

### Appearance

Open **Settings → Appearance** at any time, even before creating a goal.

- **System** follows the light or dark preference reported by your device. A change takes effect while the app is open. Choose **Light** or **Dark** to override it.
- **Text size** offers Standard, Large and Extra large. Adjust this independently from the window size.
- **Reduce motion** turns off transitions. If your device already requests less motion, L-Bridge honors it automatically.
- **Reset appearance** restores System, Standard text and the device motion preference. It leaves goals, accounts and permissions alone.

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

If an executable is missing, expand **Advanced agent settings**, enter a trusted full executable path and save. Finder may have a smaller search path than Terminal. Model names are optional. Save runner changes before checking or granting key access.

**Start Team** starts new Claude Code and Codex processes. Each turn gets the goal, summary, tasks and recent directions. Runners use scoped bridge tools and temporary working folders. The bridge enforces the selected goal's permissions. Desktop chat controls remain separate. You can **Stop Team**, add a direction and **Continue task** later. If a provider fails, inspect the latest runner activity and the connection before continuing. Saved state survives restart. Interrupted work does not restart automatically.

### Provider keys

For accounts billed through an API, open **Team & tools → Provider API keys**. Review the conditions of your provider account before enabling a key.

1. Select Anthropic or OpenAI. Choose **Session only**, **Save in Keychain** or **Save in Credential Manager**, as available. Check the runner paths in the confirmation. Cancel if any path is unfamiliar.
2. Enter the value only in the masked system dialog. The workspace never receives the value. The approved process receives the corresponding credential for managed CLI work. See [Claude Code authentication](https://code.claude.com/docs/en/authentication) and [Codex non-interactive authentication](https://developers.openai.com/codex/noninteractive/).
3. If saving is unavailable, L-Bridge reports session-only use. Session access lasts until you disable it or stop the service. After restarting, choose **Use saved** to authorize a stored key for the current runner. A changed runner needs fresh approval.
4. **Use CLI sign-in** disables key use for the service. **Remove key** also deletes the saved item for that provider and profile. Stop active work first. To revoke the credential everywhere, use your provider's console. [Privacy details](../PRIVACY.md)

## Local model review

No Claude or Codex account is required. Create a live goal, then choose **Ask local model**. The sample goal is a read-only tour.

### Offline Mac edition

In **L-Bridge-Offline-macOS-arm64.zip**, select **Built in · This Mac**. Edit the text and choose **Ask model**. This runs Qwen3 0.6B locally for one short review. The question can contain up to 6,500 UTF-8 bytes. The model is small, so check its suggestions carefully. It cannot inspect files, use tools, send messages or run the project.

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

## Reviewing work

Use the arrow keys, Home and End to move among Conversation, Task board and Artifacts. **⌘ K** or **Ctrl K** switches goals. **⌘ Enter** or **Ctrl Enter** sends a direction. **Raw messages** reveals the original shared text. The summary is written by the agents. **Export** downloads a JSON transcript. Review paths and contents before sharing it.

Task progress is the share of listed tasks marked done. There is no percentage until a plan exists. New tasks can move the estimate down. The final 100% waits for completion confirmation. Inspect the evidence yourself. A second vote is required in normal two-agent work. Any further work resets completion votes.

## Shared tools and Roblox Studio

Use **Team & tools → Add MCP server** for a trusted local stdio server. For Roblox Studio, open the intended place, enable Studio as an MCP server in the Assistant settings, then choose **+ Roblox Studio**. Test the connection. This starts the configured program. Enable it for the selected goal and choose **Files + commands** before using it.

Agents use one shared connection and take an exclusive lease while editing. Receipts let the other agent review results. If an edit is interrupted, inspect the external app, stop the team and use **Reviewed · reconnect** only after checking the outcome. A connection retry must never repeat an uncertain edit.

## Recovery and updates

If your window loses access, reopen L-Bridge for a fresh local connection. The service uses loopback port 48472 for the default RC profile. Other profiles ordinarily use 48471. If an unrelated app occupies that port, L-Bridge can select a free one. It will not kill a process based on port number alone.

The candidate uses a separate profile. To test migration, stop the previous bridge, make a copy of the profile and use `--data-dir` on the copy. Review absolute workspace paths before permitting any edits. Copying the profile does not duplicate projects outside it. Do not copy a running service's endpoint or lock into a new profile.

On Windows, stop work and close connected hosts before using the update helper. It checks a newer stable GitHub release, verifies the EXE and checksum manifest, checks the running installation and backs up the old files. A failed readiness check triggers a rollback attempt. If recovery is incomplete, preserve the backups and read the update window before restarting. For Mac, replace only the candidate copy after checking a trusted package.

If state is damaged, stop the bridge, preserve the entire profile, and inspect `state.json.bak` or `state.before-update.json` before restoring a copy as `state.json`. These are bridge snapshots. They cannot restore independently changed files or external tools. [Testing and recovery checks](../TESTING.md)
