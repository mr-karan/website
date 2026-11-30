+++
title = "How I Use T3 Code"
date = 2026-11-16
type = "post"
description = "Eighteen days of T3 Code history, pulled from its SQLite database: 59 threads I started, 1,862 my agents started, the model sheet that routes them, and what broke."
in_search_index = true
draft = true
[taxonomies]
tags = ["AI", "Programming"]
+++

In the last 18 days I started 59 threads in T3 Code. My agents started 1,862. Together with imported and MCP-started threads, the total sits at 1,935, and 96% of those are delegated children. Of the 49,685 messages recorded in that window, I typed 2.5%. Thread count in my setup measures fan-out, not how many times I sat down at the keyboard.

I do not use T3 Code as a chat window. I use it as a dispatcher. I type a short sentence, an Opus thread turns it into long briefs, a model sheet picks the model for each brief, and my job is routing, reviewing and saying no. The loop has four steps: **Route, Fan out, Cross-review, Land.**

For a full tour of what T3 Code is and what its controls do, read Flavio Copes's [A deep dive into T3 Code](https://flaviocopes.com/t3-code/). This post is not that. It is an accounting of one day-to-day workflow, the Nix and plugin wiring behind it, and what broke.

{% <admonition kind="Note"> %}
The window covered here is 18 days, from October 30 to November 16, 2026. About 83% of the 1,935 threads belong to work projects that I will not name. The database figures come from a read-only snapshot taken on November 16. The configuration details come from local files. The database is live, so rerunning the queries today returns slightly larger counts.
{% </admonition> %}

## Where the numbers come from

T3 Code keeps its state in a local SQLite database, `~/.t3/userdata/statev2.sqlite`. To audit how I actually use the app, not how I think I use it, I had my research agents open it with `sqlite3 -readonly "file:...?mode=ro"` so nothing could be written during inspection.

Threads, runs, messages, and subagent links sit in projection tables that store their structured metadata inside a `payload_json` column. That puts almost any question about lineage, model choice, or run status a single `json_extract` away. This trimmed query counts all threads, then only the delegated ones:

```sql
SELECT COUNT(*) FROM orchestration_v2_projection_threads;
SELECT COUNT(*) FROM orchestration_v2_projection_threads
  WHERE json_extract(payload_json,'$.lineage.relationshipToParent')='subagent';
```

At the snapshot, those statements returned `1,935` and `1,862`. The database does not record everything. Plan mode reads `default` on every thread, and two tables that sound useful are empty. More on that under What breaks.

## Eighteen days, 1,935 threads

History in this database begins with four threads imported from v1 on October 30, 2026, so nothing earlier exists here. I used T3 Code on 18 of those 18 days. Here is the weekly split. The first and last rows are partial weeks.

| Week of | All threads | Top-level | Started by me |
|---|---|---|---|
| Oct 26 (from Oct 30) | 291 | 12 | 6 |
| Nov 2 | 494 | 9 | 9 |
| Nov 9 | 967 | 48 | 40 |
| Nov 16 (Mon only) | 183 | 4 | 4 |

Half of all threads (967 of 1,935) landed during the week of November 9. The peak day was November 12, with 255 threads, 24 of them started by me, and 177 typed prompts. The 73 top-level threads break down into 59 started by me in the web or mobile UI, 10 started over MCP, and 4 imported from v1. That is about 3.3 human-started threads a day, and I rarely prune: only 2 threads are deleted and 6 archived.

My prompts stay short. I typed 1,261 messages, about 70 a day. The median is 81 characters, and 90% are under 663. The longest is a 25,893 character paste, which I will not defend. The database also records 5,272 agent-created messages in the user role, averaging 2,519 characters. That bucket mixes the briefs coordinators send to children with the results and notifications children send back, so I can't use it to say how much more my agents write than I do. It is still a lot more.

This is not a weekday tool. The three Sundays in the window produced 251 typed prompts, and 65 prompts went out between midnight and 05:59 IST. The busiest hours are still 12:00 (156 prompts) and 16:00 (144).

Across 17 project rows in the database (14 of them with threads), work projects account for 1,612 threads, about 83% of the total, leaving 323 for personal and open-source work. On the public side, Logchef accounts for 238 threads (7 top-level) and my Nix homelab config for 12 (9 top-level), plus 55 no-project scratch threads (9 top-level).

## Three logins, one rulebook

I wrote previously about [explicit account routing in OpenCode](/posts/opencode-cliproxy-account-routing/). In T3 Code I follow the same rule: one Claude login per context, each in its own `CLAUDE_CONFIG_DIR`, so a thread keeps the account it started on. There are three Claude homes in total. T3's settings enable those three Claude instances alongside Codex and Gemini through Antigravity. A sixth provider, `pi`, appears on 163 threads in the history (160 of them children) and is disabled in settings today.

To keep CLI sessions and T3 sessions aligned, I define the named logins once in my Nix home-manager config. Here is the trimmed snippet from `home/karan/claude.nix`:

```nix
let
  logins = [
    "personal"
    "logchef"
  ];
  home = name: "${config.home.homeDirectory}/.claude-${name}";

  wrapper =
    name:
    pkgs.writeShellApplication {
      name = "claude-${name}";
      text = ''
        export CLAUDE_CONFIG_DIR=${lib.escapeShellArg (home name)}
        exec ${lib.getExe pkgs.claude-code} "$@"
      '';
    };

  t3Instances = lib.listToAttrs (
    map (
      name:
      lib.nameValuePair "claude-${name}" {
        driver = "claudeAgent";
        displayName = "Claude ${name}";
        enabled = true;
        config.homePath = home name;
      }
    ) logins
  );
in
```

One `logins` list drives both a terminal wrapper (`claude-personal`, `claude-logchef`) and a T3 provider instance pointing at the same home path, alongside the default `~/.claude` home.

The interesting Nix problem is that T3 owns `settings.json` and rewrites it from the UI, so Nix can only add provider instances that are missing. The comment in `home/karan/claude.nix` explains the contract:

```nix
  # T3 owns settings.json and edits it from its UI, so only add instances that
  # are missing. Changes made in T3 stay; an instance deleted there comes back.
```

A home-manager activation step, `home.activation.t3ClaudeInstances`, reads `~/.t3/userdata/settings.json` and merges the declared instances with this `jq` filter:

```text
.providerInstances = $seed + (.providerInstances // {})
```

With `$seed` on the left and the existing `.providerInstances` map on the right, whatever T3 wrote in the UI wins, while deleted seed instances come back on the next activation. The step writes the file only when the merge changes something, and if T3 has left invalid JSON behind, it warns and skips instead of clobbering it.

Separate config homes select credentials. They do not stop a coordinator from sending task context to another provider instance, so which account may receive a task is still my call, not the filesystem's. What every account does share is the rulebook. This trimmed snippet from `home/karan/agents.nix` puts an identical `CLAUDE.md` in each of the three Claude homes:

```nix
      lib.genAttrs
        [
          ".claude/CLAUDE.md"
          ".claude-personal/CLAUDE.md"
          ".claude-logchef/CLAUDE.md"
        ]
        (_: {
          text = ''
            # Shared agent rules

            @~/.agents/AGENTS.md
          '';
          force = false;
        });
```

That import loads `~/.agents/AGENTS.md`, a 63-line rules file that is also linked into my Codex, `pi`, and OpenCode homes. Nix owns rule files only, "never runtime trees, settings, or auth". T3 itself is a pinned nightly build packaged in the same repo, with automatic updates disabled, so it only changes when I bump it. One annoyance: custom themes have to be copied, not linked, because T3 ignores symlinked theme files.

## Route: the model sheet

The first step is **Route**. I run a plugin called `t3-pstack` (version 2.2.8) whose `poteto-mode` skill routes a task to a playbook and a role, then maps that role to a model. A `SessionStart` hook injects those routing instructions into every session. Nix pins the plugin and registers it in all three Claude homes and in Codex on every activation, so a new login gets the same hook without me touching it.

The role map lives in `~/.config/t3-pstack/models.md`. Here is the full role list from that file, with the Claude instance identifier in front of every Opus entry simplified to `claude`:

```text
# budget: medium (high), perf-issue kept at xhigh
feature, refactoring: claude/claude-opus-5-5 effort=high
bug-fix: codex/gpt-6.1-sol reasoningEffort=high
perf-issue: codex/gpt-6.1-sol reasoningEffort=xhigh
hillclimb: codex/gpt-6.1-sol reasoningEffort=high
judgment and prose: claude/claude-opus-5-5 effort=high
hardest tasks: claude/claude-opus-5-5 effort=high
how explorer: codex/gpt-6.1-sol reasoningEffort=high
how explainer: claude/claude-opus-5-5 effort=high
why investigators: codex/gpt-6.1-sol reasoningEffort=high
why synthesizer: claude/claude-opus-5-5 effort=high
reflect tooling: codex/gpt-6.1-sol reasoningEffort=high
reflect judgment, divergent, synthesizer: claude/claude-opus-5-5 effort=high
arena runners: claude/claude-opus-5-5 effort=high, codex/gpt-6.1-sol reasoningEffort=high, antigravity/gemini-4-carbon thinking_level=high
arena cross-judge pool: codex/gpt-6.1-sol reasoningEffort=high, claude/claude-opus-5-5 effort=high, antigravity/gemini-4-carbon thinking_level=high
swarm workers: codex/gpt-6.1-sol reasoningEffort=high
architect runners: claude/claude-opus-5-5 effort=high, codex/gpt-6.1-sol reasoningEffort=high, antigravity/gemini-4-carbon thinking_level=high
interrogate reviewers: claude/claude-opus-5-5 effort=high, codex/gpt-6.1-sol reasoningEffort=high, antigravity/gemini-4-carbon thinking_level=high
session hook: on
```

These are configured roles, not proof that every playbook ran: `poteto-mode` shows up only 8 times in my typed prompts. They are also my preferences, not benchmarks:

1. Opus gets anything that needs taste: features, refactors, prose, and synthesis.
2. Sol gets anything with a right answer: bugs, performance, exploration, and swarms.
3. Anything that needs disagreement (`arena`, `architect`, `interrogate`) gets all three families at once.

The three providers name the same reasoning knob three ways (`effort`, `reasoningEffort`, `thinking_level`), and T3 stores it under a fourth id too, `thinking`.

The history is consistent with the sheet, though it cannot prove it: nothing in the database records which role a thread was spawned for. By provider, the three Claude logins combined run 1,013 threads, Codex 737, `pi` 163, and Antigravity 22. Folding proxy routes into their underlying models, Opus 5.5 accounts for 920 threads (48%), GPT-6.1 Sol for 852 (44%), Fable 5.2 for 116 (6%), and Gemini 4 Carbon for 22. Among the 2,364 delegations, the split by child model looks like the sheet, plus Fable, which is not on it because I ask for it by name:

| Child model | Share of delegations |
|---|---|
| Claude Opus | 54% |
| GPT-6.1 Sol | 38% |
| Claude Fable | 7% |
| Gemini | 1% |
| Sonnet, Haiku, other | under 1% |

Claude Opus is the parent in 98% of delegations (2,320 of 2,364 rows), so the shape is Opus on top with a mixed bench underneath. I drive top-level threads at medium or unset effort most of the time (53 of 73), while 59% of child threads run at `high`. `fastMode` is recorded `false` on about 300 threads and never `true`.

My sheet and my mouth disagree. In one prompt I wrote:

> Default to medium for bug fixes and high as the max level for other things. No need of xhigh.

The sheet still lists bug fixes at `high` and performance at `xhigh`, and 280 child threads ran at `xhigh` anyway.

## Fan out, cross-review, land

The other three steps are where the work happens: 5,758 provider turns across 1,138 provider sessions in 18 days.

### Fan out

When a task splits cleanly, I ask for parallelism immediately:

> Max out subagents + parallel work and get to the real work quick

Under the hood, the coordinator calls T3's `delegate_task` tool with a provider instance and model from the sheet, and T3 opens a child thread linked back to the parent. The child gets only the brief, none of the parent's history, which is why the briefs are long. Across the window, that produced 2,364 delegations from 65 parent threads (2,179 completed, 164 failed, 13 interrupted, and 2 cancelled). The median parent spawns 2 children, and 46 of 65 parents spawn three or fewer. The mean is 36.4, which is the first hint of the runaway tail under What breaks.

About half of child threads (963 of 1,862) have a recorded worktree path. That field also includes scratch directories, so it is an upper bound on how many children got their own Git checkout. Top-level threads mostly do not: 14 of 73.

Explicit boundaries travel down with the fan-out, typos included:

> Use opsu 5.5 workers only now. Research can be delegated to Fable 5.2 but work can be done by Opus.

And when a session is purely investigative:

> And don't do any prod changes pls. This is just exploratory RnD.

### Cross-review

The rule in **Cross-review** is that the model that wrote the change does not get the last word:

> get it reviewed by codex gpt 6.1 sol - delegate task.

I also ask coordinators to run local review skills (`simplify` appears 3 times in my typed prompts and `code-review` twice). Another pattern runs Gemini as the first critic and asks Opus to review the critique before building anything:

> it's excellent in doing research ... give a proper FEEDBACK suggestions

Across the database, 962 of 2,364 delegations (41%) crossed a provider boundary. Most of that is Claude handing work to Codex (756) or to the `pi` proxy (160). The rest is Claude to Gemini (24), Codex to Claude (21), and one Codex to Gemini.

A third pattern checks the agent against upstream source, not its memory:

> is it fine with latest T3 orchestration docs? Pull T3 code repo and verify.

In that homelab session, the agent reported checking the upstream repo and opening a PR to fix a stale tool name. I have not checked whether it merged.

### Land

**Land** is where the rulebook bites. Here are four rules from `~/.agents/AGENTS.md`, verbatim:

```text
- An explicit request authorizes its stated scope. Reuse that authorization
  across steps and delegated tasks. Ask only when the target, risk or scope
  changes, or a required approval is missing.
- Before live activation or deployment, show the actual build or plan diff and
  obtain approval for that target and change. A successful build is not approval.
- Evidence over assertion: reproduce, then fix the root cause; cite code,
  logs, metrics, or repro output and label hypotheses. Check APIs against the
  pinned version, not memory. After two failed attempts, stop guessing: reread
  the docs or get a second opinion.
- Done means verified: the narrow check for the change (format, tests, a
  runtime check) through the repo's own `just`, Make, or CI targets;
  compilation proves nothing; measure performance claims.
```

"Reuse that authorization across steps and delegated tasks" is what makes fan-out bearable, and "A successful build is not approval" is what makes it safe.

Approval scales with risk. When the change is mine and low risk, landing is a quick `yes commit switch push`. Against that sits the "no prod changes" boundary above. Across the 18 days, 58 threads recorded 221 PR link entries pointing to 161 distinct PR URLs. Moving work between providers produced 52 context handoffs (48 carrying a full thread summary and 4 a delta), each about 13k characters (mean 13,249, max 14,949). The database also records 7 scheduled tasks: six one-shot tasks that each ran once and succeeded, and one interval task, disabled after 13 successful runs.

In one sentence: Opus decides and builds, Sol debugs and reviews, Gemini argues, Fable reads, and I approve.

## A worked example: this post

This post gets its own section because it is the one fan-out where you can check the output: you are reading it. It started with:

> use t3 code orchestration to summon an army of content/engineering team

and:

> summon Argon 4 and also use Haiku/Terra explore agents to read all my T3 session history

The post ran through five steps:

1. A top-level Claude Opus 5.5 thread orchestrated the run.
2. Claude Haiku 5.5 and GPT-6.1 Terra researched the SQLite history, local configs, and reference posts, in parallel, each writing a research note.
3. Claude Fable 5.2 built the outline and a strict ledger of citable numbers.
4. Gemini 4 Argon, at high effort, wrote the draft from that outline.
5. Claude Opus 5.5 and GPT-6.1 Sol reviewed the draft, one for voice and facts, one for privacy and accuracy.

That is the same loop: **Route** (cheap readers, a structurer, a drafter), **Fan out** (parallel research), **Cross-review** (two model families reviewing), and **Land** (me reading and hitting publish). The reviews earned their keep. Fable caught an early research claim that my human-started thread rate was flat at 4 to 9 a day, which the research note's own weekly table contradicts. Sol caught that the draft had called every agent-written message a "delegation brief" and built a 31x ratio on it, when about 2,166 of them were completion reports coming back up. That ratio is gone from this post.

## What breaks

### 1. Fan-out has no brakes

One parent thread accounts for 886 delegations, 37.5% of all delegation rows. Five parents with 100 or more children account for 1,884 rows, or 80%. With a median of 2 children per parent and a mean of 36.4, the median workflow is disciplined and the tail is not, and nothing stopped it.

### 2. Claude runs fail more often than Codex runs

At the snapshot, 306 of 5,767 runs had failed (5%), with 5,367 completed, 72 cancelled, and 16 interrupted. By provider:

| Provider | Runs | Failed |
|---|---|---|
| Claude (three logins) | 4,447 | about 6.4% |
| Codex | 852 | 1.1% |
| pi (proxy) | 423 | 0.9% |
| Gemini via Antigravity | 46 | 17.4% |

Across the three Claude logins, failure rates range from 4.4% to 8.9%, about 285 failed runs in total. I did not investigate the cause or read the error text. Claude is the parent in almost every delegation, so these providers handle different workloads, and the table is not a model ranking. The database records 21 usage-limit continuations and 53 restart continuations, but I have not linked those to the failures. The Gemini row is 8 failures in 46 runs, a small sample, and this post added one more: the drafter's first attempt went 15 minutes without output, T3 stopped it, and the retry wrote the draft.

### 3. I cannot tell you what this cost

The SQLite tables behind every number in this post have no token or cost columns. T3 keeps a usage scan cache and a rate file on disk, and the research pass could not turn them into a total it trusted. I do not have a number I would defend.

### 4. The database does not record what I most wanted to measure

I went looking for my plan-mode habits and found a column: `interaction_mode` is `default` on 1,935 of 1,935 threads, even though 181 todo-list plans appear across 164 threads. That is an instrumentation gap, not evidence that I never plan. Likewise, `projection_thread_pull_requests` has 0 rows while PR links sit inside thread payload JSON, and `orchestration_v2_thread_launch_workflows` has 0 rows while 100 threads carry a `workflowScript` payload in messages.

### 5. Agents do the adjacent task with full confidence

On a work project, I asked for a page modelled on what comparable products look like, and the agent studied what they claim instead of what they look like. My review:

> Ugliest landing page ever ... didnt i tell you to check other vendor products for inspiration

The agent then conceded concrete visual defects. Confident and wrong is the dangerous failure mode when you are reviewing delegated work.

Three smaller annoyances show up regularly:

- One run sat open for about 18 hours (1,105 minutes, against a median completed run of about 2.1 minutes), almost certainly stuck.
- Worktrees and build caches pile up. I have typed the `prune-diskspace` skill name 6 times in 18 days ("pls cleanup stale worktrees, build caches and what not").
- Rules rot. In one prompt: "our CODING_STANDARDS.md is quite obsolete ... we should not get STUCK on these things if they dont make much sense". A rulebook loaded into every session gets obeyed long after it stops being right.

## If you are starting

Four takeaways if you want to run T3 Code as a dispatcher:

1. **Write the model sheet down.** If routing lives in your head, you will pick whatever model you used last.
2. **One login per context, declared.** Give each account its own config directory, and remember that this picks credentials. It does not stop a coordinator from handing your context to another account.
3. **Make a different model family review the work.** It is the cheapest check I have, and it caught a wrong number in this post.
4. **Count your own fan-out before you brag about it.** Mine has a parent with 886 delegations.

The models are good at generating options and writing the implementation, which leaves me with the one part that does not delegate: making the decisions.

Fin!
