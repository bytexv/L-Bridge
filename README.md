# L-Bridge 0.5.0

Give Claude and Codex one brief, a project folder and a task board. Keep working in your desktop chats or run both coding agents from L-Bridge. Select a part of the work and tell them what to change.

**[GitHub releases](https://github.com/bytexv/L-Bridge/releases)** · [Choose a package](#open-the-workspace) · [Upgrading from v0.4.2](docs/GUIDE.md#recovery-and-updates) · [Privacy](PRIVACY.md)

This guide covers v0.5.0. Check the version on the release page before downloading. If that version is absent, the public downloads are for earlier builds. L-Bridge is independent of Anthropic and OpenAI.

> **Already using L-Bridge?** This version reuses your v0.4.2 profile. Finish active work, quit connected apps and stop the old bridge. Back up your profile and project files before opening the new app. Preview profiles stay separate. If Codex still uses `L-Bridge RC`, [open that same profile and reconnect](docs/GUIDE.md#keep-a-preview-workspace).

## New in 0.5.0

- **Desktop windows** open directly on Mac and Windows. Connect Claude Desktop, Codex or both with a review step. You choose when to send your goal.
- **Speak to Change (SPC)** keeps a floating view of your goal and recent work. Select a passage, point to a detail in a screenshot or choose a supported window. Type or dictate a direction and review it before sending.
- **Dictate** uses an offline English speech model. Start and finish with a click. Escape discards the recording.
- **Models & usage** gives Claude and ChatGPT separate model choices for managed runs, plan readings when available and reported token totals. Desktop chats keep their own model controls.
- **System, Light and Dark** are at the top of the sidebar and in Settings.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/preview-dark.png">
  <img alt="L-Bridge comparing Claude and ChatGPT usage with synthetic test data" src="docs/preview.png">
</picture>

*Example with simulated usage. [How plan limits and token counts work](docs/GUIDE.md#models-and-usage).*

[Connection guide](docs/GUIDE.md#desktop-apps) · [Set up plan readings](docs/GUIDE.md#models-and-usage) · [Use voice and screen selections](docs/GUIDE.md#speak-to-change)

## Connect your apps

1. Keep the app in a permanent folder. Open it and choose **Connect my apps**.
2. Check the selected apps, then choose **Connect & open**. If the apps are already running, the button says **Connect**. Quit and reopen them after saving your work.

![Connect my apps with Claude Desktop and Codex selected](docs/connect.png)

Open a local chat and enable L-Bridge if asked. The status changes when the app requests the tools. As soon as one app responds, choose **Copy goal message** in a live goal. Paste it into each chat you want to use, review it and send it. You can close the L-Bridge window while the connection stays available. No terminal, manual configuration or provider key is needed for this setup.

**Connections** shows which settings were saved and which adapters recently responded. Choose **Remove** there to disconnect a host. [Setup, recovery and manual options](docs/GUIDE.md#desktop-apps).

## Open the workspace

Choose one package. Compare its SHA-256 with the matching line in `SHA256SUMS.txt` before opening it. The illustrated `L-Bridge-Quick-Start.pdf` covers setup and voice controls. [Verification steps](docs/GUIDE.md#verify-a-download)

| Platform | Entry point |
| --- | --- |
| Mac | Extract `L-Bridge-macOS-universal.zip` for Intel or Apple silicon on macOS 13.0+. On Apple silicon, choose `L-Bridge-Offline-macOS-arm64.zip` for a built-in Qwen3 reviewer on macOS 13.3+. Move `L-Bridge.app` to Applications and double-click it. The app has an ad-hoc signature for local testing. It has no Developer ID signature or notarization. |
| Windows x64 | Extract `L-Bridge-Windows.zip` and open `L-Bridge.exe`. The same portable EXE works on its own with the [Microsoft WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The EXE is unsigned. See [Windows checks](TESTING.md#windows-and-updater-validation) for tested paths and manual steps. |
| Other builds | Use `L-Bridge-Source.zip` and Go 1.26.12. Linux can use a browser, CLI runs and manual host setup. The Linux picker and session-key dialog require Zenity. |

The Mac app and Windows EXE open their own windows using system web views. The service stays available when the window closes. Use `--browser` only if you want the browser interface. Choose **Settings → Stop local bridge** to quit. To test with a separate profile, use `--data-dir` with a new, empty directory. [Upgrade and rollback guide](docs/GUIDE.md#recovery-and-updates)

**System** in the sidebar or **Settings → Appearance** follows your device by default. Choose **Light** or **Dark** to keep one theme, adjust the text size or reduce motion. Changes apply immediately and stay with this profile.

## Try a goal

1. **Write the brief.** Type a name and instructions. Open text or drop a UTF-8 document into the instructions area. One file at a time, up to 32,000 bytes for the full draft. Check the text for private information.
2. **Pick the folder.** Leave it blank for a new folder, use Browse, or paste or drop an absolute folder path. Folder drops can omit the original location.
3. **Set access.** New goals allow reading and writing files. Choose Read only for an inspection. Files + commands allows programs and enabled tools to run as your OS user. Web research and Auto switch start off.
4. **Create the goal.** This saves the brief. Nothing starts until you choose a workflow. Use **View sample** on the first screen to explore a scripted example without any accounts.

## Choose how to work

| Workflow | What you do |
| --- | --- |
| Desktop handoff | Choose **Connect my apps** and approve your selection. Open either app or both. Review, paste and send the starter in each supported local chat. The host controls its own turns and approvals. |
| Managed CLI run | In **Team & tools**, install and sign in to Claude Code and Codex, then check connections. **Start Team** launches separate CLI processes. Watch their activity, give direction and stop or continue from the workspace. Provider usage may be billed. |
| Local review | In a live goal, choose **Ask local model**. Choose Built in on the offline Mac edition or use a trusted Ollama, LM Studio or llama.cpp server. Review the text and click **Ask model**. The answer goes to a private preview. **Add to draft** lets you edit before sending. |

Keys are optional. In **Team & tools → Provider API keys**, select session use or an OS vault, approve the installed runner and enter the key in the masked system dialog. **Use CLI sign-in** drops session access. **Remove key** also deletes the saved copy. [Setup and removal](docs/GUIDE.md#provider-keys) · [Data and access](PRIVACY.md)

## Speak to Change

Choose **SPC · Speak to Change** on a live goal. **Work** follows new agent messages and project artifacts. Select an excerpt to pause the preview at that spot. **Screen** lets you open a screenshot or use the system picker where supported. Only the crop you confirm is shared. **Send** adds a direction to the goal. An active team receives it at the next sync or round. [Controls and privacy](docs/GUIDE.md#speak-to-change).

<img width="360" src="docs/spc.png" alt="Speak to Change with the Pay now button selected in a sample checkout">

For a spoken prompt, choose **Dictate**, speak in English and choose **Finish**. Review the draft before sending. Escape discards a recording. Speech recognition runs on your device.

## Follow the work

Use **⌘ K** or **Ctrl K** to jump to a goal. Use the arrow keys, Home and End on the Conversation, Task board and Artifacts tabs. **⌘ Enter** or **Ctrl Enter** sends a direction. Review the shared summary, file hashes and task evidence before accepting a result.

[Connection and recovery guide](docs/GUIDE.md) · [Verification and build instructions](TESTING.md) · [Changes](CHANGELOG.md)
