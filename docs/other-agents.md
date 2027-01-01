# Codex, Gemini and other agents

[Back to README](../README.md)

The cross-session problems bulkhead guards against (one agent killing another's dev server, two agents in one checkout, a heavy build while another is running) do not depend on which agent you use. If you run Codex, Gemini CLI, Copilot CLI, Cursor, opencode, Pi, Qwen Code, Kimi Code, Grok Build, Antigravity, Amp, Cline, Droid, Windsurf or Devin next to Claude Code on one machine, bulkhead can guard their shell commands with the same guards, and it counts their sessions when it decides who owns a process, a port or a folder.

Two pieces:

- `bulkhead hook --agent <name>` is the guard entry for one agent. The agent calls it before each shell command; it maps that agent's payload to the shape the guards read, runs the same guards as the Claude Code hook, in the same order ([kill-guard](guards/kill-guard.md), [wait-guard](guards/wait-guard.md), [memory-guard](guards/memory-guard.md), [port-guard](guards/port-guard.md), [checkout-guard](guards/checkout-guard.md), [disk-guard](guards/disk-guard.md), [basics](guards/basics.md), and [secrets-guard](guards/secrets-guard.md) when it is on), and answers in that agent's block format. Any error lets the command through. One process runs them all.
- `bulkhead setup <agent>` prints, or with `--write` merges, the config that registers it.

```
$ bulkhead setup codex
# /home/me/.codex/hooks.json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "^Bash$",
        "hooks": [
          {
            "type": "command",
            "command": "/usr/local/bin/node /home/me/.claude/plugins/cache/bulkhead/bulkhead/0.3.0/bin/bulkhead hook --agent codex",
            "timeout": 30,
            "statusMessage": "bulkhead guards"
          }
        ]
      }
    ]
  }
}
# Codex asks you to review a new hook once: open /hooks in Codex and trust it.

$ bulkhead setup codex --write
updated /home/me/.codex/hooks.json
backup of the original: /home/me/.codex/hooks.json.bulkhead-backup
```

`--write` copies the original to `<file>.bulkhead-backup` first, keeps everything else in the file, and does nothing when bulkhead is already there, so it is safe to run again (run it again after you change your Node install, because the command holds the absolute path of the `node` that ran the setup). A config file that is not plain JSON (for example with comments) is never rewritten: setup prints the snippet and tells you to add it by hand. A file bulkhead does not own, such as an existing Cline `PreToolUse.sh`, is never replaced.

## As a plugin: Copilot CLI, Cursor, opencode, Pi, Gemini CLI, Codex

These six can load bulkhead as a plugin instead. The plugin calls the same `bulkhead hook --agent <name>` from its own copy of the package, so nothing is written to your config files and `npm install -g` is not needed. Node 18 or later must be on the agent's `PATH`; if `node` cannot be found the hook does not run (Copilot CLI turns a hook that fails to start into a denial, so it would refuse shell commands until `node` is found).

| Agent | Install | Files in this repository |
|---|---|---|
| Copilot CLI | `copilot plugin marketplace add dooly6276/claude-bulkhead`, then `copilot plugin install bulkhead@bulkhead` | `plugin.json` (Agent Plugins 1.0.0 manifest), `com.github.copilot/hooks/hooks.json` (`preToolUse`, `bash` and `powershell`, root from `${PLUGIN_ROOT}`) |
| Cursor | `git clone https://github.com/dooly6276/claude-bulkhead ~/.cursor/plugins/local/bulkhead`, then **Developer: Reload Window** | `.cursor-plugin/plugin.json`, whose `hooks` field points to `.cursor-plugin/hooks.json` (`beforeShellExecution`; Cursor runs plugin hooks from the plugin folder) |
| opencode | add `"plugin": ["claude-bulkhead"]` to `opencode.json` | `opencode/plugin.mjs`, the package's `main` and `./server` export: the same plugin `bulkhead setup opencode` writes, with the path to `bin/bulkhead` taken from the package |
| Pi | `pi install npm:claude-bulkhead` (or `pi -e npm:claude-bulkhead` to try it for one run) | the `pi` field of `package.json` (`"extensions": ["./pi/extension.js"]`) and the `pi-package` keyword, so the npm package is itself a [Pi package](https://pi.dev/packages). `pi/extension.js` handles `tool_call` on the `bash` and `powershell` tools and returns `{ block: true, reason }`; it is the same extension `bulkhead setup pi` writes |
| Gemini CLI | `gemini extensions install https://github.com/dooly6276/claude-bulkhead` | `gemini-extension.json` and `gemini/hooks.json` (`BeforeTool`, matcher `run_shell_command`, root from `${extensionPath}`). The install takes the release asset `bulkhead-gemini-extension.tar.gz`, built by `node scripts/build-gemini-extension.js`, which holds `gemini/hooks.json` as `hooks/hooks.json`; the skill in `skills/` loads too |
| Codex | `codex plugin marketplace add dooly6276/claude-bulkhead`, then `codex plugin add bulkhead@bulkhead`, then approve the hook in `/hooks` | `.agents/plugins/marketplace.json` (installs the npm package), `.codex-plugin/plugin.json`, whose `hooks` field points to `codex/hooks.json` (`PreToolUse`, matcher `^Bash$`, root from `$PLUGIN_ROOT`) |

A recorded Copilot CLI run with two sessions, one blocked from stopping the other's server and allowed to stop its own: [copilot-live-run.md](copilot-live-run.md).

`hooks/hooks.json` is the Claude Code file. Copilot CLI reads a plugin with a root `plugin.json` as an Agent Plugins plugin and takes its hooks only from `com.github.copilot/`, and Cursor reads only the file its manifest names, so neither picks up the Claude Code file. Copilot CLI ignores the `/bulkhead:` slash commands in `commands/` for the same reason; the skill in `skills/` loads in Copilot CLI and Cursor.

Gemini CLI loads `hooks/hooks.json` from every extension, so a plain checkout of this repository would load the Claude Code file there (the hook entries would run `node` with no script and fail at session start). That is why the Gemini extension is a release archive with its own `hooks/hooks.json`. Codex ignores hooks in a plugin whose root has an Agent Plugins `plugin.json`, which this repository has for Copilot CLI, so the Codex marketplace entry points to the npm package, which carries `.codex-plugin/plugin.json` and no root `plugin.json`. Codex asks you to approve a plugin hook once (`/hooks`) before it runs; a changed plugin needs a new approval.

Use the plugin or `bulkhead setup`, not both: with both, every command is checked twice.

## Which agents, and where

Each row was checked against the agent's own documentation or source (links below the table). "Sessions" says how `bulkhead status` and the guards recognize its live CLI process.

| Agent | Config bulkhead writes | Hook event, shell tool | Blocks with | Sessions (process) |
|---|---|---|---|---|
| Codex CLI (`codex`) | `~/.codex/hooks.json` (`$CODEX_HOME`) | `PreToolUse`, `Bash` | `permissionDecision: "deny"` (exit 2 also works) | `codex`, or `node .../@openai/codex/bin/codex.js` |
| Gemini CLI (`gemini`) | `~/.gemini/settings.json` | `BeforeTool`, `run_shell_command` | `{"decision":"deny","reason":...}` | `node .../gemini` or `@google/gemini-cli` |
| GitHub Copilot CLI (`copilot`) | `~/.copilot/hooks/bulkhead.json` (`$COPILOT_HOME`) | `preToolUse`, `bash` and `powershell` | `permissionDecision: "deny"` | `copilot`, or `node .../@github/copilot` |
| Cursor | `~/.cursor/hooks.json` | `beforeShellExecution` | `{"permission":"deny"}` | `cursor-agent` CLI only |
| opencode | `~/.config/opencode/plugins/bulkhead.js` | plugin hook `tool.execute.before`, `bash` | the plugin throws | `opencode` |
| Amp | `~/.config/amp/plugins/bulkhead.ts` | plugin event `tool.call`, shell tool | `{action: 'reject-and-continue'}` | `amp` (`@ampcode/cli`) |
| Cline | `~/.cline/hooks/PreToolUse.sh` (`.ps1` on Windows, `$CLINE_DIR`) | file hook `PreToolUse`, `run_commands` | `{"cancel":true,"errorMessage":...}` | `cline` |
| Factory Droid | `~/.factory/hooks.json` (or the `hooks` key of `settings.json` when that is where yours live) | `PreToolUse`, `Execute` | `permissionDecision: "deny"` | `droid` |
| Windsurf | `~/.codeium/windsurf/hooks.json` | `pre_run_command` | exit code 2 | none (the editor process is not tracked) |
| Devin CLI | `~/.config/devin/config.json` (`%APPDATA%\devin\config.json`) | `PreToolUse`, `exec` | exit code 2 | none (not matched) |
| Pi | `~/.pi/agent/extensions/bulkhead.js` (`$PI_CODING_AGENT_DIR`) | extension event `tool_call`, `bash` and `powershell` | `{ block: true, reason }` | `pi` (Pi sets its process title), or `node .../@earendil-works/pi-coding-agent/...` |
| Qwen Code | `~/.qwen/settings.json` (`$QWEN_HOME`) | `PreToolUse`, `run_shell_command` | `permissionDecision: "deny"` (exit 2 also works) | `qwen`, or `node .../@qwen-code/qwen-code/cli-entry.js` |
| Kimi Code | `~/.kimi-code/config.toml` (`$KIMI_CODE_HOME`; `~/.kimi/config.toml` for the older kimi-cli when only that folder exists) | `[[hooks]]` table, `PreToolUse`, `Bash` (`Shell` in kimi-cli) | `permissionDecision: "deny"` | `kimi-code` (Kimi Code sets its process title), `kimi`, `kimi.exe`, `node .../@moonshot-ai/kimi-code/dist/main.mjs`, or legacy `kimi-cli` / `python -m kimi_cli` |
| Grok Build | `~/.grok/hooks/bulkhead.json` (`$GROK_HOME`) | `PreToolUse`, Claude's `Bash` or Grok's own shell tools | `{"decision":"deny","reason":...}` | none (not matched) |
| Antigravity | `~/.gemini/config/hooks.json`, a hook group named `bulkhead` | `PreToolUse`, `run_command` | `{"decision":"deny","reason":...}` | none (not matched) |
| Goose | none (not set up by bulkhead) | none | nothing, sessions only | `goose`, `goose.exe` |
| Crush | none (not set up by bulkhead) | none | nothing, sessions only | `crush`, `crush.exe`, or `node .../@charmland/crush/run-crush.js` (the npm launcher) |
| Aider | none (no pre-command hook) | none | nothing, sessions only | `aider`, `aider.exe`, the Python console script, or `python -m aider` |
| Kilo Code | none (not set up by bulkhead) | none | nothing, sessions only | `kilo`, `kilo.exe`, or `node .../@kilocode/cli/bin/kilo` (the npm launcher, also installed as `kilocode`) |
| OpenHands | none (not set up by bulkhead) | none | nothing, sessions only | `openhands`, `openhands.exe`, or the Python console script |
| Mistral Vibe | none (not set up by bulkhead) | none | nothing, sessions only | `vibe`, `vibe.exe`, or the Python console script |
| Continue CLI | none (not set up by bulkhead) | none | nothing, sessions only | `cn`, `cn.exe`, or `node .../@continuedev/cli/dist/cn.js` |
| Rovo CLI | none (not set up by bulkhead) | none | nothing, sessions only | `rovo`, `rovo --restore`, `rovo run`, `rovodev run`, `atlassian_cli_rovodev run` or `acli rovodev run` |
| CodeBuddy Code | none (not set up by bulkhead) | none | nothing, sessions only | `codebuddy`, `codebuddy-code`, `cbc` (with or without `.exe`), or `node .../@tencent-ai/codebuddy-code/bin/codebuddy`; not `cbc-prewarm`, `codebuddy-lowmem`, or `codebuddy-acp-server`, the CodeBuddy editor, or the COIN-OR `cbc` solver run on an `.mps` or `.lp` file |
| Qoder CLI | none (not set up by bulkhead) | none | nothing, sessions only | `qodercli`, `qodercli.exe`, or `node .../@qoder-ai/qodercli/bundle/{qoder-npm-dispatcher.cjs,qodercli.js}`, or npm's link `node .../bin/qoder` (the Qoder editor is not matched) |
| Auggie CLI | none (not set up by bulkhead) | none | nothing, sessions only | `auggie`, `auggie.exe`, or `node .../@augmentcode/auggie/...` / `auggie-v2.mjs` |
| Oh My Pi | none (not set up by bulkhead) | none | nothing, sessions only | `omp`, `omp.exe`, or `bun`/`node .../@oh-my-pi/pi-coding-agent/...` or `.../bin/omp`; not `__omp_worker_*` background workers/daemon or the unrelated `oh-my-pi` npm package |
| Junie CLI | none (not set up by bulkhead) | none | nothing, sessions only | `junie`, `junie.exe`, or `node .../@jetbrains/junie/bin/index.js`, which npm's link shows as `node .../bin/junie` (the JetBrains IDE and its Junie plugin are not matched) |
| Codebuff | none (not set up by bulkhead) | none | nothing, sessions only | `codebuff`, `codebuff.exe`, `node .../node_modules/codebuff/index.js`, or `node .../bin/codebuff` or `.../bin/cb` (bare `cb` is not matched) |
| Command Code | none (not set up by bulkhead) | none | nothing, sessions only | `command-code`, `commandcode`, `cmdc` (with or without `.exe`), or `node .../node_modules/command-code/dist/index.mjs` (bare `cmd` / `cmd.exe` is not matched) |
| Nanocoder | none (not set up by bulkhead) | none | nothing, sessions only | `nanocoder`, `nanocoder.exe`, or `node .../@nanocollective/nanocoder/...` / `nanocoder`; not the background `nanocoder daemon` (`dist/daemon/entry.js`) |
| Kiro CLI | none (not set up by bulkhead) | none | nothing, sessions only | `kiro-cli`, `kiro-cli-chat` (with or without `.exe`); not `kiro-cli-term`, which wraps every shell when Kiro's shell integration is on |
| Letta Code | none (not set up by bulkhead) | none | nothing, sessions only | `letta`, `letta.exe`, or `node .../@letta-ai/letta-code/...` / `letta.js` |

The opencode, Amp and Pi rows install a small plugin, because those agents extend through code, not through a command. The plugin pipes `{ command, cwd, session_id }` to `bulkhead hook --agent opencode|amp|pi` and turns exit code 2 into the agent's own rejection. Pi's extension runs the hook as a child process without blocking Pi while it waits.

Kimi Code's config is TOML, so `bulkhead setup kimi --write` appends one `[[hooks]]` table with only the four keys Kimi accepts (`event`, `matcher`, `command`, `timeout`; one unknown key makes Kimi drop the whole file) and leaves the rest of the file as it was. Antigravity reads a hook that cannot start, crashes or prints nothing as a denial, so `bulkhead hook --agent antigravity` always answers `{"decision":"allow"}` when it lets a command through; like Copilot CLI, it needs `node` where the setup found it. Grok Build fails open and may list a new hook as disabled until you turn it on in `/hooks`.

Goose, Crush, Aider, Kilo Code, OpenHands, Mistral Vibe, Continue CLI, Rovo CLI, Kiro CLI, CodeBuddy Code, Qoder CLI, Auggie CLI, Letta Code, Oh My Pi, Junie CLI, Codebuff, Command Code and Nanocoder sessions appear in status and can own servers or folders. Goose is matched by its process name only, so another program called `goose` (the pressly/goose database migration tool, for one) is counted as a Goose session too, on a machine where Goose's config or data folders also exist. Cursor's editor, Windsurf's editor and the Kiro editor are not matched as sessions (one editor process serves every chat and cannot be told apart by its process), only the `cursor-agent` and `kiro-cli` CLIs are; Cursor and Windsurf hooks still guard every command either editor runs. Continue CLI shares `~/.continue/` with the Continue editor extension, so having only the extension installed makes bulkhead look for `cn` processes; it finds none and counts nothing.

### Verified sources

- Goose: [`goose` binary name](https://github.com/block/goose/blob/main/crates/goose-cli/Cargo.toml) (`[[bin]] name = "goose"`), [install script](https://github.com/block/goose/blob/main/download_cli.sh) (`goose` or `goose.exe` in `$GOOSE_BIN_DIR`, default `~/.local/bin`), and the config and data folders ([config files guide](https://github.com/block/goose/blob/main/documentation/docs/guides/config-files.md), [`paths.rs`](https://github.com/block/goose/blob/main/crates/goose/src/config/paths.rs)): `~/.config/goose` and `~/.local/share/goose` on Linux and macOS, `$GOOSE_PATH_ROOT` moves both.
- Crush: [install options and configuration](https://github.com/charmbracelet/crush/blob/main/README.md) (the `crush` binary; config under `~/.config/crush` and data under `~/.local/share/crush`, `$CRUSH_GLOBAL_CONFIG` and `$CRUSH_GLOBAL_DATA` override them), and the [`@charmland/crush` npm package](https://www.npmjs.com/package/@charmland/crush), whose `bin` entry `crush` is `run-crush.js`, a Node launcher that starts the native binary.
- Aider: [console script](https://github.com/Aider-AI/aider/blob/main/pyproject.toml), [module entry point](https://github.com/Aider-AI/aider/blob/main/aider/__main__.py), [installation](https://aider.chat/docs/install.html), [home configuration](https://aider.chat/docs/config/aider_conf.html), and [`~/.aider` installation record](https://github.com/Aider-AI/aider/blob/main/aider/main.py).
- Codex: <https://developers.openai.com/codex/hooks> (locations `~/.codex/hooks.json` and `config.toml`; `PreToolUse` input `session_id`, `cwd`, `tool_name: "Bash"`, `tool_input.command`; deny shape and exit 2). A new or changed hook is skipped until you trust it in `/hooks`.
- Gemini CLI: <https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md> and `docs/hooks/index.md` (`settings.json` layers `.gemini/settings.json`, `~/.gemini/settings.json`; `BeforeTool` input; `decision: "deny"`; exit 2), tool arguments in `docs/reference/tools.md` (`run_shell_command`: `command`, `dir_path`, `is_background`).
- Copilot CLI: <https://docs.github.com/en/copilot/reference/hooks-configuration> (`~/.copilot/hooks/*.json`, `.github/hooks/*.json`; camelCase payload `sessionId`, `cwd`, `toolName`, `toolArgs`; `permissionDecision`). Copilot treats a hook that crashes or exits non-zero as a denial, so `bulkhead hook --agent copilot` always exits 0.
- Cursor: <https://cursor.com/docs/hooks> (`~/.cursor/hooks.json`; `beforeShellExecution` input `command`, `cwd`, `conversation_id`; output `permission`). Cursor blocks on invalid or empty output, so the adapter always prints `{"permission":"allow"}` when it lets a command through. The CLI binary layout comes from <https://cursor.com/install>.
- opencode: plugin hook `tool.execute.before(input: { tool, sessionID, callID }, output: { args })` in `packages/plugin/src/index.ts` of <https://github.com/anomalyco/opencode> (tag v1.19.5) and the plugin guide `services/site/src/docs/v1/content/plugins.mdx` (`~/.config/opencode/plugins/`, throw to block).
- Amp: <https://ampcode.com/docs/markdown/plugin-api> and <https://ampcode.com/docs/markdown/customize/plugins> (`.amp/plugins`, `~/.config/amp/plugins`, `tool.call` with `reject-and-continue`, `helpers.shellCommandFromToolCall`).
- Cline: <https://github.com/cline/cline> `sdk/examples/hooks/README.md` and `PreToolUse_BlockDestructive.sh` (file hook payload `tool_call`, output `cancel`), `sdk/packages/shared/src/storage/paths.ts` (`~/.cline/hooks`, `$CLINE_DIR`), `sdk/packages/core/src/extensions/tools/helpers.ts` (the shapes `run_commands` accepts).
- Factory Droid: <https://docs.factory.ai/reference/hooks-reference> (served from docs.factory.com/harness/hooks; `~/.factory/hooks.json`, `PreToolUse` on `Execute`, exit 2 and `permissionDecision`).
- Windsurf: the Cascade hooks page (`pre_run_command` with `tool_info.command_line` and `cwd`, `trajectory_id`, `~/.codeium/windsurf/hooks.json`, exit 2 blocks). docs.windsurf.com now redirects to Devin Desktop and no longer serves that page, so it was read from an archived copy of <https://docs.windsurf.com/windsurf/cascade/hooks>.
- Devin CLI: <https://docs.devin.ai/cli/extensibility/hooks/overview.md> (`PreToolUse`, `tool_name: "exec"`, `~/.config/devin/config.json`, exit 2).
- Pi: `docs/extensions.md` and `docs/packages.md` in <https://github.com/earendil-works/pi> (npm `@earendil-works/pi-coding-agent` 1.5.2: `tool_call` event with `toolName` and `input.command`, `ctx.cwd`, `ctx.sessionManager.getSessionId()`, `{ block: true, reason }`; extensions in `~/.pi/agent/extensions/`; a package declares `pi.extensions` and the `pi-package` keyword for <https://pi.dev/packages>). The bash and powershell tool names come from `dist/core/tools/bash.js` and `powershell.js`, the process title from `dist/cli/setup.js`. Tested by running a Pi 1.5.2 session through its SDK with Pi's own faux model provider and the package loaded from its `package.json`: `echo` ran, `git push --force origin main` came back as a tool error with bulkhead's message.
- Qwen Code: <https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/> (`PreToolUse` in the `hooks` key of `settings.json`, regex `matcher` on `tool_name`, payload `session_id`, `cwd`, `tool_name: "run_shell_command"`, `tool_input.command`, deny shape and exit 2; other exit codes let the call through). The user settings path is `Storage.getGlobalSettingsPath()` in `packages/core/src/config/storage.ts` (`$QWEN_HOME` or `~/.qwen`), the `directory` and `is_background` arguments are `ShellToolParams` in `packages/core/src/tools/shell.ts` of <https://github.com/QwenLM/qwen-code>.
- Kimi Code: <https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html> (`[[hooks]]` in `~/.kimi-code/config.toml`, the four allowed keys, regex `matcher` on the tool name, `Bash`, `tool_input.command`, exit 2 or `permissionDecision: "deny"`, fail-open on crash and timeout), and the [`@moonshot-ai/kimi-code` package](https://github.com/MoonshotAI/kimi-code/blob/main/apps/kimi-code/package.json) (`bin: { "kimi": "dist/main.mjs" }`; `main()` in `dist/main.mjs` of 2.9.1 sets `process.title` to `kimi-code`). The older kimi-cli: <https://moonshotai.github.io/kimi-cli/en/customization/hooks.html> (`~/.kimi/config.toml`, shell tool `Shell`), [`pyproject.toml`](https://github.com/MoonshotAI/kimi-cli/blob/main/pyproject.toml) (`kimi` and `kimi-cli` console scripts), and [`share.py`](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/share.py) (`~/.kimi` and `$KIMI_SHARE_DIR`).
- Grok Build: <https://docs.x.ai/build/features/hooks> (`~/.grok/hooks/*.json`, `PreToolUse`, camelCase `toolName`, `toolInput`, `cwd`, `workspaceRoot`, `sessionId`; `{"decision":"deny","reason":...}` or exit 2; timeouts, crashes and malformed output fail open; Claude tool names such as `Bash` are mapped to Grok's). The native shell tool names (`run_terminal_command`, `run_terminal_cmd`, `bash`, `Shell`) and their `workdir` and `working_directory` arguments are not on that page; they come from cc-safety-net's Grok adapter, so the matcher lists both forms.
- Antigravity: <https://antigravity.google/docs/hooks> (`~/.gemini/config/hooks.json` and `.agents/hooks.json` for the app, CLI and IDE; named hook groups; `PreToolUse` input `toolCall: { name: "run_command", args: { CommandLine, Cwd } }`, `conversationId`, `workspacePaths`; output `decision` is required, `allow` or `deny`, with `reason`). The page does not say what a failing hook does; cc-safety-net reports that the Antigravity CLI treats it as a denial, which is why bulkhead always answers.
- Kilo Code: [CLI documentation](https://kilo.ai/docs/code-with-ai/platforms/cli) (global configuration under `~/.config/kilo/`, project configuration under `.kilo/`, and legacy `.kilocode/` support), [settings documentation](https://kilo.ai/docs/getting-started/settings) (`~/.config/kilo/kilo.jsonc` and project-level config locations), [session history and search](https://kilo.ai/docs/code-with-ai/agents/session-history) (confirms the global database location under `~/.local/share/kilo/`), and the [`@kilocode/cli` npm package](https://www.npmjs.com/package/@kilocode/cli) (`kilo` and `kilocode` bin aliases; `bin/kilo` is a node script that starts the native `kilo` or `kilo.exe` executable, or the copy postinstall caches as `bin/.kilo`). The folder names are in `packages/core/src/global.ts` (`app = "kilo"` under the XDG config and data folders).
- OpenHands: [OpenHands CLI](https://github.com/OpenHands/OpenHands-CLI) (`pyproject.toml` declares the `openhands` console script for `openhands_cli.entrypoint:main`; configuration lives in `~/.openhands/`).
- Mistral Vibe: [Mistral Vibe repository](https://github.com/mistralai/mistral-vibe) (`pyproject.toml` declares the `vibe` console script for `vibe.cli.launcher:main`), and [configuration docs](https://docs.mistral.ai/mistral-vibe/introduction/configuration) (`~/.vibe` and `$VIBE_HOME`).
- Continue CLI: [`@continuedev/cli` npm package](https://www.npmjs.com/package/@continuedev/cli) (`bin: { "cn": "dist/cn.js" }`) and [Continue CLI documentation](https://docs.continue.dev/cli/overview) (shares `~/.continue/` configuration directory).
- The [Rovo CLI launch instructions](https://community.atlassian.com/forums/discussion/3315222/introducing-rovo-cli-beta) cover `rovo`, the earlier `acli rovodev run` command and the `~/.rovo` and `~/.rovodev` folders. The [Unix installer](https://acli.atlassian.com/plugins/rovodev/install) and [Windows installer](https://acli.atlassian.com/plugins/rovodev/install.ps1) show the launcher and bundled executable names.
- CodeBuddy Code: [`@tencent-ai/codebuddy-code` npm package (`2.192.0`)](https://www.npmjs.com/package/@tencent-ai/codebuddy-code) (`bin` entries `codebuddy`, `codebuddy-code`, and `cbc` → `bin/codebuddy`; helper bins `cbc-prewarm`, `codebuddy-lowmem`, and `codebuddy-acp-server` excluded), with global config in `~/.codebuddy` (`$CODEBUDDY_CONFIG_DIR`).
- Qoder CLI: [`@qoder-ai/qodercli` npm package](https://www.npmjs.com/package/@qoder-ai/qodercli) v1.2.7 (`bin`: `qoder` -> `bundle/qoder-npm-dispatcher.cjs`, `qodercli` -> `bundle/qodercli.js`; `$QODER_CONFIG_DIR` overrides config root) and [Qoder CLI settings reference](https://docs.qoder.com/cli/settings-reference) (`~/.qoder/settings.json`).
- Auggie CLI: [`@augmentcode/auggie` npm package](https://www.npmjs.com/package/@augmentcode/auggie) v1.3.1 (`bin`: `auggie` -> `auggie-v2.mjs`) and [Augment documentation](https://docs.augmentcode.com) (`~/.augment/settings.json`).
- Oh My Pi: [`@oh-my-pi/pi-coding-agent` package.json](https://github.com/can1357/oh-my-pi/blob/main/packages/coding-agent/package.json) (v19.9.1; npm publishes `bin: { "omp": "dist/cli.js" }`; distinct from the unrelated `oh-my-pi` package), [`dirs.ts`](https://github.com/can1357/oh-my-pi/blob/main/packages/utils/src/dirs.ts) (`~/.omp/`, or `$HOME/$PI_CONFIG_DIR`), [`process-name.ts`](https://github.com/can1357/oh-my-pi/blob/main/packages/utils/src/process-name.ts) (`process.title` and Linux `comm` set to `omp`), and [`worker-selectors.ts`](https://github.com/can1357/oh-my-pi/blob/main/packages/coding-agent/src/cli/worker-selectors.ts) (`__omp_worker_*` background workers and daemon).
- Junie CLI: [`@jetbrains/junie` npm package](https://www.npmjs.com/package/@jetbrains/junie) (bin `junie` -> `bin/index.js`) and the [Junie CLI configuration docs](https://junie.jetbrains.com/docs/junie-cli-configuration.html) (user config in `~/.junie/config.json`, `$JUNIE_HOME` moves the Junie home folder).
- Codebuff: [`codebuff` npm package](https://www.npmjs.com/package/codebuff) v1.0.689 (`bin`: `codebuff` and `cb` -> `index.js`, whose `launcher.js` spawns `~/.config/manicode/codebuff` or `codebuff.exe`) and [`cli/src/utils/config-dir.ts`](https://github.com/CodebuffAI/codebuff/blob/main/cli/src/utils/config-dir.ts) (`~/.config/manicode`, overridden by `$FREEBUFF_CONFIG_DIR`).
- Command Code: [`command-code` npm package](https://www.npmjs.com/package/command-code) v1.100.4 (`bin`: `command-code`, `commandcode`, `cmdc`, `cmd` -> `dist/index.mjs`; on Windows the short alias is `cmdc` because `cmd` is the Windows shell) and [Command Code documentation](https://commandcode.ai/docs) (`~/.commandcode`).
- Nanocoder: [`@nanocollective/nanocoder` package.json](https://github.com/Nano-Collective/nanocoder/blob/main/package.json) (v1.33.0, `bin: { "nanocoder": "dist/cli.js" }`) and [`source/config/platform-dirs.ts`](https://github.com/Nano-Collective/nanocoder/blob/main/source/config/platform-dirs.ts) (`~/.config/nanocoder`, `~/.local/share/nanocoder`, `~/Library/Preferences/nanocoder`, `~/Library/Application Support/nanocoder`, overridden by `$NANOCODER_CONFIG_DIR` / `$NANOCODER_DATA_DIR`).
- Kiro CLI: [official CLI documentation](https://kiro.dev/docs/cli/), the [install script](https://cli.kiro.dev/install) (`kiro-cli` and `kiro-cli-chat`) and the [themes page](https://kiro.dev/docs/cli/terminal-ui/themes/) (`~/.kiro/`, or `$KIRO_HOME`). `kiro-cli-term` is the shell wrapper described in [kirodotdev/Kiro#5711](https://github.com/kirodotdev/Kiro/issues/5711) and [#12166](https://github.com/kirodotdev/Kiro/issues/12166).
- Letta Code: [`@letta-ai/letta-code` package.json](https://github.com/letta-ai/letta-code/blob/main/package.json) (v0.34.134, `bin: { "letta": "dist/letta.js" }`) and [`src/utils/settings-path.ts`](https://github.com/letta-ai/letta-code/blob/main/src/utils/settings-path.ts) (`~/.letta/`, overridden by `$LETTA_CONFIG_DIR` or legacy `$LETTA_HOME`).

The process patterns come from each package's published `bin` entry and the launcher source (`codex-cli/bin/codex.js`, Gemini's `relaunch.ts`) and install script, not from running the agents. If an agent's launcher changes and a session is not listed in `bulkhead status`, the guards for it still work; only the cross-session ownership for that agent is missing.

## What bulkhead guards for these agents

- The Bash guards, as for Claude Code. [kill-guard](guards/kill-guard.md) also treats `codex`, `gemini`, `copilot`, `opencode`, `cline`, `droid`, `cursor-agent`, `pi` and `qwen` as shared programs, so killing one by name is blocked.
- [port-guard](guards/port-guard.md): a dev server another session's tree is listening on is protected whichever agent owns it, and your own agent's servers are not blocked. The message says which agent owns the port ("another Codex session").
- [checkout-guard](guards/checkout-guard.md): `git checkout`, `stash`, `add -A` and `rm -rf` of a folder another agent works in are blocked. For other agents the folder is the process's working directory: `lsof` on macOS (one call for all agents), `/proc/<pid>/cwd` on Linux. On Windows there is no cheap way to read it, so checkout-guard cannot see other agents' folders there (port-guard and the process tree still work). The process table is read only when one of the agents' config folders (`~/.codex`, `~/.gemini`, `~/.pi/agent`, `~/.qwen`, ...) exists, so a machine without them pays nothing.
- `bulkhead status` and `bulkhead top` list the sessions. `status` gets an `AGENT` column as soon as one session is not Claude Code:

```
SESSION  AGENT   STARTED       RSS     PROJECT
18672    claude  Oct 12 17:49  1.4 GB  ~/src/acme-web
  :3000  node  pid 24632
21040    codex   09:12         410 MB  ~/src/acme-api
```

- `bulkhead log` records the agent on each block (`agent` in `events.jsonl`).

Not available for other agents: [orphan-reaper](guards/orphan-reaper.md) (it relies on Claude Code's session end event and session files), the status line, and the `/bulkhead:` slash commands. Guard settings, `BULKHEAD_DISABLE` and the `.claude/bulkhead.json` project file apply to every agent. The block messages talk about Claude sessions in a few places; the agents read them as plain instructions.

## Removing it

Delete the bulkhead entry from the config file (or restore `<file>.bulkhead-backup`), or for the plugin and file agents delete the file bulkhead created. A plugin install is removed with `copilot plugin uninstall bulkhead`, by deleting `~/.cursor/plugins/local/bulkhead`, by taking `claude-bulkhead` out of opencode's `plugin` list, or with `pi remove npm:claude-bulkhead`.
