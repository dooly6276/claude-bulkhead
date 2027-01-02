'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')

// The coding agents other than Claude Code that bulkhead recognizes as live sessions. Each entry
// matches the agent's CLI process. The patterns come from the published `bin` entries of the
// packages and the agents' install scripts (see docs/other-agents.md); an entry is only used for
// matching, so a pattern that misses just leaves that agent out of the session list.
const RUNTIME = /^(?:node|bun)(?:\.exe)?$/i
const PYTHON = /^python(?:\d+(?:\.\d+)?)?(?:\.exe)?$/i
const AIDER = /^aider(?:\.exe)?$/i
const KIMI = /^kimi(?:-cli|-code)?(?:\.exe)?$/i
const OPENHANDS = /^openhands(?:\.exe)?$/i
const VIBE = /^vibe(?:\.exe)?$/i
// The COIN-OR solver is also called `cbc`; PuLP and Pyomo always hand it a model file.
const CBC_MODEL = /\.(?:mps|lp)(?:\.gz|\.bz2)?["']?(?:\s|$)/i
// Oh My Pi re-enters its CLI binary with __omp_worker_* for background workers and its per-user daemon.
const OMP_WORKER = /(?:^|\s)["']?__omp_worker_\w+["']?(?:\s|$)/
const COMMAND_WORD = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/
const nameIs = (p, re) => re.test(p.name || '') || re.test(basename(p.cmd))

function pythonScript(p, binRe, moduleName) {
  if (!PYTHON.test(p.name || '')) return false
  const args = (p.cmd || '').replace(COMMAND_WORD, '')
  // flag-only interpreter options may come first: python3 -u -m <mod>, python -X utf8 -m <mod>
  return binRe.test(basename(args)) || new RegExp(`^\\s*(?:(?:-[bBdEiIOqsSuv]+|-X\\s+\\S+|-W\\s+\\S+)\\s+)*-m\\s+(?:${moduleName}|"${moduleName}"|'${moduleName}')(?=\\s|$)`).test(args)
}

function basename(cmd) {
  const first = COMMAND_WORD.exec(cmd || '')
  const prog = first ? first[1] || first[2] || first[3] : ''
  return prog.split(/[\\/]/).pop()
}

// The launcher can change argv[0], and the bundled executable's process name can be truncated.
function isRovo({ cmd = '' }) {
  const bin = basename(cmd).toLowerCase().replace(/\.exe$/, '')
  if (bin === 'acli') return /^\s+(?:rovodev|"rovodev")\s+(?:run|"run")(?:\s|$)/.test(cmd.replace(COMMAND_WORD, ''))
  if (bin !== 'rovo' && bin !== 'rovodev' && bin !== 'atlassian_cli_rovodev') return false
  const args = cmd.replace(COMMAND_WORD, '').trimStart()
  // The Windows launcher wraps each argument in double quotes.
  return !args || /^(?:run|"run"|--restore|"--restore")(?:\s|$)/.test(args)
}

// `node .../bin/<name>` or `node .../<name>.js`: a script launched through its runtime.
const script = base => new RegExp(`[\\\\/]${base}(?:\\.[cm]?js)?(?=["']?(?:\\s|$))`, 'i')

const AGENTS = {
  codex: {
    label: 'Codex',
    // the npm package starts a native codex binary from node; the outer node process is the root
    match: p => nameIs(p, /^codex(?:\.exe)?$/i) || (RUNTIME.test(p.name) && /@openai[\\/]codex[\\/]bin[\\/]codex\.js/.test(p.cmd)),
    dirs: ['.codex'],
    homeEnv: 'CODEX_HOME',
  },
  gemini: {
    label: 'Gemini',
    // gemini relaunches itself as a child with more heap; the outer process is the root
    match: p => nameIs(p, /^gemini(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@google[\\/]gemini-cli[\\/]/.test(p.cmd) || script('gemini').test(p.cmd))),
    dirs: ['.gemini'],
  },
  copilot: {
    label: 'Copilot',
    match: p => nameIs(p, /^copilot(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@github[\\/]copilot[\\/]/.test(p.cmd) || script('copilot').test(p.cmd))),
    dirs: ['.copilot'],
    homeEnv: 'COPILOT_HOME',
  },
  cursor: {
    label: 'Cursor',
    // the cursor-agent CLI (also installed as `agent`); the Cursor editor itself is not matched
    match: p => nameIs(p, /^cursor-agent(?:\.exe)?$/i) || /[\\/]cursor-agent[\\/]versions[\\/]/.test(p.cmd),
    dirs: ['.cursor'],
  },
  opencode: {
    label: 'opencode',
    match: p => nameIs(p, /^opencode(?:\.exe)?$/i) || (RUNTIME.test(p.name) && script('opencode').test(p.cmd)),
    dirs: ['.config/opencode', '.local/share/opencode'],
  },
  amp: {
    label: 'Amp',
    match: p => nameIs(p, /^amp(?:\.exe)?$/i) || /@ampcode[\\/]cli[\\/]/.test(p.cmd),
    dirs: ['.config/amp'],
  },
  cline: {
    label: 'Cline',
    match: p => nameIs(p, /^cline(?:\.exe)?$/i) || (RUNTIME.test(p.name) && script('cline').test(p.cmd)),
    dirs: ['.cline'],
  },
  droid: {
    label: 'Droid',
    match: p => nameIs(p, /^droid(?:\.exe)?$/i) || (RUNTIME.test(p.name) && script('droid').test(p.cmd)),
    dirs: ['.factory'],
  },
  pi: {
    label: 'Pi',
    // Pi sets process.title to "pi" ("pi-rpc" in RPC mode), which is what ps shows as its command
    // line; before that it is node running dist/bundle/cli.js, or the npm bin link. "pi" is a
    // short word, so a script is only taken for Pi from a bin folder.
    match: p => nameIs(p, /^pi(?:-rpc)?(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@(?:earendil-works|mariozechner)[\\/]pi-coding-agent[\\/]/.test(p.cmd) || /[\\/]bin[\\/]pi(?=["']?(?:\s|$))/.test(p.cmd))),
    dirs: ['.pi/agent'],
    homeEnv: 'PI_CODING_AGENT_DIR',
  },
  qwen: {
    label: 'Qwen Code',
    match: p => nameIs(p, /^qwen(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@qwen-code[\\/]qwen-code[\\/]/.test(p.cmd) || script('qwen').test(p.cmd))),
    dirs: ['.qwen'],
    homeEnv: 'QWEN_HOME',
  },
  goose: {
    label: 'Goose',
    // block/goose is a native binary (`goose`, `goose.exe`); it needs no runtime in front of it
    match: p => nameIs(p, /^goose(?:\.exe)?$/i),
    dirs: ['.config/goose', '.local/share/goose'],
    homeEnv: 'GOOSE_PATH_ROOT',
  },
  kilo: {
    label: 'Kilo Code',
    // a native binary; the npm package (@kilocode/cli, bins `kilo` and `kilocode`) starts it from node bin/kilo, and that
    // outer node process is the root. postinstall caches the binary next to the launcher as bin/.kilo
    match: p => nameIs(p, /^\.?kilo(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@kilocode[\\/]cli[\\/]/.test(p.cmd) || script('kilo(?:code)?').test(p.cmd))),
    dirs: ['.config/kilo', '.local/share/kilo'],
  },
  crush: {
    label: 'Crush',
    // a native binary; the npm package (@charmland/crush) starts it from node run-crush.js, and that outer node process is the root
    match: p => nameIs(p, /^crush(?:\.exe)?$/i) || (RUNTIME.test(p.name) && /@charmland[\\/]crush[\\/]/.test(p.cmd)),
    dirs: ['.config/crush', '.local/share/crush'],
    homeEnv: 'CRUSH_GLOBAL_CONFIG',
  },
  aider: {
    label: 'Aider',
    // Python console scripts show the interpreter first on some platforms.
    match: p => nameIs(p, AIDER) || pythonScript(p, AIDER, 'aider'),
    dirs: ['.aider', '.aider.conf.yml', '.local/bin/aider', '.local/bin/aider.exe'],
  },
  kimi: {
    label: 'Kimi Code',
    // modern @moonshot-ai/kimi-code runs via Node/SEA (`kimi`) and sets its process title to `kimi-code`; legacy kimi-cli is a Python console script (`kimi` / `kimi-cli`) or `python -m kimi_cli`
    match: p => nameIs(p, KIMI) || (RUNTIME.test(p.name) && (/@moonshot-ai[\\/]kimi-code[\\/]/.test(p.cmd) || script('kimi').test(p.cmd))) || pythonScript(p, KIMI, 'kimi_cli'),
    dirs: ['.kimi-code', '.kimi'],
    homeEnv: ['KIMI_CODE_HOME', 'KIMI_SHARE_DIR'],
  },
  openhands: {
    label: 'OpenHands',
    // OpenHands CLI (`openhands`) is a Python/uv console script; the package has no __main__, the -m form is kept for a future one
    match: p => nameIs(p, OPENHANDS) || pythonScript(p, OPENHANDS, 'openhands_cli'),
    dirs: ['.openhands'],
  },
  vibe: {
    label: 'Mistral Vibe',
    // Python console script (`vibe`, `vibe.exe`); the package has no __main__, the -m form is kept for a future one
    match: p => nameIs(p, VIBE) || pythonScript(p, VIBE, 'vibe'),
    dirs: ['.vibe'],
    homeEnv: 'VIBE_HOME',
  },
  continue: {
    label: 'Continue',
    // @continuedev/cli publishes bin `cn` -> dist/cn.js
    match: p => nameIs(p, /^cn(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@continuedev[\\/]cli[\\/]/.test(p.cmd) || script('cn').test(p.cmd))),
    dirs: ['.continue'],
  },
  rovo: {
    label: 'Rovo',
    match: isRovo,
    dirs: ['.rovo', '.rovodev'],
  },
  codebuddy: {
    label: 'CodeBuddy Code',
    // @tencent-ai/codebuddy-code publishes codebuddy, codebuddy-code, and cbc (all bin/codebuddy).
    // Helper bins (cbc-prewarm, codebuddy-lowmem, codebuddy-acp-server) are excluded.
    // Case matters: `CodeBuddy` is Tencent's desktop editor.
    match: p => nameIs(p, /^codebuddy(?:-code)?(?:\.exe)?$/) || (nameIs(p, /^cbc(?:\.exe)?$/) && !CBC_MODEL.test(p.cmd)) || (RUNTIME.test(p.name) && (/@tencent-ai[\\/]codebuddy-code[\\/]bin[\\/]codebuddy(?:\.[cm]?js)?(?=["']?(?:\s|$))/.test(p.cmd) || script('(?:codebuddy(?:-code)?|cbc)').test(p.cmd))),
    dirs: ['.codebuddy'],
    homeEnv: 'CODEBUDDY_CONFIG_DIR',
  },
  qoder: {
    label: 'Qoder CLI',
    // @qoder-ai/qodercli publishes `qoder` (bundle/qoder-npm-dispatcher.cjs) and `qodercli` (bundle/qodercli.js).
    // Do not match the bare `Qoder` process name so the Qoder desktop editor is left alone. Through npm's bin link the
    // dispatcher shows as `node .../bin/qoder`; it stays alive as the parent of qodercli.js.
    match: p => nameIs(p, /^qodercli(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@qoder-ai[\\/]qodercli[\\/]bundle[\\/](?:qoder-npm-dispatcher\.cjs|qodercli\.js)(?=["']?(?:\s|$))/.test(p.cmd) || /[\\/]bin[\\/]qoder(?=["']?(?:\s|$))/.test(p.cmd) || script('qodercli').test(p.cmd))),
    dirs: ['.qoder'],
    homeEnv: 'QODER_CONFIG_DIR',
  },
  auggie: {
    label: 'Auggie CLI',
    // @augmentcode/auggie publishes `auggie` -> `auggie-v2.mjs` (runs under Node); config lives in ~/.augment.
    match: p => nameIs(p, /^auggie(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@augmentcode[\\/]auggie[\\/]/.test(p.cmd) || script('auggie(?:-v2)?').test(p.cmd))),
    dirs: ['.augment'],
  },
  omp: {
    label: 'Oh My Pi',
    // @oh-my-pi/pi-coding-agent publishes bin `omp` -> dist/cli.js and sets process.title (and
    // Linux comm) to `omp`. Exclude its `__omp_worker_*` subprocesses/daemon and leave the
    // unrelated `oh-my-pi` npm package alone. PI_CONFIG_DIR names the config folder inside home.
    match: p => !OMP_WORKER.test(p.cmd || '') && (nameIs(p, /^omp(?:\.exe)?$/) || (RUNTIME.test(p.name) && (/@oh-my-pi[\\/]pi-coding-agent[\\/]/.test(p.cmd) || /[\\/]bin[\\/]omp(?=["']?(?:\s|$))/.test(p.cmd)))),
    dirs: ['.omp'],
    homeDirEnv: 'PI_CONFIG_DIR',
  },
  junie: {
    label: 'Junie CLI',
    // @jetbrains/junie publishes bin `junie` (bin/index.js); the JetBrains IDE and its
    // Junie plugin run inside the IDE process, so they are not matched here.
    match: p => nameIs(p, /^junie(?:\.exe)?$/i) || (RUNTIME.test(p.name) && (/@jetbrains[\\/]junie[\\/]bin[\\/]index\.js/.test(p.cmd) || /[\\/]bin[\\/]junie(?=["']?(?:\s|$))/.test(p.cmd))),
    dirs: ['.junie'],
    homeEnv: 'JUNIE_HOME',
  },
  codebuff: {
    label: 'Codebuff',
    // codebuff@1.0.689 publishes bins `codebuff` and `cb` (index.js), which spawn ~/.config/manicode/codebuff(.exe).
    // `cb` is short, so only match it from a bin folder. A project folder called codebuff is not the agent.
    match: p => nameIs(p, /^codebuff(?:\.exe)?$/) || (RUNTIME.test(p.name) && (/[\\/]node_modules[\\/]codebuff[\\/]/.test(p.cmd) || /[\\/]bin[\\/](?:cb|codebuff)(?=["']?(?:\s|$))/.test(p.cmd))),
    dirs: ['.config/manicode'],
    homeEnv: 'FREEBUFF_CONFIG_DIR',
  },
  commandcode: {
    label: 'Command Code',
    // command-code@1.100.4 publishes bins `command-code`, `commandcode`, `cmdc`, and `cmd` (dist/index.mjs).
    // Bare `cmd` / `cmd.exe` is the Windows shell and is never matched. The CLI sets its process title to `command-code`,
    // so on macOS and Linux it is found under that name whichever bin started it.
    match: p => nameIs(p, /^(?:command-?code|cmdc)(?:\.exe)?$/) || (RUNTIME.test(p.name) && (/[\\/]node_modules[\\/]command-code[\\/]/.test(p.cmd) || script('(?:command-?code|cmdc)').test(p.cmd))),
    dirs: ['.commandcode'],
  },
  nanocoder: {
    label: 'Nanocoder',
    // @nanocollective/nanocoder@1.33.0 publishes bin `nanocoder` -> dist/cli.js. `nanocoder daemon start` leaves
    // dist/daemon/entry.js running in the background for each project; that is not a session.
    match: p => nameIs(p, /^nanocoder(?:\.exe)?$/) || (RUNTIME.test(p.name) && (/@nanocollective[\\/]nanocoder[\\/](?!dist[\\/]daemon[\\/])/.test(p.cmd) || script('nanocoder').test(p.cmd))),
    dirs: ['.config/nanocoder', '.local/share/nanocoder', 'Library/Preferences/nanocoder', 'Library/Application Support/nanocoder'],
    homeEnv: ['NANOCODER_CONFIG_DIR', 'NANOCODER_DATA_DIR'],
  },
  kiro: {
    label: 'Kiro CLI',
    // kiro-cli launches kiro-cli-chat. kiro-cli-term is not a session: Kiro's shell integration
    // wraps every interactive shell in one, chat or no chat (kirodotdev/Kiro#5711, #12166).
    match: p => nameIs(p, /^kiro-cli(?:-chat)?(?:\.exe)?$/i),
    dirs: ['.kiro'],
    homeEnv: 'KIRO_HOME',
  },
  letta: {
    label: 'Letta Code',
    // @letta-ai/letta-code publishes bin `letta` -> dist/letta.js. Case matters: a desktop app would be `Letta`.
    match: p => nameIs(p, /^letta(?:\.exe)?$/) || (RUNTIME.test(p.name) && (/@letta-ai[\\/]letta-code[\\/]/.test(p.cmd) || script('letta').test(p.cmd))),
    dirs: ['.letta'],
    homeEnv: ['LETTA_CONFIG_DIR', 'LETTA_HOME'],
  },
}

// Names of the agents other than Claude Code (and of the ones that only have a hook, no CLI).
const NAMES = Object.keys(AGENTS)

// The agent a process is the CLI of, or null. Claude Code is decided by sessions.isClaudeCli.
function agentOf(p) {
  if (!p) return null
  for (const name of NAMES) if (AGENTS[name].match(p)) return name
  return null
}

function agentLabel(agent) {
  return !agent || agent === 'claude' ? 'Claude' : (AGENTS[agent] && AGENTS[agent].label) || agent
}

// Installation markers let the guard skip the process scan when no other agents are installed.
function installedAgents(home = os.homedir(), exists = fs.existsSync, env = process.env) {
  const xdg = env.XDG_CONFIG_HOME
  return NAMES.filter(name => {
    const a = AGENTS[name]
    // CODEX_HOME, COPILOT_HOME, KIMI_CODE_HOME etc. move the whole config folder somewhere else
    const envs = Array.isArray(a.homeEnv) ? a.homeEnv : a.homeEnv ? [a.homeEnv] : []
    if (envs.some(k => env[k] && exists(env[k]))) return true
    // PI_CONFIG_DIR is a folder name under home, not a path of its own
    if (a.homeDirEnv && env[a.homeDirEnv] && exists(path.join(home, env[a.homeDirEnv]))) return true
    return a.dirs.some(d => exists(path.join(home, d)) || (xdg && d.startsWith('.config/') && exists(path.join(xdg, d.slice(8)))))
  })
}

module.exports = { AGENTS, NAMES, agentOf, agentLabel, installedAgents }
