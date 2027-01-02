'use strict'
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const { agentOf, agentLabel, installedAgents } = require('../src/agents')
const { findSessions, ownSession, readCwds, readLiveSessionFiles, sessionRoots } = require('../src/sessions')
const { check: checkPort } = require('../src/port-guard')
const { classify } = require('../src/checkout-guard')
const { collect, render } = require('../src/status')

const t0 = Date.UTC(2026, 10, 11, 8)
const MB = 2 ** 20
const proc = (pid, ppid, name, cmd, start = t0, rss = 0) => ({ pid, ppid, name, cmd, start, rss, claudePid: null })

// Command lines as each OS shows them for the agent's published launcher (npm bin entries and
// install scripts; see docs/other-agents.md).
const SHAPES = {
  codex: [
    proc(1, 0, 'codex', '/opt/homebrew/bin/codex --full-auto'),
    proc(1, 0, 'codex', '/home/dev/.npm-global/lib/node_modules/@openai/codex/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/codex/codex'),
    proc(1, 0, 'node', 'node /home/dev/.npm-global/lib/node_modules/@openai/codex/bin/codex.js'),
    proc(1, 0, 'codex.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\vendor\\x86_64-pc-windows-msvc\\codex\\codex.exe"'),
  ],
  gemini: [
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@google/gemini-cli/bundle/gemini.js'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/gemini'),
    proc(1, 0, 'node', 'node --max-old-space-size=8192 /opt/homebrew/bin/gemini'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js'),
  ],
  copilot: [
    proc(1, 0, 'node', 'node /usr/lib/node_modules/@github/copilot/npm-loader.js'),
    proc(1, 0, 'copilot', '/home/dev/.local/bin/copilot --banner'),
  ],
  cursor: [
    proc(1, 0, 'cursor-agent', '/Users/dev/.local/share/cursor-agent/versions/2026.11.11-043ef28/cursor-agent'),
    proc(1, 0, 'node', '/Users/dev/.local/share/cursor-agent/versions/2026.11.11-043ef28/node /Users/dev/.local/share/cursor-agent/versions/2026.11.11-043ef28/index.js'),
    proc(1, 0, 'agent', '/Users/dev/.local/share/cursor-agent/versions/2026.11.11-043ef28/cursor-agent chat'),
  ],
  opencode: [
    proc(1, 0, 'opencode', '/usr/local/lib/node_modules/opencode-ai/bin/opencode'),
    proc(1, 0, 'opencode.exe', 'C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\opencode-ai\\bin\\opencode.exe'),
  ],
  amp: [
    proc(1, 0, 'amp', '/usr/local/lib/node_modules/@sourcegraph/amp/node_modules/@ampcode/cli/bin/amp.exe'),
    proc(1, 0, 'amp', 'amp'),
  ],
  cline: [
    proc(1, 0, 'cline', '/usr/local/lib/node_modules/cline/bin/cline'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/cline/bin/cline --yolo'),
  ],
  droid: [
    proc(1, 0, 'droid', '/home/dev/.local/bin/droid'),
    proc(1, 0, 'node', 'node /usr/lib/node_modules/@factory/cli/bin/droid'),
  ],
  pi: [
    // macOS ps shows the process.title Pi sets as the whole command line
    proc(1, 0, 'node', 'pi'),
    proc(1, 0, 'pi', 'pi'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js --model x'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/pi'),
    proc(1, 0, 'node', 'pi-rpc'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js'),
  ],
  qwen: [
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@qwen-code/qwen-code/cli-entry.js'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/qwen'),
    proc(1, 0, 'qwen', 'qwen'),
  ],
  goose: [
    proc(1, 0, 'goose', '/home/dev/.local/bin/goose session'),
    proc(1, 0, 'goose', 'goose run -t "fix the build"'),
    proc(1, 0, 'goose.exe', '"C:\\Users\\dev\\.local\\bin\\goose.exe"'),
  ],
  kilo: [
    proc(1, 0, 'kilo', '/home/dev/.local/bin/kilo'),
    proc(1, 0, 'kilo.exe', '"C:\\Users\\dev\\.local\\bin\\kilo.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@kilocode/cli/bin/kilo'),
    proc(1, 0, 'node', 'node /usr/local/bin/kilo run "fix the build"'),
    proc(1, 0, 'node', 'node /usr/local/bin/kilocode'),
    proc(1, 0, '.kilo', '/usr/local/lib/node_modules/@kilocode/cli/bin/.kilo'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@kilocode\\cli\\bin\\kilo"'),
  ],
  crush: [
    proc(1, 0, 'crush', '/opt/homebrew/bin/crush'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@charmland/crush/run-crush.js'),
    proc(1, 0, 'crush.exe', '"C:\\Users\\dev\\scoop\\apps\\crush\\current\\crush.exe"'),
  ],
  aider: [
    proc(1, 0, 'aider', '/home/dev/.local/bin/aider --model example'),
    proc(1, 0, 'python3.12', '/home/dev/.local/share/uv/tools/aider-chat/bin/python3.12 /home/dev/.local/bin/aider'),
    proc(1, 0, 'Python', '/opt/python/bin/python3 /home/dev/.local/share/pipx/venvs/aider-chat/bin/aider'),
    proc(1, 0, 'python3', '/usr/local/bin/python3 /usr/local/bin/aider'),
    proc(1, 0, 'python3', 'python3 -m aider --model example'),
    proc(1, 0, 'python3', 'python3 -u -m aider'),
    proc(1, 0, 'python.exe', 'python.exe -X utf8 -m aider --model example'),
    proc(1, 0, 'aider.exe', '"C:\\Users\\dev\\AppData\\Local\\Programs\\Python\\Python312\\Scripts\\aider.exe"'),
  ],
  kimi: [
    proc(1, 0, 'kimi', '/home/dev/.local/bin/kimi'),
    proc(1, 0, 'kimi-code', 'kimi-code'),
    proc(1, 0, 'kimi.exe', '"C:\\Users\\dev\\.local\\bin\\kimi.exe"'),
    proc(1, 0, 'kimi-cli', '/home/dev/.local/bin/kimi-cli'),
    proc(1, 0, 'kimi-cli.exe', '"C:\\Users\\dev\\AppData\\Local\\Programs\\Python\\Python312\\Scripts\\kimi-cli.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@moonshot-ai/kimi-code/dist/main.mjs'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/kimi'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@moonshot-ai\\kimi-code\\dist\\main.mjs"'),
    proc(1, 0, 'python3.12', '/home/dev/.local/share/uv/tools/kimi-cli/bin/python3.12 /home/dev/.local/bin/kimi'),
    proc(1, 0, 'python3', '/usr/local/bin/python3 /usr/local/bin/kimi-cli'),
    proc(1, 0, 'python3', 'python3 -m kimi_cli'),
    proc(1, 0, 'python3', 'python3 -u -m kimi_cli'),
    proc(1, 0, 'python.exe', 'python.exe -X utf8 -m kimi_cli'),
  ],
  openhands: [
    proc(1, 0, 'openhands', 'openhands'),
    proc(1, 0, 'python3', 'python3 /home/dev/.local/bin/openhands'),
    proc(1, 0, 'python3', 'python3 -m openhands_cli'),
  ],
  vibe: [
    proc(1, 0, 'vibe', '/home/dev/.local/bin/vibe'),
    proc(1, 0, 'vibe.exe', '"C:\\Users\\dev\\.local\\bin\\vibe.exe"'),
    proc(1, 0, 'python3.12', '/home/dev/.local/share/uv/tools/mistral-vibe/bin/python3.12 /home/dev/.local/bin/vibe'),
    proc(1, 0, 'python3', 'python3 -m vibe'),
  ],
  continue: [
    proc(1, 0, 'cn', '/usr/local/bin/cn'),
    proc(1, 0, 'cn.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\cn.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@continuedev/cli/dist/cn.js'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@continuedev\\cli\\dist\\cn.js"'),
  ],
  rovo: [
    proc(1, 0, 'rovo', '/usr/local/bin/rovo'),
    proc(1, 0, 'rovo', 'rovo --restore'),
    proc(1, 0, 'atlassian_cli_r', 'rovo run --restore'),
    proc(1, 0, 'atlassian_cli_r', 'rovodev run'),
    proc(1, 0, 'atlassian_cli_ro', '/opt/rovo/current/atlassian_cli_rovodev run'),
    proc(1, 0, 'rovo.exe', '"C:\\Program Files\\Rovo\\rovo.exe" run'),
    proc(1, 0, 'atlassian_cli_rovodev.exe', '"C:\\Program Files\\Rovo\\atlassian_cli_rovodev.exe" "run" "--restore"'),
    proc(1, 0, 'acli', '/usr/local/bin/acli rovodev run'),
    proc(1, 0, 'acli.exe', 'acli.exe "rovodev" "run"'),
  ],
  codebuddy: [
    proc(1, 0, 'codebuddy', '/usr/local/bin/codebuddy'),
    proc(1, 0, 'codebuddy-code', '/usr/local/bin/codebuddy-code'),
    proc(1, 0, 'cbc', 'cbc --version'),
    proc(1, 0, 'cbc', 'cbc "fix the failing test"'),
    proc(1, 0, 'node', 'node /usr/local/bin/cbc'),
    proc(1, 0, 'codebuddy.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\codebuddy.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@tencent-ai/codebuddy-code/bin/codebuddy'),
  ],
  qoder: [
    proc(1, 0, 'qodercli', '/home/dev/.local/bin/qodercli'),
    proc(1, 0, 'qodercli.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\qodercli.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@qoder-ai/qodercli/bundle/qoder-npm-dispatcher.cjs'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@qoder-ai/qodercli/bundle/qodercli.js'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/qoder'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@qoder-ai\\qodercli\\bundle\\qoder-npm-dispatcher.cjs"'),
  ],
  auggie: [
    proc(1, 0, 'auggie', '/home/dev/.local/bin/auggie'),
    proc(1, 0, 'auggie.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\auggie.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@augmentcode/auggie/auggie-v2.mjs'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@augmentcode\\auggie\\auggie-v2.mjs"'),
  ],
  omp: [
    proc(1, 0, 'omp', '/home/dev/.local/bin/omp'),
    proc(1, 0, 'omp.exe', '"C:\\Users\\dev\\.local\\bin\\omp.exe"'),
    proc(1, 0, 'bun', 'omp'),
    proc(1, 0, 'bun', 'bun /opt/homebrew/bin/omp'),
    proc(1, 0, 'bun', 'bun /usr/local/lib/node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js'),
    proc(1, 0, 'bun.exe', '"C:\\Users\\dev\\.bun\\bin\\bun.exe" "C:\\Users\\dev\\.bun\\install\\global\\node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js"'),
  ],
  junie: [
    proc(1, 0, 'junie', '/home/dev/.local/bin/junie'),
    proc(1, 0, 'junie.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\junie.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@jetbrains/junie/bin/index.js'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/junie'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@jetbrains\\junie\\bin\\index.js"'),
  ],
  codebuff: [
    proc(1, 0, 'codebuff', '/home/dev/.config/manicode/codebuff'),
    proc(1, 0, 'codebuff.exe', '"C:\\Users\\dev\\.config\\manicode\\codebuff.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/codebuff/index.js'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/cb'),
    proc(1, 0, 'node', 'node /opt/homebrew/bin/codebuff'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\codebuff\\index.js"'),
  ],
  commandcode: [
    proc(1, 0, 'command-code', '/usr/local/bin/command-code'),
    proc(1, 0, 'commandcode', '/usr/local/bin/commandcode'),
    proc(1, 0, 'cmdc', '/usr/local/bin/cmdc'),
    proc(1, 0, 'cmdc.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\cmdc.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/command-code/dist/index.mjs'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\command-code\\dist\\index.mjs"'),
  ],
  nanocoder: [
    proc(1, 0, 'nanocoder', '/home/dev/.local/bin/nanocoder'),
    proc(1, 0, 'nanocoder.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\nanocoder.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@nanocollective/nanocoder/dist/cli.js'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@nanocollective\\nanocoder\\dist\\cli.js"'),
  ],
  kiro: [
    proc(1, 0, 'kiro-cli', '/home/dev/.local/bin/kiro-cli chat'),
    proc(1, 0, 'kiro-cli-chat', '/home/dev/.local/bin/kiro-cli-chat'),
    proc(1, 0, 'kiro-cli.exe', '"C:\\Users\\dev\\.local\\bin\\kiro-cli.exe" chat'),
  ],
  letta: [
    proc(1, 0, 'letta', '/home/dev/.local/bin/letta'),
    proc(1, 0, 'letta.exe', '"C:\\Users\\dev\\AppData\\Roaming\\npm\\letta.exe"'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@letta-ai/letta-code/dist/letta.js'),
    proc(1, 0, 'node.exe', '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@letta-ai\\letta-code\\dist\\letta.js"'),
  ],
}

test('recognizes each agent CLI as the process the platform shows', () => {
  for (const [agent, shapes] of Object.entries(SHAPES)) {
    for (const p of shapes) assert.strictEqual(agentOf(p), agent, `${agent}: ${p.cmd}`)
  }
})

test('leaves look-alikes alone', () => {
  for (const p of [
    proc(1, 0, 'node', 'node server.js'),
    proc(1, 0, 'node', 'node /home/dev/gemini/server.js'),
    proc(1, 0, 'node', 'node /home/dev/app/gemini-utils.js'),
    proc(1, 0, 'vim', 'vim codex.md'),
    proc(1, 0, 'codex-helper', 'codex-helper --serve'),
    proc(1, 0, 'bash', 'bash -c "codex exec fix the bug"'),
    proc(1, 0, 'Cursor', '/Applications/Cursor.app/Contents/MacOS/Cursor'),
    proc(1, 0, 'Cursor Helper', '/Applications/Cursor.app/Contents/Frameworks/Cursor Helper.app/Contents/MacOS/Cursor Helper --type=renderer'),
    proc(1, 0, 'ampd', 'ampd'),
    proc(1, 0, 'goosefs', 'goosefs serve'),
    proc(1, 0, 'vim', 'vim goose.md'),
    proc(1, 0, 'crushed', 'crushed serve'),
    proc(1, 0, 'node', 'node /home/dev/app/crush-utils.js'),
    proc(1, 0, 'vim', 'vim crush.md'),
    proc(1, 0, 'python3', 'python3 -m droid_tools'),
    proc(1, 0, 'python3', 'python3 /home/dev/app.py /home/dev/.local/bin/aider'),
    proc(1, 0, 'python3', 'python3 /home/dev/aider-tools.py'),
    proc(1, 0, 'python3', 'python3 -m pytest tests/test_aider_utils.py'),
    proc(1, 0, 'python3', 'python3 -m aider_tools'),
    proc(1, 0, 'python3', 'python3 -u -m pytest -k aider'),
    proc(1, 0, 'node', 'node /home/dev/aider'),
    proc(1, 0, 'node', 'node /home/dev/scripts/pi.js'),
    proc(1, 0, 'node', 'node /home/dev/pi'),
    proc(1, 0, 'pip', 'pip install pi'),
    proc(1, 0, 'python3', 'python3 pi.py'),
    proc(1, 0, 'kilocode-helper', 'kilocode-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/kilo-tools/index.js'),
    proc(1, 0, 'kimi-helper', 'kimi-helper --serve'),
    proc(1, 0, 'kimi-codex', 'kimi-codex --serve'),
    proc(1, 0, 'vim', 'vim kimi.md'),
    proc(1, 0, 'node', 'node /home/dev/app/kimi-utils.js'),
    proc(1, 0, 'python3', 'python3 /home/dev/kimi-tools.py'),
    proc(1, 0, 'python3', 'python3 -m pytest tests/test_kimi_cli.py'),
    proc(1, 0, 'python3', 'python3 -m kimi_cli_tools'),
    proc(1, 0, 'python3', 'python3 /home/dev/app.py /home/dev/.local/bin/kimi'),
    proc(1, 0, 'vim', 'vim openhands.md'),
    proc(1, 0, 'python3', 'python3 -m openhands_tools'),
    proc(1, 0, 'vibe-helper', 'vibe-helper --serve'),
    proc(1, 0, 'python3', 'python3 -m vibe_tools'),
    proc(1, 0, 'cn-helper', 'cn-helper --serve'),
    proc(1, 0, 'auggie-helper', 'auggie-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/app/auggie-utils.js'),
    proc(1, 0, 'node', 'node /home/dev/app/cn-utils.js'),
    proc(1, 0, 'rovo', 'rovo auth login'),
    proc(1, 0, 'rovo', 'rovo --restore-config'),
    proc(1, 0, 'atlassian_cli_r', 'atlassian_cli_rovodev doctor'),
    proc(1, 0, 'acli', 'acli jira issue list'),
    proc(1, 0, 'acli', 'acli rovodev auth login'),
    proc(1, 0, 'bash', 'bash -c "rovo run"'),
    proc(1, 0, 'rovo-helper', 'rovo-helper run'),
    proc(1, 0, 'rovo', 'rovo runbook'),
    proc(1, 0, 'rovo.exe', 'rovo.exe "runbook"'),
    proc(1, 0, 'cbc-prewarm', '/usr/local/bin/cbc-prewarm'),
    proc(1, 0, 'codebuddy-lowmem', '/usr/local/bin/codebuddy-lowmem'),
    proc(1, 0, 'codebuddy-acp-server', '/usr/local/bin/codebuddy-acp-server'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@tencent-ai/codebuddy-code/bin/cbc-prewarm'),
    proc(1, 0, 'bash', 'bash -c "codebuddy"'),
    proc(1, 0, 'CodeBuddy', '/Applications/CodeBuddy.app/Contents/MacOS/CodeBuddy'),
    proc(1, 0, 'CodeBuddy.exe', '"C:\\Users\\dev\\AppData\\Local\\Programs\\CodeBuddy\\CodeBuddy.exe"'),
    proc(1, 0, 'cbc', '/opt/homebrew/bin/cbc /tmp/3f1c-pulp.mps -sec 60 -branch -printingOptions all -solution /tmp/3f1c-pulp.sol'),
    proc(1, 0, 'cbc.exe', 'cbc.exe -sec 60 -import "C:\\Temp\\model.lp" -stat=1 -solve'),
    proc(1, 0, 'Qoder', '/Applications/Qoder.app/Contents/MacOS/Qoder'),
    proc(1, 0, 'Qoder Helper', '/Applications/Qoder.app/Contents/Frameworks/Qoder Helper.app/Contents/MacOS/Qoder Helper --type=renderer'),
    proc(1, 0, 'qoder', '/usr/local/bin/qoder'),
    proc(1, 0, 'qodercli-helper', 'qodercli-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/app/qodercli-utils.js'),
    proc(1, 0, 'omp', '/home/dev/.local/bin/omp __omp_worker_daemon'),
    proc(1, 0, 'bun', 'bun /usr/local/lib/node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js __omp_worker_auto_update'),
    proc(1, 0, 'oh-my-pi', '/usr/local/bin/oh-my-pi'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/oh-my-pi/bin/oh-my-pi.js'),
    proc(1, 0, 'OMP', '/usr/local/bin/OMP'),
    proc(1, 0, 'omp-helper', 'omp-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/scripts/omp.js'),
    proc(1, 0, 'bash', 'bash -c "omp"'),
    proc(1, 0, 'idea64', '/opt/idea/bin/idea64'),
    proc(1, 0, 'junie-helper', 'junie-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/app/junie-utils.js'),
    proc(1, 0, 'vim', 'vim junie.md'),
    proc(1, 0, 'cb', 'cb --copy'),
    proc(1, 0, 'node', 'node /home/dev/src/codebuff/server.js'),
    proc(1, 0, 'node', 'node /home/dev/scripts/cb.js'),
    proc(1, 0, 'Codebuff', '/Applications/Codebuff.app/Contents/MacOS/Codebuff'),
    proc(1, 0, 'codebuff-helper', 'codebuff-helper --serve'),
    proc(1, 0, 'bash', 'bash -c "codebuff"'),
    proc(1, 0, 'cmd', 'cmd /c echo hi'),
    proc(1, 0, 'node', 'node /home/dev/src/command-code/server.js'),
    proc(1, 0, 'node', 'node /home/dev/app/my-cmdc'),
    proc(1, 0, 'cmd.exe', 'C:\\Windows\\System32\\cmd.exe /c dir'),
    proc(1, 0, 'node', 'node /home/dev/scripts/cmd.js'),
    proc(1, 0, 'command-code-helper', 'command-code-helper --serve'),
    proc(1, 0, 'bash', 'bash -c "cmdc login"'),
    proc(1, 0, 'Nanocoder', '/Applications/Nanocoder.app/Contents/MacOS/Nanocoder'),
    proc(1, 0, 'node', 'node /usr/local/lib/node_modules/@nanocollective/nanocoder/dist/daemon/entry.js'),
    proc(1, 0, 'nanocoder-helper', 'nanocoder-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/app/nanocoder-utils.js'),
    proc(1, 0, 'vim', 'vim nanocoder.md'),
    proc(1, 0, 'Kiro', '/Applications/Kiro.app/Contents/MacOS/Kiro'),
    proc(1, 0, 'kiro', '/usr/local/bin/kiro'),
    proc(1, 0, 'kiro-cli-helper', 'kiro-cli-helper --serve'),
    proc(1, 0, 'kiro-cli-term', '/home/dev/.local/bin/kiro-cli-term'),
    proc(1, 0, 'kiro-cli-term', 'bash (kiro-cli-term)'),
    proc(1, 0, 'bash', 'bash -c "kiro-cli chat"'),
    proc(1, 0, 'Letta', '/Applications/Letta.app/Contents/MacOS/Letta'),
    proc(1, 0, 'letta-helper', 'letta-helper --serve'),
    proc(1, 0, 'node', 'node /home/dev/app/letta-utils.js'),
    proc(1, 0, 'vim', 'vim letta.md'),
  ]) assert.strictEqual(agentOf(p), null, p.cmd)
  assert.strictEqual(agentOf(null), null)
})

test('labels', () => {
  assert.strictEqual(agentLabel('codex'), 'Codex')
  assert.strictEqual(agentLabel('pi'), 'Pi')
  assert.strictEqual(agentLabel('qwen'), 'Qwen Code')
  assert.strictEqual(agentLabel('kimi'), 'Kimi Code')
  assert.strictEqual(agentLabel('openhands'), 'OpenHands')
  assert.strictEqual(agentLabel('vibe'), 'Mistral Vibe')
  assert.strictEqual(agentLabel('continue'), 'Continue')
  assert.strictEqual(agentLabel('rovo'), 'Rovo')
  assert.strictEqual(agentLabel('codebuddy'), 'CodeBuddy Code')
  assert.strictEqual(agentLabel('qoder'), 'Qoder CLI')
  assert.strictEqual(agentLabel('auggie'), 'Auggie CLI')
  assert.strictEqual(agentLabel('omp'), 'Oh My Pi')
  assert.strictEqual(agentLabel('junie'), 'Junie CLI')
  assert.strictEqual(agentLabel('codebuff'), 'Codebuff')
  assert.strictEqual(agentLabel('commandcode'), 'Command Code')
  assert.strictEqual(agentLabel('nanocoder'), 'Nanocoder')
  assert.strictEqual(agentLabel('kiro'), 'Kiro CLI')
  assert.strictEqual(agentLabel('letta'), 'Letta Code')
  assert.strictEqual(agentLabel('claude'), 'Claude')
  assert.strictEqual(agentLabel(undefined), 'Claude')
  assert.strictEqual(agentLabel('newagent'), 'newagent')
})

test('an agent is installed when its folder exists, also under XDG_CONFIG_HOME', () => {
  const home = '/home/dev'
  const has = set => p => set.includes(p.replace(/\\/g, '/'))
  assert.deepStrictEqual(installedAgents(home, has([]), {}), [])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.codex', '/home/dev/.gemini']), {}), ['codex', 'gemini'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.config/opencode']), {}), ['opencode'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.aider.conf.yml']), {}), ['aider'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.aider']), {}), ['aider'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.local/bin/aider']), {}), ['aider'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.openhands']), {}), ['openhands'])
  assert.deepStrictEqual(installedAgents(home, has(['/xdg/amp']), { XDG_CONFIG_HOME: '/xdg' }), ['amp'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/copilot-home']), { COPILOT_HOME: '/work/copilot-home' }), ['copilot'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/codex-b']), { CODEX_HOME: '/work/codex-b' }), ['codex'])
  assert.deepStrictEqual(installedAgents(home, has([]), { COPILOT_HOME: '/work/missing' }), [])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.pi/agent', '/home/dev/.qwen']), {}), ['pi', 'qwen'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/pi-agent']), { PI_CODING_AGENT_DIR: '/work/pi-agent' }), ['pi'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.pi']), {}), [], 'a .pi folder alone is not Pi')
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.config/kilo']), {}), ['kilo'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.local/share/kilo']), {}), ['kilo'])
  assert.deepStrictEqual(installedAgents(home, has(['/xdg/kilo']), { XDG_CONFIG_HOME: '/xdg' }), ['kilo'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.kimi-code']), {}), ['kimi'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.kimi']), {}), ['kimi'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/kimi-code']), { KIMI_CODE_HOME: '/work/kimi-code' }), ['kimi'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/kimi-share']), { KIMI_SHARE_DIR: '/work/kimi-share' }), ['kimi'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.vibe']), {}), ['vibe'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/vibe-home']), { VIBE_HOME: '/work/vibe-home' }), ['vibe'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.continue']), {}), ['continue'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.rovo']), {}), ['rovo'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.rovodev']), {}), ['rovo'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.codebuddy']), {}), ['codebuddy'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/cb-home']), { CODEBUDDY_CONFIG_DIR: '/work/cb-home' }), ['codebuddy'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.omp']), {}), ['omp'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.omp-work']), { PI_CONFIG_DIR: '.omp-work' }), ['omp'])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.omp-work']), {}), [])
  assert.deepStrictEqual(installedAgents(home, has(['/home/dev/.kiro']), {}), ['kiro'])
  assert.deepStrictEqual(installedAgents(home, has(['/work/kiro-home']), { KIRO_HOME: '/work/kiro-home' }), ['kiro'])
})

test('kiro-cli and its kiro-cli-chat child count as one session', () => {
  const procs = [
    proc(20, 1, 'kiro-cli', '/home/dev/.local/bin/kiro-cli chat'),
    proc(21, 20, 'kiro-cli-chat', '/home/dev/.local/bin/kiro-cli-chat'),
  ]
  assert.deepStrictEqual(sessionRoots(procs).map(r => [r.proc.pid, r.agent]), [[20, 'kiro']])
})

test("Kiro's shell wrapper is not a session, and two chats under one wrapper stay two", () => {
  const procs = [
    proc(30, 1, 'kiro-cli-term', 'zsh (kiro-cli-term)'),
    proc(31, 30, 'zsh', '-zsh'),
    proc(32, 31, 'kiro-cli', '/home/dev/.local/bin/kiro-cli chat'),
    proc(33, 31, 'kiro-cli', '/home/dev/.local/bin/kiro-cli chat'),
    proc(40, 1, 'kiro-cli-term', 'zsh (kiro-cli-term)'),
    proc(41, 40, 'zsh', '-zsh'),
  ]
  assert.deepStrictEqual(sessionRoots(procs).map(r => r.proc.pid), [32, 33])
})

test('Rovo Dev and its ACLI launcher count as one session', () => {
  const procs = [
    proc(10, 1, 'acli', 'acli rovodev run'),
    proc(11, 10, 'atlassian_cli_r', 'atlassian_cli_rovodev run'),
  ]
  assert.deepStrictEqual(sessionRoots(procs).map(r => [r.proc.pid, r.agent]), [[10, 'rovo']])
})

test('a launcher and the program it starts are one session, at the outer process', () => {
  // npm codex: node wrapper -> native codex -> a shell -> a dev server
  const procs = [
    proc(10, 1, 'node', 'node /usr/lib/node_modules/@openai/codex/bin/codex.js', t0, 40 * MB),
    proc(11, 10, 'codex', '/usr/lib/node_modules/@openai/codex/vendor/x/codex/codex', t0 + 1e3, 90 * MB),
    proc(12, 11, 'bash', 'bash -c "npm run dev"', t0 + 60e3, 4 * MB),
    proc(13, 12, 'node', 'node vite', t0 + 61e3, 200 * MB),
    // gemini relaunches itself with more heap
    proc(20, 1, 'node', 'node /opt/homebrew/bin/gemini', t0, 60 * MB),
    proc(21, 20, 'node', 'node --max-old-space-size=8192 /opt/homebrew/bin/gemini', t0 + 1e3, 100 * MB),
  ]
  const roots = sessionRoots(procs).map(r => [r.proc.pid, r.agent])
  assert.deepStrictEqual(roots, [[10, 'codex'], [20, 'gemini']])
  const s = findSessions({ procs, ports: [{ port: 5173, pid: 13 }] }, new Map(), () => null)
  assert.deepStrictEqual(s.map(x => [x.pid, x.agent]), [[10, 'codex'], [20, 'gemini']])
  assert.deepStrictEqual(s[0].ports, [{ port: 5173, pid: 13, name: 'node' }])
  assert.strictEqual(s[0].rss, 334 * MB)
  assert.strictEqual(s[0].children, 3)
})

test('Claude sessions are found as before, and one running inside another agent stays its own', () => {
  const procs = [
    proc(10, 1, 'codex', '/usr/local/bin/codex', t0),
    proc(11, 10, 'claude', 'claude -p fix', t0 + 5e3),
    proc(12, 11, 'node', 'node next dev', t0 + 9e3),
  ]
  const s = findSessions({ procs, ports: [{ port: 3000, pid: 12 }] }, new Map(), () => null)
  assert.deepStrictEqual(s.map(x => [x.pid, x.agent, x.ports.length]), [[10, 'codex', 0], [11, 'claude', 1]])
})

test('cwd: the Claude session file wins, other agents are asked once', () => {
  const procs = [proc(10, 1, 'claude', 'claude', t0), proc(20, 1, 'codex', '/usr/local/bin/codex', t0 + 1e3), proc(30, 1, 'opencode', 'opencode', t0 + 2e3)]
  const calls = []
  const run = (cmd, args) => {
    calls.push([cmd, ...args])
    return 'p20\nfcwd\nn/Users/dev/api\np30\nfcwd\nn/Users/dev/web\n'
  }
  const s = findSessions({ procs, ports: [] }, new Map([[10, { cwd: '/Users/dev/app', startedAt: 0 }]]), null, 'darwin', run)
  assert.deepStrictEqual(s.map(x => x.cwd), ['/Users/dev/app', '/Users/dev/api', '/Users/dev/web'])
  assert.deepStrictEqual(calls, [['lsof', '-a', '-p', '20,30', '-d', 'cwd', '-Fn']])
  // nothing to ask when there is no other agent
  calls.length = 0
  findSessions({ procs: [procs[0]], ports: [] }, new Map(), null, 'darwin', run)
  assert.strictEqual(calls.length, 0)
})

test('readCwds: macOS parses lsof and tolerates its exit 1, Linux reads /proc, Windows has none', () => {
  const partial = () => { throw Object.assign(new Error('exit 1'), { stdout: 'p20\nfcwd\nn/work/api\n' }) }
  assert.deepStrictEqual([...readCwds([20, 99], 'darwin', partial)], [[20, '/work/api']])
  assert.deepStrictEqual([...readCwds([20], 'darwin', () => { throw new Error('no lsof') })], [])
  assert.deepStrictEqual([...readCwds([process.pid], 'linux')].length, 1)
  assert.deepStrictEqual([...readCwds([20, 30], 'win32', () => assert.fail('must not run'))], [])
  assert.deepStrictEqual([...readCwds([], 'darwin', () => assert.fail('must not run'))], [])
})

test('ownSession: the hook belongs to the agent that started it, at its outermost process', () => {
  const procs = [
    proc(10, 1, 'node', 'node /usr/lib/node_modules/@openai/codex/bin/codex.js', t0),
    proc(11, 10, 'codex', '/usr/lib/node_modules/@openai/codex/vendor/x/codex/codex', t0 + 1e3),
    proc(12, 11, 'node', 'node /opt/bulkhead/bin/bulkhead hook --agent codex', t0 + 9e3),
    proc(20, 1, 'claude', 'claude', t0),
    proc(21, 20, 'node', 'node /opt/bulkhead/src/port-guard.js', t0 + 9e3),
    proc(30, 20, 'codex', '/usr/local/bin/codex exec', t0 + 5e3),
    proc(31, 30, 'node', 'node /opt/bulkhead/bin/bulkhead hook --agent codex', t0 + 9e3),
  ]
  assert.strictEqual(ownSession(procs, 12, {}), 10)
  assert.strictEqual(ownSession(procs, 21, {}), 20)
  assert.strictEqual(ownSession(procs, 31, {}), 30)
  assert.strictEqual(ownSession([proc(5, 1, 'node', 'node x')], 5, { CLAUDE_PID: '77' }), 77)
})

test('port-guard blocks a server on a port another agent owns, and not one the agent owns itself', async () => {
  const procs = [
    proc(10, 1, 'codex', '/usr/local/bin/codex', t0),
    proc(11, 10, 'node', 'node next dev', t0 + 9e3),
    proc(20, 1, 'gemini', '/usr/local/bin/gemini', t0 + 30e3),
    proc(21, 20, 'node', 'node /opt/bulkhead/bin/bulkhead hook --agent gemini', t0 + 40e3),
  ]
  const snap = { procs, ports: [{ port: 3000, pid: 11 }] }
  const opts = { cwd: '/w', probe: async () => true, snapshot: () => snap, files: () => new Map() }
  const msg = await checkPort('npx next dev', { ...opts, self: () => ownSession(procs, 21, {}) })
  assert.match(msg, /port 3000 is already used by another Codex session \(session 10\): node pid 11/)
  assert.strictEqual(await checkPort('npx next dev', { ...opts, self: () => ownSession(procs, 11, {}) }), null)
})

test('checkout-guard sees another agent working in the same tree', () => {
  const repo = path.resolve('/work/shop')
  const files = new Map([[10, { cwd: repo, startedAt: t0, sessionId: null, agent: 'codex' }]])
  const run = args => {
    if (args[0] === 'rev-parse') return repo
    throw new Error('unexpected git ' + args.join(' '))
  }
  const hit = classify('git checkout main', { cwd: repo, sessionId: 'mine', files: () => files, isAlive: () => true, run })
  assert.ok(hit)
  // guards name the other session's folder with forward slashes on every platform
  const shown = repo.replace(/\\/g, '/')
  assert.ok(hit.why.includes(`another Codex session works in the same tree (session 10 in ${shown})`), hit.why)
  const rm = classify(`rm -rf ${repo}`, { cwd: '/tmp', sessionId: 'mine', files: () => files, isAlive: () => true, run, home: '/home/dev' })
  assert.ok(rm.why.includes(`another Codex session works in it (session 10 in ${shown})`), rm.why)
})

test('readLiveSessionFiles adds other agents with their folder, skips the caller, and stays cheap without them', () => {
  const procs = [
    proc(10, 1, 'codex', '/usr/local/bin/codex', t0),
    proc(11, 10, 'node', 'node /opt/bulkhead/bin/bulkhead hook --agent codex', t0 + 9e3),
    proc(20, 1, 'opencode', 'opencode', t0 + 1e3),
    proc(30, 1, 'claude', 'claude', t0),
  ]
  const claudeFiles = new Map([[30, { cwd: '/w/a', startedAt: t0, sessionId: 'c', status: null }]])
  const base = { files: claudeFiles, installed: () => ['codex'], read: () => ({ procs, ports: [] }), platform: 'darwin', run: () => 'p20\nfcwd\nn/w/b\n' }
  // called from codex's own hook: codex itself is not "another session"
  const mine = readLiveSessionFiles({ ...base, self: 11 })
  assert.deepStrictEqual([...mine.keys()].sort(), [20, 30])
  assert.strictEqual(mine.get(20).cwd, '/w/b')
  assert.strictEqual(mine.get(20).agent, 'opencode')
  assert.strictEqual(mine.get(20).sessionId, null)
  // called from a Claude hook: codex counts, with no folder where the OS cannot say (the run answers only pid 20)
  const fromClaude = readLiveSessionFiles({ ...base, self: 999 })
  assert.deepStrictEqual([...fromClaude.keys()].sort((a, b) => a - b), [10, 20, 30])
  assert.strictEqual(fromClaude.get(10).cwd, null)
  // no other agent installed: the process table is never read
  const none = readLiveSessionFiles({ ...base, installed: () => [], read: () => assert.fail('must not read') })
  assert.deepStrictEqual([...none.keys()], [30])
  // a failing reader leaves the Claude files alone
  const broken = readLiveSessionFiles({ ...base, read: () => { throw new Error('ps failed') } })
  assert.deepStrictEqual([...broken.keys()], [30])
  // Windows: sessions are found but have no folder
  const win = readLiveSessionFiles({ ...base, platform: 'win32', run: () => assert.fail('must not run'), self: 999 })
  assert.strictEqual(win.get(20).cwd, null)
})

test('status shows an AGENT column once a session is not Claude Code', () => {
  const procs = [proc(30, 1, 'claude', 'claude', Date.UTC(2026, 10, 11, 8)), proc(10, 1, 'codex', '/usr/local/bin/codex', Date.UTC(2026, 10, 11, 9), 80 * MB)]
  const mem = { freeGb: 9, totalGb: 32, commitPct: null }
  const st = collect({ snapshot: { procs, ports: [] }, files: new Map([[30, { cwd: '/w/a', startedAt: 0 }]]), slots: [], queue: [], mem, now: Date.UTC(2026, 10, 11, 10) })
  const lines = render(st, { home: '/w' }).split('\n')
  assert.match(lines[0], /^SESSION\s+AGENT\s+STATE\s+STARTED\s+RSS\s+BRANCH\s+PROJECT$/)
  assert.match(lines[1], /^30\s+claude\s/)
  assert.match(lines[2], /^10\s+codex\s/)
  const claudeOnly = collect({ snapshot: { procs: [procs[0]], ports: [] }, files: new Map(), slots: [], queue: [], mem, now: Date.UTC(2026, 10, 11, 10) })
  assert.match(render(claudeOnly).split('\n')[0], /^SESSION\s+STATE\s+STARTED\s+RSS\s+BRANCH\s+PROJECT$/)
})
