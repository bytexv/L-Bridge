"""Build Windows bundles from a clean Git commit in an isolated directory."""

import hashlib, json, os, pathlib, shutil, subprocess, sys, tempfile, zipfile, tarfile, re, time
from speech import prepare_voice

PROJECT = pathlib.Path(__file__).resolve().parents[1]
ALLOWED = set(
    """
.github/workflows/verify.yml .gitignore CHANGELOG.md PRIVACY.md README.md TESTING.md
adapter_test.go autoswitch_test.go inputs.go inputs_test.go localapp.go localapp_test.go localmodel.go localmodel_test.go main.go mcp.go mcp_client.go mcp_hub.go process_unix.go process_windows.go runners.go runtime.go service.go service_test.go setup.go setup_test.go store.go store_test.go team_test.go tools.go update.go update_version_test.go vault_darwin.go vault_other.go vault_windows.go
offline.go offline_test.go scripts/offline.json docs/GUIDE.md docs/banner.svg docs/preview.png docs/preview-dark.png docs/connect.png docs/spc.png go.mod go.sum update.ps1
scripts/build.py scripts/build_mac.py scripts/resources.go scripts/verify_release.py scripts/connection_integration.py scripts/input_test.js
scripts/integration.py scripts/restart_integration.py scripts/profile_integration.py scripts/team_integration.py
scripts/update_test.ps1 scripts/gui_smoke.py scripts/entry_smoke.py scripts/picker_smoke.py scripts/cli_smoke.py scripts/build_test.py
docs/.nojekyll docs/index.html docs/site.css docs/site.js docs/icon.svg docs/team.png docs/cue.png docs/local.png docs/usage.png
scripts/compact.py scripts/site_smoke.py scripts/usage_smoke.py
TERMS.md changes.go collaboration.go roles.go report.go report_test.go web/usage.js web/usage.css easy.go easy_catalog.go easy_test.go web/easy.css web/easy.js scripts/easy_smoke.py
web/app.js web/appearance.js web/connections.js web/fonts.css web/help.js web/icon.svg
web/index.html web/inputs.js web/localmodel.js web/style.css web/team.js web/workspace.js
window.go window_darwin.go window_darwin.m window_other.go window_windows.go
registration.go registration_test.go web/desktop.js web/notices.txt
scripts/desktop_integration.py scripts/window_smoke.py scripts/L-Bridge.ico
scripts/speech.py scripts/voice-worker.js scripts/studio_smoke.py
models.go models_test.go meter.go web/models.js web/studio.css spc.go spc_test.go spc_darwin.m web/spc.js web/spc.css web/voice.js web/dictation-worklet.js
""".split()
)


def stage_source(source_dir, empty_dir):
    source = pathlib.Path(source_dir)
    dest = pathlib.Path(empty_dir)
    if dest.is_symlink() or (dest.exists() and any(dest.iterdir())):
        raise ValueError("Source stage must be new or empty")

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=source)

    commit = git("rev-parse", "HEAD").decode().strip()
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Commit all tracked changes first")
    for record in git("ls-tree", "-rz", commit).split(b"\0"):
        if not record:
            continue
        meta, raw = record.split(b"\t", 1)
        mode, kind, oid = meta.split()
        name = raw.decode("utf-8")
        if mode not in (b"100644", b"100755") or kind != b"blob":
            raise ValueError("Refusing symbolic link or submodule: " + name)
        if name not in ALLOWED:
            raise ValueError("Review and explicitly allow tracked file: " + name)
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(git("cat-file", "blob", oid.decode()))
    return commit


def verify_windows(out):
    binary = (out / "L-Bridge.exe").read_bytes()
    if not binary.startswith(b"MZ"):
        raise ValueError("Expected Windows executable")
    plugins = ["L-Bridge-Claude-Windows.mcpb", "L-Bridge-OpenAI-Windows.zip"]
    for name in plugins + ["L-Bridge-Windows.zip"]:
        with zipfile.ZipFile(out / name) as z:
            if z.testzip() is not None:
                raise ValueError("Damaged archive: " + name)
            paths = ["server/L-Bridge.exe"]
            if name not in plugins:
                paths = ["L-Bridge.exe", "OpenAI-local-source/plugins/l-bridge/server/L-Bridge.exe"]
                for plugin in plugins:
                    if z.read(plugin) != (out / plugin).read_bytes():
                        raise ValueError("Nested plugin mismatch: " + plugin)
            for path in paths:
                if hashlib.sha256(z.read(path)).digest() != hashlib.sha256(binary).digest():
                    raise ValueError("Executable mismatch: " + name + " / " + path)


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(content, indent=2) + "\n", encoding="utf-8")


def commit_time(project, commit):
    timestamp = int(subprocess.check_output(["git", "show", "-s", "--format=%ct", commit], cwd=project))
    return time.gmtime(timestamp)[:6]


def archive(root, path, stamp=(1980, 1, 1, 0, 0, 0)):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in sorted(root.rglob("*")):
            if p.is_symlink():
                raise ValueError("Unexpected symlink: " + str(p))
            if p.is_file() and p != path and "__pycache__" not in p.parts and ".git" not in p.parts:
                entry = zipfile.ZipInfo(p.relative_to(root).as_posix(), stamp)
                entry.create_system = 3
                entry.external_attr = (
                    0o100755
                    if p.stat().st_mode & 0o111
                    and (
                        p.name == "L-Bridge"
                        or (p.parent.name == "OfflineReview" and p.name == "llama-server")
                    )
                    else 0o100644
                ) << 16
                if p.suffix == ".gguf":
                    entry.compress_type = zipfile.ZIP_STORED
                    entry.file_size = p.stat().st_size
                    with p.open("rb") as src, z.open(entry, "w") as dst:
                        shutil.copyfileobj(src, dst)
                else:
                    z.writestr(entry, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def build(ROOT, OUT, commit, stamp):
    voice = prepare_voice(ROOT)
    APP_VERSION = re.search(r'const version = "([^"]+)"', (ROOT / "store.go").read_text()).group(1)

    # The compiler's default build ID may depend on its host. Keep a source
    # identifier in the PE and verify the file itself separately by SHA-256.
    env = dict(
        os.environ, GOOS="windows", GOARCH="amd64", GOAMD64="v1", CGO_ENABLED="0",
        GOFLAGS="", GOWORK="off",
    )
    # Generate the Explorer icon and version information together, inside
    # this build's empty stage. Never package a pre-existing object file.
    obj = ROOT / "resource_windows_amd64.syso"
    host = dict(os.environ, GOFLAGS="", GOWORK="off")
    for key in ("GOOS", "GOARCH"):
        host.pop(key, None)
    subprocess.run(["go", "run", "-mod=readonly", "./scripts", APP_VERSION, obj.name],
                   cwd=ROOT, env=host, check=True)
    subprocess.run(
        [
            "go",
            "build",
            "-trimpath",
            "-buildvcs=false",
            f"-ldflags=-s -w -H windowsgui -buildid={commit} -X main.buildCommit={commit}",
            "-o",
            str(OUT / "L-Bridge.exe"),
            ".",
        ],
        cwd=ROOT,
        env=env,
        check=True,
    )
    obj.unlink()
    exe = OUT / "L-Bridge.exe"
    identity = subprocess.check_output(
        ["go", "tool", "buildid", str(exe)], cwd=ROOT, env=env, text=True
    ).strip()
    if identity != commit:
        raise ValueError("Unexpected Windows executable build identity")
    print("Windows x64", identity, "SHA256", hashlib.sha256(exe.read_bytes()).hexdigest())
    with tempfile.TemporaryDirectory() as temp:
        temp = pathlib.Path(temp)
        claude = temp / "claude"
        (claude / "server").mkdir(parents=True)
        shutil.copy2(OUT / "L-Bridge.exe", claude / "server/L-Bridge.exe")
        write(
            claude / "manifest.json",
            {
                "manifest_version": "0.3",
                "name": "l-bridge",
                "display_name": "L-Bridge",
                "version": APP_VERSION,
                "description": "Share a local goal, messages, tasks and artifacts with Codex.",
                "author": {"name": "L-Bridge contributors"},
                "server": {
                    "type": "binary",
                    "entry_point": "server/L-Bridge.exe",
                    "mcp_config": {
                        "command": "${__dirname}/server/L-Bridge.exe",
                        "args": ["--mcp", "--agent", "claude"],
                    },
                },
                "compatibility": {"platforms": ["win32"]},
                "tools_generated": True,
            },
        )
        archive(claude, OUT / "L-Bridge-Claude-Windows.mcpb", stamp)
        plugin = temp / "plugin"
        (plugin / "server").mkdir(parents=True)
        (plugin / "assets").mkdir()
        shutil.copy2(OUT / "L-Bridge.exe", plugin / "server/L-Bridge.exe")
        shutil.copy2(ROOT / "web/icon.svg", plugin / "assets/icon.svg")
        write(
            plugin / "plugin.json",
            {
                "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
                "name": "l-bridge",
                "version": APP_VERSION,
                "description": "A local shared goal and messaging workspace for Claude and Codex.",
                "author": {"name": "L-Bridge contributors"},
                "extensions": {
                    "com.openai": {
                        "requires_local_executor": True,
                        "interface": {
                            "displayName": "L-Bridge",
                            "shortDescription": "Share local tasks with Claude.",
                        },
                    }
                },
            },
        )
        write(
            plugin / "mcp.json",
            {
                "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
                "mcpServers": {
                    "l-bridge": {
                        "type": "stdio",
                        "command": "${PLUGIN_ROOT}/server/L-Bridge.exe",
                        "args": ["--mcp", "--agent", "chatgpt"],
                        "cwd": "${PLUGIN_ROOT}",
                    }
                },
            },
        )
        # Compatibility layout for hosts predating portable Agent Plugins.
        write(
            plugin / ".codex-plugin/plugin.json",
            {
                "name": "l-bridge",
                "version": APP_VERSION,
                "description": "Local collaboration with Claude.",
                "mcpServers": "./.mcp.json",
                "requires_local_executor": True,
                "interface": {
                    "displayName": "L-Bridge",
                    "shortDescription": "Share local tasks with Claude.",
                },
            },
        )
        write(
            plugin / ".mcp.json",
            {
                "mcpServers": {
                    "l-bridge": {
                        "command": "${PLUGIN_ROOT}/server/L-Bridge.exe",
                        "args": ["--mcp", "--agent", "chatgpt"],
                    }
                }
            },
        )
        shutil.copy2(ROOT / "README.md", plugin / "README.md")
        shutil.copytree(ROOT / "docs", plugin / "docs")
        for name in ["PRIVACY.md", "CHANGELOG.md", "TESTING.md"]:
            shutil.copy2(ROOT / name, plugin / name)
        archive(plugin, OUT / "L-Bridge-OpenAI-Windows.zip", stamp)
        release = temp / "L-Bridge"
        release.mkdir()
        for file in ["L-Bridge.exe", "L-Bridge-Claude-Windows.mcpb", "L-Bridge-OpenAI-Windows.zip"]:
            shutil.copy2(OUT / file, release / file)
        shutil.copy2(ROOT / "README.md", release / "README.md")
        shutil.copy2(ROOT / "TESTING.md", release / "TESTING.md")
        shutil.copy2(ROOT / "PRIVACY.md", release / "PRIVACY.md")
        shutil.copy2(ROOT / "TERMS.md", release / "TERMS.md")
        shutil.copytree(ROOT / "docs", release / "docs")
        profile = "L-Bridge RC" if "-rc." in APP_VERSION else "L-Bridge"
        start_text = f"""L-BRIDGE {APP_VERSION} / DESKTOP

Keep L-Bridge.exe in a permanent folder. Double-click for its own desktop window.
Start in Easy > Chat. Choose Connect agents for CLI sign-in or select Local
in the model list. Chat, Work and Code are text only. Work together uses
three requests for a shared answer. Cross-check and Compare use two.
Review the choices and request count before sending.
For desktop apps, go to Advanced > Connect my apps. Confirm Connect & open.
If an app was already running, save your work, quit it fully, then reopen it.
Enable L-Bridge if asked and start a local chat. No API key is needed for setup.
Use Connections to check responses, remove an entry or see manual instructions.

This app uses the {profile} profile. Before upgrading, finish work and quit
connected apps. Stop the old bridge and back up the profile and your projects.
See docs/GUIDE.md for recovery. Update installed plugins separately. Each
includes its own copy of the executable. If Codex still uses L-Bridge RC,
open the stable app with the same --data-dir and reconnect from that window.

Choose System, Light or Dark in the sidebar or Settings. Models & limits
lets you select each managed model and check reported limits and tokens.
Dictate works offline in English. Review the draft before sending.
Open Cue - Speak to Change on a goal to watch work, select text or mark
a screenshot. Sharing a crop requires confirmation. See docs/GUIDE.md.

Create a goal
1. In Advanced, choose New goal. Type your instructions, choose Open text or drop one UTF-8
   file up to 32,000 bytes. Review the draft for private information.
2. Use Browse or paste a full folder path if the drop leaves out its location.
3. Check the goal's permissions before creating it. Choose how to continue.

Desktop handoff
Open Claude, Codex or both. Choose the conversation and send the starter
yourself. Opening a window does not submit your goal or start a managed run.
Connections provides manual configuration for compatible hosts.

Managed CLI runs
Use Team & tools to configure Claude Code and Codex. Install and sign in,
then check connections. Optional provider keys belong only in the masked
system dialog. Do not put credentials in a goal. Review the workspace and
tool access. Work together runs in parallel. Cross-check runs in the order
you select. Choose Start Team to begin. Stop Team cancels pending turns.
Saved files lists bridge saves and changed lines. Choose Latest file in Cue
to return to the newest bridge save.

Closing the window leaves the service running. Use Stop L-Bridge.cmd
to end the session. Update L-Bridge.cmd checks for a newer stable release.
For troubleshooting, see README.md and TESTING.md.

Local review
Use Ask local model in a live goal for an optional draft from Ollama, LM Studio,
or llama.cpp. Confirm your local server's privacy settings. Only the offline English dictation model is included in this bundle.

The portable EXE uses the Microsoft WebView2 Runtime. No Chrome or MSI required.
The optional --browser flag opens the old browser view explicitly.

L-Bridge coordinates locally. Provider models, accounts, usage limits and billing still apply.
This Windows x64 EXE is unsigned. Verify its SHA-256 before opening.
See TESTING.md for Windows checks and limitations.
"""
        (release / "START-HERE.txt").write_text(start_text, encoding="utf-8")
        (OUT / "START-HERE.txt").write_text(start_text, encoding="utf-8")
        for label, flag in [("Restart", "--restart"), ("Stop", "--stop"), ("Update", "--update")]:
            filename = label + " L-Bridge.cmd"
            content = (
                '@echo off\r\nsetlocal DisableDelayedExpansion\r\nstart "" "%~dp0L-Bridge.exe" '
                + flag
                + "\r\n"
            ).encode("utf-8")
            (release / filename).write_bytes(content)
            (OUT / filename).write_bytes(content)
        shutil.copy2(ROOT / "CHANGELOG.md", release / "CHANGELOG.md")
        local = release / "OpenAI-local-source"
        shutil.copytree(plugin, local / "plugins/l-bridge")
        write(
            local / ".agents/plugins/marketplace.json",
            {
                "name": "l-bridge-local",
                "interface": {"displayName": "L-Bridge Local"},
                "plugins": [
                    {
                        "name": "l-bridge",
                        "source": {"source": "local", "path": "./plugins/l-bridge"},
                        "policy": {"installation": "AVAILABLE", "authentication": "ON_INSTALL"},
                        "category": "Productivity",
                    }
                ],
            },
        )
        (release / "BUILD.txt").write_text(f"{APP_VERSION} {commit}\n")
        archive(release, OUT / "L-Bridge-Windows.zip", stamp)
        verify_windows(OUT)
    shutil.copy2(ROOT / "README.md", OUT / "README.md")
    shutil.copy2(ROOT / "TESTING.md", OUT / "TESTING.md")
    shutil.copy2(ROOT / "CHANGELOG.md", OUT / "CHANGELOG.md")
    shutil.rmtree(voice)
    archive(ROOT, OUT / "L-Bridge-Source.zip", stamp)
    (OUT / "BUILD.txt").write_text(f"{APP_VERSION} {commit}\n")
    checksums = []
    for path in sorted(OUT.iterdir()):
        if path.is_file() and path.suffix in (".exe", ".zip", ".mcpb", ".cmd"):
            checksums.append(hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name)
    (OUT / "SHA256SUMS.txt").write_text("\n".join(checksums) + "\n")
    bundle = OUT / ("L-Bridge-Complete-v" + APP_VERSION + ".tar.xz")
    prefix = "L-Bridge-v" + APP_VERSION
    files = [
        p
        for p in sorted(OUT.iterdir())
        if p.is_file() and not p.name.endswith(".tar.xz") and p.name != "DOWNLOAD-SHA256.txt"
    ]

    def public_tar_metadata(info):
        info.uid = 0
        info.gid = 0
        info.uname = ""
        info.gname = ""
        info.mtime = 0
        return info

    with tarfile.open(bundle, "w:xz", preset=2) as t:
        for p in files:
            t.add(p, arcname=prefix + "/" + p.name, filter=public_tar_metadata)
    with tarfile.open(bundle, "r:xz") as t:
        for p in files:
            if t.extractfile(prefix + "/" + p.name).read() != p.read_bytes():
                raise ValueError("Bundle mismatch: " + p.name)
    (OUT / "DOWNLOAD-SHA256.txt").write_text(
        hashlib.sha256(bundle.read_bytes()).hexdigest() + "  " + bundle.name + "\n"
    )


def package_local(project, output):
    output = pathlib.Path(output)
    if output.is_symlink() or (output.exists() and any(output.iterdir())):
        raise ValueError("Choose a new or empty release directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        root, out = pathlib.Path(temp) / "source", pathlib.Path(temp) / "artifacts"
        commit = stage_source(project, root)
        out.mkdir()
        build(root, out, commit, commit_time(project, commit))
        output.mkdir(exist_ok=True)
        for item in out.iterdir():
            with (output / item.name).open("xb") as f:
                f.write(item.read_bytes())
    print("Built", output, "from", commit)


if __name__ == "__main__":
    package_local(PROJECT, sys.argv[1] if len(sys.argv) > 1 else PROJECT / "release")
