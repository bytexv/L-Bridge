# L-Bridge 0.5.0-rc.2

L-Bridge gives Claude and Codex a common project folder, conversation and task board. Use the desktop apps you already have, run Claude Code and Codex from one window, or ask a local model to check a draft.

**Desktop release candidate.** [Choose the latest successful RC2 build](https://github.com/bytexv/L-Bridge/actions/workflows/verify.yml?query=branch%3Arelease%2F0.5.0-rc.2+is%3Asuccess) and download the Windows EXE or Universal Mac ZIP under Artifacts. You need to sign in to GitHub to download build artifacts. [Published releases](https://github.com/bytexv/L-Bridge/releases) are listed separately. This project is independent of Anthropic and OpenAI.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/preview-dark.png">
  <img alt="L-Bridge showing the keyboard navigation sample goal" src="docs/preview.png">
</picture>

## Connect in two clicks

1. Keep the app in a permanent folder. Open it and choose **Connect my apps**.
2. Check the selected apps, then choose **Connect & open**. If the apps are already running, the button says **Connect**. Quit and reopen them after saving your work.

![Connect my apps with Claude Desktop and Codex selected](docs/connect.png)

Open a local chat and enable L-Bridge if asked. The status changes when the app requests the tools. As soon as one app responds, choose **Copy goal message** in a live goal. Paste it into each chat you want to use, review it and send it. You can close the L-Bridge window while the connection stays available. No terminal, manual configuration or provider key is needed for this setup.

**Connections** shows which settings were saved and which adapters recently responded. Choose **Remove** there to disconnect a host. [Setup, recovery and manual options](docs/GUIDE.md#desktop-apps).

## Open the workspace

| Platform | Entry point |
| --- | --- |
| Mac | Extract `L-Bridge-macOS-universal.zip` for Intel or Apple silicon on macOS 13.0+. On Apple silicon, choose `L-Bridge-Offline-macOS-arm64.zip` for a built-in Qwen3 reviewer on macOS 13.3+. Move `L-Bridge RC.app` to Applications and double-click it. The app has an ad-hoc signature for local testing. It has no Developer ID signature or notarization. |
| Windows x64 | Extract `L-Bridge-Windows.zip` and open `L-Bridge.exe`. The same portable EXE works on its own with the [Microsoft WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The EXE is unsigned. See [Windows checks](TESTING.md#windows-and-updater-validation) for tested paths and manual steps. |
| Other builds | Build this candidate with Go 1.26.12. Linux can use a browser, CLI runs and manual host setup. The Linux picker and session-key dialog require Zenity. |

The Mac app and Windows EXE open their own windows using system web views. The service stays available when the window closes. Use `--browser` only if you want the browser interface. Choose **Settings → Stop local bridge** to quit. This candidate uses its own **L-Bridge RC** profile unless you explicitly supply a data directory.

**Settings → Appearance** follows your device by default. Choose **Light** or **Dark** to keep one theme, adjust the text size or reduce motion. Changes apply immediately and stay with this profile.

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

## Follow the work

Use **⌘ K** or **Ctrl K** to jump to a goal. Use the arrow keys, Home and End on the Conversation, Task board and Artifacts tabs. **⌘ Enter** or **Ctrl Enter** sends a direction. Review the shared summary, file hashes and task evidence before accepting a result.

[Connection and recovery guide](docs/GUIDE.md) · [Verification and build instructions](TESTING.md) · [Changes](CHANGELOG.md)
