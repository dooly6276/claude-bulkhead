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
    return a.dirs.some(d => exists(path.join(home, d)) || (xdg && d.startsWith('.config/') && exists(path.join(xdg, d.slice(8)))))
  })
}

module.exports = { AGENTS, NAMES, agentOf, agentLabel, installedAgents }
