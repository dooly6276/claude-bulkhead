# Using bulkhead and Kith together

[Back to README](../README.md)

[claude-bulkhead](https://github.com/dooly6276/claude-bulkhead) and [Kith](https://github.com/connorhriley/kith) (npm `kith-coord`) cover different parts of the same problem: several coding agents working on one machine.

- **bulkhead** guards the machine. Its hooks stop one session from killing another session's processes, taking or killing a dev server port another session is using, sweeping up another session's edits with `git add -A`, or overloading shared RAM and disk.
- **Kith** coordinates cooperating agents that opt in. It records exclusive file claims, gives each agent a scoped `kith commit`, reserves local ports among Kith clients, and checks merges before they land.

Neither replaces the other, and both can be enabled at the same time. This page covers how their hooks combine, how edit-guard relates to Kith's file claims, how port-guard and `kith port` fit together (including a port that Kith has reserved but nothing is listening on yet), and how checkout-guard and `kith commit` coexist.

It describes bulkhead and Kith as they are on each project's `main` branch.

## Hook order

There is no hook order to configure. Claude Code runs every hook that matches a tool call in parallel, and when several `PreToolUse` hooks return a permission decision for the same call, the most restrictive one applies, in the order `deny`, `defer`, `ask`, `allow` ([Claude Code hooks guide](https://code.claude.com/docs/en/hooks-guide#combine-results-from-multiple-hooks)). A command is therefore stopped if either tool blocks it, whichever hook happens to finish first.

What each side registers in Claude Code for `PreToolUse`:

| | Matcher | Hook | Blocks by |
| --- | --- | --- | --- |
| bulkhead | `Bash\|PowerShell` | `src/bash-guards.js`, which runs its guards in one process in a fixed order and stops at the first block | exit code 2, message on stderr |
| bulkhead | `Edit\|Write\|MultiEdit\|NotebookEdit` | `src/edit-guard.js` | nothing by default, it only adds a note for the agent; exit code 2 when `editGuard.mode` is `block` |
| Kith (plugin or `kith install`) | `Edit\|Write\|MultiEdit\|Bash` | `kith hook pre --client claude --auto` | exit code 2, message on stderr |

bulkhead also has hooks on `Read|Grep` (secrets-guard) and `Agent|Task` (memory-guard's check before a new subagent starts). Kith's matcher covers neither.

Inside bulkhead's single Bash hook the order is secrets-guard, wait-guard, disk-guard, kill-guard, basics, checkout-guard, memory-guard, port-guard. That order only decides which bulkhead message the agent sees when more than one bulkhead guard would block. It does not affect Kith, which runs as a separate hook.

Points to know:

- **Rewrites.** bulkhead's memory-guard can rewrite a command when `memoryGuard.autoQueue` is on. Kith's hook does not rewrite commands. If you add another hook that rewrites Bash input, note that when two `PreToolUse` hooks both rewrite the same call, Claude Code does not merge the rewrites and does not guarantee which one the tool runs with.
- **Failures.** Both tools fail open in some cases and closed in others. bulkhead skips a guard that throws and lets the command through on anything unexpected. Kith's plugin hook is registered with `"onFailure": "block"`, and Kith allows the call with a notice when it cannot read its coordination state. A failure in one tool does not change the other's decision.
- **PowerShell.** bulkhead also matches `PowerShell`. Kith's Claude Code matcher does not include it.

## Edits: edit-guard and Kith's file claims

Both look at file edits, and both can stay enabled.

- **Kith** claims a file for the agent on its first edit and refuses an edit to a file another agent has claimed (in its `warn` mode it only warns).
- **[edit-guard](guards/edit-guard.md)** claims nothing. When another live session edited the same file in the last 30 minutes, it tells the agent and lets the edit go ahead. It sees Claude Code sessions whether or not they use Kith.

With Kith active in every session, Kith's refusal comes first and edit-guard's note adds little. The note matters when one of the sessions does not use Kith, because Kith has no claim to check there.

## Ports: port-guard and `kith port`

The two tools decide differently, from different information.

**port-guard** looks at the machine. When a command starts a dev server, or kills a process by port, it works out the port and tries a TCP connection to `127.0.0.1` and `::1`. If nothing answers, it allows the command. If something answers, it reads the process list, finds which live session owns the listener, and blocks the command when that is another session. It also suggests a free port.

**`kith port`** (and the MCP tool `kith_acquire_port`) looks at Kith's own records. It picks a port from `--base` (3100 by default) upwards, up to 500 ports, skipping ports it cannot bind on `127.0.0.1` and ports another unexpired Kith reservation holds. It writes a row to the `resources` table of the repository's coordination database, `.coord/state.db` (or `<common-git-dir>/kith/state.db` for repositories with a separate Git directory), keyed by agent and service name. It then closes its probe socket and returns the number. Nothing listens on the port until the agent starts its server. `kith dev` and `kith_run_dev_server` use the same allocation (from 3000 by default) and then launch the server themselves, renewing the reservation while it runs and deleting it when the command ends.

How long a `kith port` reservation lasts:

- It is written with a five-minute expiry.
- Running `kith port` again for the same agent and service returns the same port and resets the expiry to five minutes.
- A heartbeat from the owning session extends a reservation that has not yet expired. A reservation that expired while the session was still valid stays expired.
- It is deleted when the owning session ends or is reaped.

So a reservation is a lease, not a permanent record, and it only binds agents that use Kith in the same repository. Kith's own documentation says the reservation coordinates Kith clients and that an unrelated process can still bind the port.

### A port reserved by `kith port` that nothing is listening on yet

**port-guard cannot see this reservation today.** Between `kith port` returning a number and the agent starting its server, nothing listens on the port, so port-guard's TCP check finds nothing and allows the command. The reservation exists only as a row in Kith's SQLite database, and bulkhead does not read that database or any other Kith state. The same applies to `bulkhead port --near` and `bulkhead port --stable`: both choose ports by whether something can bind or is listening, so either can hand out a port that Kith has reserved but that is still free at the OS level.

In the other direction Kith usually notices. A Kith client asking for a port skips ports reserved by other Kith clients and ports it cannot bind on `127.0.0.1`. That probe covers one address. On macOS a bind to `127.0.0.1` succeeds next to a server that listens on `::`, `0.0.0.0` or `::1`, so there Kith can return a port that another session's server already uses. `::` is what a Node server listens on when no host is given, so this is an ordinary case (checked on macOS with Node 24).

bulkhead covers part of that case. `bulkhead port` tries all four addresses and skips the port. port-guard connects to `127.0.0.1` and `::1`, sees the server, and blocks a start command that names the port when another session owns it. It does not read the command behind `kith dev --`, so a server started that way is not checked.

What can happen in the window:

1. Agent A, a Kith client, runs `kith port --agent a --service web` and gets 3100. Nothing is listening on 3100 yet.
2. Agent B, in another session, starts a server on 3100, for example `next dev -p 3100`, or `npm run dev` in a project whose dev script or config uses 3100. port-guard sees nothing on 3100 and allows it. B's server binds 3100.
3. A starts its server on 3100. It fails to bind, or the framework moves it to the next port, and A may go on testing `localhost:3100` against B's server.

If step 2 comes after A has started listening, port-guard blocks B as usual, provided B's server belongs to a different live session that bulkhead can attribute.

#### Practical workaround today

Keep every agent, including the ones that do not use Kith's other features, on Kith's port allocation, and make the gap as short as possible:

- **Prefer `kith dev`** (or `kith_run_dev_server`) over `kith port` followed by a separate start. It needs macOS or Linux. Kith allocates the port and launches the server in one step, for example `kith dev --agent web-b --service web -- npm run dev -- --port '{port}'`. The window in which the port is reserved but not listening is then only the server's start-up time.
- **When using `kith port`, start the server straight away**, as Kith's usage notes advise, and pass the port explicitly (`--port`, or `PORT=`). Use a framework flag that refuses to fall back to another port, such as Vite's `--strictPort`, so a lost race fails loudly instead of moving.
- **Have sessions that do not otherwise use Kith get their port from `kith port` too**, rather than from `bulkhead port --near` or a framework default. `kith port` skips unexpired Kith reservations even when nothing is listening on them. It needs a Kith agent id (`--agent`, or `KITH_AGENT_ID`), and an agent id that already has an active session needs that session's token. `bulkhead port --stable` picks from 3000-3999, which overlaps both Kith ranges.
- **On macOS, check a port from `kith port` before using it.** `bulkhead port --near 3100` prints 3100 when nothing listens on it, and a higher number when something does.
- **Keep heartbeats going** in sessions that hold a reservation for longer than five minutes, or reserve again just before starting.

This reduces the gap. It does not close it, because nothing stops an agent from starting a server on a default or hand-picked port.

#### Possible integration (proposal, not current behaviour)

port-guard could learn about Kith reservations by reading them. One possible design:

- When port-guard has worked out the port a dev server command would use, and nothing is listening on it, it also looks for an unexpired Kith reservation of that port in the repository the command runs in. It finds the database the same way Kith does: `.coord/state.db` in the primary checkout, or `<common-git-dir>/kith/state.db`.
- It opens the database read-only and reads `resources` rows with `type = 'port'`, `value` equal to the port and `expires_at` in the future. If a row belongs to a different agent from the calling session, it blocks, and names the reserving agent and service (the row's `name` is `<agentId>:<serviceName>`).
- If the database is missing, locked or unreadable, or its schema is not one it knows, it allows the command, as port-guard does today when it cannot pin something down.

Open questions for such a design:

- **Which agent is calling.** Kith's automatic Claude Code sessions are named from Kith's own session key, so bulkhead would need a reliable way to tell whether a reservation belongs to the calling session. Without one, the reserving session could be blocked from starting its own server.
- **Reservations in other repositories.** Kith's reservations are per repository. port-guard works across all sessions on the machine, including sessions in other repositories, whose databases it would have to find.
- **A stable interface.** The `resources` table is Kith's internal storage, not a published interface. A supported read-only command or file from Kith, such as a list of live port reservations as JSON, would be safer for bulkhead to depend on than the table itself.
- **Cost.** The extra read would only happen for commands that start a dev server on a port where nothing is listening.

`bulkhead port` could use the same source to skip reserved ports, so that its suggestions do not collide with Kith either.

## Git: checkout-guard and `kith commit`

Both can stay enabled.

**checkout-guard** blocks git commands that move or sweep up a working tree while another live session works in the same tree: `git checkout` and `git switch` to another branch, `git stash`, `git reset --hard`, `git clean -f`, `git merge`, `git rebase`, and `git add -A`, `git add .`, `git commit -a` and similar. It also blocks deleting a folder another live session works in. It decides from Claude Code's session files, from the process list for the other agents bulkhead knows, and, for some rules, from `git status`.

**Kith's Bash hook** refuses git commands that rewrite a shared checkout, including `git commit`, `git reset`, `git checkout`, `git stash`, `git merge` and `git rebase`, when another active Kith agent works in the same checkout. It also refuses ref updates such as `git update-ref` while peers are active, unless it can prove the update is safe. Its message suggests `kith commit -m "<message>" <files>`.

**`kith commit`** commits only the calling session's files. It builds the commit in a temporary Git index (`git read-tree`, `git add -A -- <files>`, `git write-tree`, `git commit-tree`) and moves the branch with a compare-and-swap `git update-ref`. It refuses a file that another live agent has claimed. It runs under `.coord/commit.lock`, so two `kith commit` calls in the same repository take turns.

Why they fit together:

- The agent runs `kith commit ...`, not a git command. Neither checkout-guard nor Kith's Bash firewall treats it as `git add -A` or `git commit`, and the git commands `kith commit` runs itself are child processes, which hooks do not see.
- `kith commit` never runs `git add -A` against the real index. Its `git add -A -- <files>` uses the temporary index and is limited to the named files.
- Where the two overlap, both block, which is safe. For example, `git stash` in a shared tree with another live session is refused by checkout-guard, by Kith, or by both.
- Where they differ, each covers something the other does not. checkout-guard blocks `git add -A` and `git add .` in a shared tree. Kith's Bash firewall does not match `git add`, but `kith commit` gives agents a way to commit without it. Kith uses its own record of which agents share a checkout and which files each has claimed, which checkout-guard does not read. checkout-guard sees live sessions whether or not they use Kith.

One rough edge: the two tools can suggest different fixes. checkout-guard's `git add -A` message suggests committing named files with `git commit -m "..." -- <files>`. In a checkout that Kith treats as shared with another active agent, Kith refuses `git commit`, including with named files, and suggests `kith commit`. An agent that follows checkout-guard's suggestion may be blocked once more and then follow Kith's. `kith commit` satisfies both.
