# L-Bridge 0.6.0

Give Claude and ChatGPT one goal. They pass concrete work to each other and return one shared answer. You can also cross-check a draft, compare independent replies or use a local model. When you’re ready to edit files, take the brief into an Advanced project and choose what the agents can access.

**[Website and interactive demo](https://bytexv.github.io/L-Bridge/)** · [Download for Windows x64](https://github.com/bytexv/L-Bridge/releases/download/v0.6.0/L-Bridge.exe) · [Download for Mac](https://github.com/bytexv/L-Bridge/releases/download/v0.6.0/L-Bridge.dmg) · [SHA-256](https://github.com/bytexv/L-Bridge/releases/download/v0.6.0/SHA256SUMS.txt) · [Release notes](https://github.com/bytexv/L-Bridge/releases/tag/v0.6.0)

![Easy mode in L-Bridge. A shared prompt with model, effort, speed, dictation, roles and Cue controls.](docs/preview-dark.png)

## Get started

1. **Install once.** Save `L-Bridge.exe` somewhere permanent on Windows x64 with [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). On macOS 13 or later, open `L-Bridge.dmg`, drag L-Bridge to Applications and eject the image. One Mac app supports Intel and Apple silicon.
2. **Choose an agent.** In Easy, choose **Connect agents** for Claude Code or Codex. Install and sign in to the CLI you want to use. Or choose **2 models → Local** for a trusted local server. A desktop app connection gives the host access to project tools. It doesn’t supply an account to Easy.
3. **Ask.** Type, dictate in English or add a text file. Check which models will receive the prompt and press Enter. Shift+Enter inserts a line break. Pick Chat for a question, Work for a deliverable or Code for programming help.
4. **Review.** Check each reply, copy a passage, or open **Cue** to select text and describe a change. To work in a folder, choose **Use a project** under the prompt. The initial proposal is read only. Review the brief and permissions before starting a team.

**Upgrading?** Back up your stopped profile and project files first. Stable opens the v0.4.2 profile. To keep an RC workspace, [reuse or copy its profile, then reconnect the host](docs/GUIDE.md#keep-a-preview-workspace). Older plugins can contain a different copy of L-Bridge.

Compare your download with the published checksum. The EXE is unsigned. The Mac app has an ad-hoc signature and has not been notarized. Operating systems may block launch. Keep your security controls enabled. See [installation and recovery](docs/GUIDE.md#upgrading) or [build from reviewed source](TESTING.md#build-from-a-reviewed-commit).

## How a team answers

| Control | What it does |
| --- | --- |
| Models | Choose one or two different providers. **Only** keeps one. **Check models** asks installed tools which choices they support. |
| Work together | The default for two agents. One starts, its partner builds the next part, and the first integrates both into one answer. Three requests. Select a step to inspect each contribution. |
| Cross-check | One agent drafts a complete answer and the other checks it. Two requests. Use **Swap order** to switch who goes first. |
| Compare | Both get the prompt and answer independently. Each sees only its own recent history. |
| Roles | Agents name their own specialties, or you assign them. Add up to two text-only helpers per cloud agent for the next send. Confirm the number of requests first. |
| Effort and speed | Uniform pairs supported effort levels. Individual lets you pick separately. Fast is opt-in for one send where supported and may cost extra. |
| Usage | See tokens, token share, plan readings, chat prompts and project runs over time. The top right shows each plan percentage and the rounded average when both are available. A dash means unavailable. |
| Cue | Follow replies in a compact window. Use **View Cue result** to return to the answer in the main chat. Select a passage and type or dictate a focused edit. In an Advanced project, you can also select project text or approve a screen crop. |

Easy uses text-only requests. Each cloud request uses the selected provider’s account or billing. Local choices include Ollama, LM Studio and llama.cpp. Check your server’s forwarding and logging settings. Mixed local and cloud prompts require confirmation. [Model setup, usage and privacy](docs/GUIDE.md#easy-mode)

## Follow usage

Open **Usage** in Easy or Advanced. Pick an agent and time period. Choose **Tokens**, **Share %**, **Plan %** or **Activity**. Point to a bar or use the arrow keys. Plan % tracks readings in the current limit windows during this session. Share % compares reported tokens. Search the breakdown to reopen a chat or project. [What gets counted](docs/GUIDE.md#usage-graphs)

![Usage in dark mode with sample chats, projects, reported tokens and plan percentages.](docs/usage.png)

## Work on a project

![Advanced project showing the two agent roles, task progress and shared activity for a sample goal](docs/preview.png)

Select **Advanced** for projects. Under **Team mode**, **Work together** runs Claude Code and Codex in parallel on complementary tasks. **Cross-check** runs them in order and lets you pick who starts. **Team & tools** walks you through runner setup. Choose **Read + write files** in a dedicated workspace to allow file saves. **Saved files** lists bridge writes, authors and line changes. **Preview changes** checks the current file against the recorded save. Handoffs show when a partner’s sync included the message. You can switch back to Easy at the top left. The app remembers your mode. New profiles open in dark Easy Chat. Choose Light or System from Settings.

- **Desktop clients** · Choose **Connect my apps**, review the proposed entries, then confirm. Restart the selected hosts if needed. Copy the goal starter into the intended chat and send it yourself. Claude Desktop and Codex control their own sessions and approvals. [Host setup](docs/GUIDE.md#desktop-apps)
- **Managed runs** · Check signed-in CLIs in **Team & tools**. Choose a project and select **Start Team** when ready. Set roles, review the folder and keep permissions narrow. Commands and external tools can have access beyond the project. [Managed runs](docs/GUIDE.md#managed-runs)
- **Local models** · Ask a loaded model for an independent review. You decide whether to share its result with the team. An optional developer build can include Qwen3 on Apple silicon. [Local review](docs/GUIDE.md#local-model-review)
- **Projects and history** · In Easy, open **Chats and projects** to delete a record. Project files stay on disk. Recovery backups and exports can retain copies. Stop the service through **Advanced → Settings → Stop local bridge** when finished. Closing a window leaves the service available to desktop clients.

Linux users can build from source and use the local browser interface. Desktop windows target Mac and Windows. The public site runs illustrative examples only. Live work stays in the installed application and its chosen tools.

[Guide](docs/GUIDE.md) · [Build and test](TESTING.md) · [Changes](CHANGELOG.md) · [Terms](TERMS.md) · [Privacy](PRIVACY.md) · [Third-party notices](web/notices.txt)

L-Bridge is independent of Anthropic and OpenAI. Availability, authentication, prices and limits depend on the provider and installed software. Check important answers and proposed changes before using them.
