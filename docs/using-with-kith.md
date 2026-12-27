# Using bulkhead and Kith together

[Back to README](../README.md)

[claude-bulkhead](https://github.com/dooly6276/claude-bulkhead) and [Kith](https://github.com/connorhriley/kith) (npm `kith-coord`) cover different parts of the same problem: several coding agents working on one machine.

- **bulkhead** guards the machine. Its hooks stop one session from killing another session's processes, taking or killing a dev server port another session is using, sweeping up another session's edits with `git add -A`, or overloading shared RAM and disk.
- **Kith** coordinates cooperating agents that opt in. It records exclusive file claims, gives each agent a scoped `kith commit`, leases local ports among Kith clients, and checks merges before they land.

Neither replaces the other, and both can be enabled at the same time. This page covers how their hooks combine, how edit-guard relates to Kith's file claims, how port-guard and `kith_resource` fit together (including a port that Kith has leased but nothing is listening on yet), and how checkout-guard and `kith commit` coexist.

It describes bulkhead on `main` and Kith 0.5.1 (the single-binary Go daemon rewrite).

## Hook order

There is no hook order to configure. Claude Code runs every hook that matches a tool call in parallel, and when several `PreToolUse` hooks return a permission decision for the same call, the most restrictive one applies, in the order `deny`, `defer`, `ask`, `allow` ([Claude Code hooks guide](https://code.claude.com/docs/en/hooks-guide#combine-results-from-multiple-hooks)). A command is therefore stopped if either tool blocks it, whichever hook happens to finish first.

What each side registers in Claude Code for `PreToolUse`:

| | Matcher | Hook | Blocks by |
| --- | --- | --- | --- |
| bulkhead | `Bash\|PowerShell` | `src/bash-guards.js`, which runs its guards in one process in a fixed order and stops at the first block | exit code 2, message on stderr |
| bulkhead | `Edit\|Write\|MultiEdit\|NotebookEdit` | `src/edit-guard.js` | nothing by default, it only adds a note for the agent; exit code 2 when `editGuard.mode` is `block` |
| Kith (`kith install`) | `Edit\|Write\|MultiEdit\|NotebookEdit\|Bash` | `kith hook pre --client claude` | exit code 2, message on stderr |
| Kith (Claude Code plugin) | `Edit\|Write\|MultiEdit\|Bash` | `node "${CLAUDE_PLUGIN_ROOT}/hooks/run.mjs" pre` (defers if `kith install` already registered the hook) | exit code 2, message on stderr |

bulkhead also has hooks on `Read|Grep` (secrets-guard) and `Agent|Task` (memory-guard's check before a new subagent starts). Kith's matcher covers neither.

Inside bulkhead's single Bash hook the order is secrets-guard, wait-guard, disk-guard, kill-guard, basics, checkout-guard, memory-guard, port-guard. That order only decides which bulkhead message the agent sees when more than one bulkhead guard would block. It does not affect Kith, which runs as a separate hook.

Points to know:

- **Rewrites.** bulkhead's memory-guard can rewrite a command when `memoryGuard.autoQueue` is on. Kith's hook does not rewrite commands. If you add another hook that rewrites Bash input, note that when two `PreToolUse` hooks both rewrite the same call, Claude Code does not merge the rewrites and does not guarantee which one the tool runs with.
- **Failures.** Both tools fail open in some cases and closed in others. bulkhead skips a guard that throws and lets the command through on anything unexpected. Kith's plugin hook is registered with `"onFailure": "block"`, while `kith hook pre` itself fails open with a notice when the local daemon `kithd` is unreachable. A failure in one tool does not change the other's decision.
- **PowerShell.** bulkhead also matches `PowerShell`. Kith's Claude Code matcher does not include it.

## Edits: edit-guard and Kith's file claims

Both look at file edits, and both can stay enabled.

- **Kith** claims a file for the agent on its first edit and refuses an edit to a file another agent has claimed (its enforcement mode can be switched between `Block`, `Warn`, and `Paused`).
- **[edit-guard](guards/edit-guard.md)** claims nothing. When another live session edited the same file in the last 30 minutes, it tells the agent and lets the edit go ahead. It sees Claude Code sessions whether or not they use Kith.

With Kith active in every session, Kith's refusal comes first and edit-guard's note adds little. The note matters when one of the sessions does not use Kith, because Kith has no claim to check there.

## Ports: port-guard and `kith_resource`

The two tools decide differently, from different information.

**port-guard** looks at the machine. When a command starts a dev server, or kills a process by port, it works out the port and tries a TCP connection to `127.0.0.1` and `::1`. If nothing answers, it allows the command. If something answers, it reads the process list, finds which live session owns the listener, and blocks the command when that is another session. It also suggests a free port.

**`kith_resource`** (MCP tool with `action: "acquire_port"`, `"release_port"`, or `"list"`) looks at Kith's local daemon `kithd`, which replaced the 0.3.x `kith port`, `kith dev`, `kith_acquire_port`, and `kith_run_dev_server` commands in the 0.5.0 Go rewrite. `acquire_port` picks a port from `basePort` (3100 by default; values `<= 1024` fall back to 3100) upwards across 200 ports, skipping any port held by an unexpired `kithd` port lease (across all repositories tracked by `kithd`) and any port whose bind probe fails. The probe checks all four addresses (`127.0.0.1`, `0.0.0.0`, `::1`, and `::`), skipping IPv6 only when the address family is unavailable on the host, and treats a port as free only if every available bind succeeds. `kithd` records the lease in memory, closes its probe sockets, and returns the port number. Nothing listens on the port until the agent starts its server.

How long a `kith_resource` port lease lasts:

- The default expiry is five minutes (configurable via `ttlSeconds` up to 3600 seconds).
- Calling `acquire_port` again for the same repository, service, and session returns the same port and resets the expiry.
- Expired leases are pruned by `kithd`'s 15-second background reaper, and a session's port leases are deleted when the session ends or is reaped.

So a reservation is a short in-memory lease, not a permanent record, and it only binds agents that use Kith. Kith's own documentation notes that an unrelated process can still bind the port before the server starts.

### A port reserved by `kith_resource` that nothing is listening on yet

**port-guard cannot see this reservation today.** Between `kith_resource` (`acquire_port`) returning a number and the agent starting its server, nothing listens on the port, so port-guard's TCP check finds nothing and allows the command. The lease exists only in `kithd`'s memory (served over `~/.local/share/kith/kithd.sock`), and bulkhead does not query `kithd`. The same applies to `bulkhead port --near` and `bulkhead port --stable`: both choose ports by whether something can bind or is listening, so either can hand out a port that Kith has leased but that is still free at the OS level.

In the other direction Kith now notices. From Kith v0.5.0 (carrying the fix from Kith #91, current release v0.5.1), Kith's TCP probe checks `127.0.0.1`, `0.0.0.0`, `::1`, and `::`, the same four addresses as `bulkhead port`. On macOS, a server listening on `::` (including a Node server bound without an explicit host), `::1`, or `0.0.0.0` is now detected and skipped rather than handed out as free.

What can happen in the start-up window:

1. Agent A, a Kith client, calls `kith_resource` (`action: "acquire_port"`, `name: "web"`) and gets 3100. Nothing is listening on 3100 yet.
2. Agent B, in another session, starts a server on 3100, for example `next dev -p 3100`, or `npm run dev` in a project whose dev script or config uses 3100. port-guard sees nothing on 3100 and allows it. B's server binds 3100.
3. A starts its server on 3100. It fails to bind, or the framework moves it to the next port, and A may go on testing `localhost:3100` against B's server.

If step 2 comes after A has started listening, port-guard blocks B as usual, provided B's server belongs to a different live session that bulkhead can attribute.

#### Practical workaround today

Keep the window between reserving a port and binding it as short as possible:

- **Start the server straight away after `acquire_port`** and pass the port explicitly (`--port`, or `PORT=`). Use a framework flag that refuses to fall back to another port, such as Vite's `--strictPort`, so a lost race fails loudly instead of moving.
- **Avoid overlapping port ranges between tools.** `bulkhead port --stable` picks from 3000-3999, which overlaps Kith's default 3100-3299 range; if mixed sessions use both tools, pass a non-overlapping `basePort` to `kith_resource` or keep MCP sessions on `kith_resource`.
- **Re-call `acquire_port` before starting** if a reservation has sat idle near its TTL (default five minutes), since session heartbeats do not extend port leases.

This reduces the gap. It does not close it, because nothing stops an unrelated agent from starting a server on a default or hand-picked port.

#### Possible integration (proposal, not current behaviour)

In 0.5.x, Kith moved its durable SQLite database out of repositories to `~/.local/share/kith/state.db` and keeps active port leases in memory inside `kithd` (there is no repo-local `.coord/state.db` `resources` table to read). port-guard could still learn about Kith leases by querying `kithd`:

- When port-guard has worked out the port a dev server command would use, and nothing is listening on it, it could query `~/.local/share/kith/kithd.sock` (newline-delimited JSON-RPC) or a future read-only CLI subcommand for active port leases across repositories.
- If an unexpired lease belongs to a different session from the calling one, port-guard could block and name the reserving session and service.
- If `kithd.sock` is absent, busy, or returns an unexpected format, it allows the command, failing open as port-guard does today when it cannot pin something down.

Open questions for such a design:

- **Which session is calling.** Kith identifies Claude Code sessions by its own session key, so bulkhead would need a reliable way to match the calling session against the lease's `ownerSessionId` to avoid blocking a session from starting its own server.
- **A stable interface.** A documented read-only CLI command or stable JSON-RPC response from Kith would be safer for bulkhead to depend on than internal socket methods.
- **Cost.** The extra check would only happen for commands that start a dev server on a port where nothing is listening.

`bulkhead port` could use the same source to skip leased ports, so that its suggestions do not collide with Kith either.

## Git: checkout-guard and `kith commit`

Both can stay enabled.

**checkout-guard** blocks git commands that move or sweep up a working tree while another live session works in the same tree: `git checkout` and `git switch` to another branch, `git stash`, `git reset --hard`, `git clean -f`, `git merge`, `git rebase`, and `git add -A`, `git add .`, `git commit -a` and similar. It also blocks deleting a folder another live session works in. It decides from Claude Code's session files, from the process list for the other agents bulkhead knows, and, for some rules, from `git status`.

**Kith's Bash hook** refuses destructive git commands in a shared checkout while sibling Kith sessions are active (it allows them in isolated linked worktrees or when no sibling session is active). In 0.5.1 it blocks `git reset --hard`, `git clean -f`, destructive `git checkout`/`git restore` (`--` or `.`), `git rebase`, `git branch -D`, `git stash drop`/`clear`, `git add -A`/`--all`/`.`, and direct `git commit` (unless `GIT_INDEX_FILE=` is set). On `git add -A`/`.` and `git commit`, its message suggests `kith commit --session <id> -m "<message>"`.

**`kith commit`** commits only the calling session's files. It builds the commit in a temporary Git index (`git read-tree`, `git add -- <existing>` and `git update-index --force-remove -- <deleted>`, `git write-tree`, `git commit-tree`), moves the branch with a compare-and-swap `git update-ref`, and resyncs only the committed paths in the shared `.git/index`. It refuses any file that another live session has claimed. Concurrent `kith commit` calls in the same repository are serialized by a per-repository mutex inside `kithd` (replacing `.coord/commit.lock`).

Why they fit together:

- The agent runs `kith commit ...`, not a git command. Neither checkout-guard nor Kith's Bash hook treats it as `git add -A` or `git commit`, and the git commands `kith commit` runs itself are child processes, which hooks do not see.
- `kith commit` never runs `git add -A` against the real index. It stages only the named files into a temporary `GIT_INDEX_FILE`.
- Where the two overlap, both block, which is safe. For example, `git reset --hard`, `git clean -f`, `git rebase`, and `git add -A`/`.` in a shared checkout with sibling sessions are refused by checkout-guard, by Kith, or by both.
- Where they differ, each covers something the other does not. checkout-guard blocks plain `git stash`, `git checkout`/`git switch` to another branch, `git merge`, and deleting another session's folder, and it sees live sessions whether or not they use Kith. Kith tracks exclusive per-file claims and provides scoped `kith commit` so agents can commit cleanly without touching the shared index.

One rough edge: the two tools can suggest different fixes. checkout-guard's `git add -A` message suggests committing named files with `git commit -m "..." -- <files>`. In a checkout that Kith treats as shared with another active agent, Kith refuses `git commit`, including with named files, and suggests `kith commit`. An agent that follows checkout-guard's suggestion may be blocked once more and then follow Kith's. `kith commit` satisfies both.
