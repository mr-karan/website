+++
title = "How I Use LLMs in 2026"
date = 2026-03-16
type = "post"
description = "My actual workflow for using LLMs across coding, infrastructure, and incident response -- multiple tools, shared skills, and a lot of terse prompts."
in_search_index = true
draft = true
[taxonomies]
tags = ["Programming", "AI", "Workflow"]
+++

In October 2024, I [wrote about using Aider](@/posts/using-llm.md) with Claude 3.5 Sonnet for coding tasks. That post is already a historical artifact. In the eighteen months since, the tools, the models, and -- more importantly -- how I work with them have changed so fundamentally that it deserves a fresh write-up. The short version: I now use four different tools, keep a shared skill library across all of them, and stay firmly in the loop as the architect while the LLM does the typing.

## The Setup

I use four tools daily: [Claude Code](https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview), [OpenCode](https://opencode.ai/), [Pi](https://pi.dev/), and [Codex CLI](https://github.com/openai/codex). Each one has different strengths, and I switch between them based on the task and the model I want.

This sounds chaotic, but it works because the intelligence lives outside the tools. The skills, prompts, and rules that govern how any LLM behaves for me live in a shared directory (`~/.agents/`) that all four tools read from. When I write a new skill or tweak a rule, every tool picks it up. The tools are interchangeable frontends; the knowledge layer is mine.

### The Shared Skill Library

This is the part that actually matters. I maintain around 26 skills in `~/.agents/skills/`, each a markdown file with instructions for a specific domain: Terraform plans, ClickHouse ops, Prometheus queries, Grafana dashboards, GitHub/GitLab PR workflows, commit conventions, incident investigation via [`pi-sre-mode`](@/posts/pi-sre-mode.md), and so on.

Each skill has trigger phrases so the tool can auto-load the right context. When I say "check clickhouse disk usage," the ClickHouse ops skill fires automatically with the right runbook, node addresses, and query patterns. I don't need to restate runbook details every session.

A global `AGENTS.md` file sets the baseline behaviour across all tools: be concise, no AI-attribution phrases ("Certainly!", "Great question!"), prefer performant code, don't commit unless asked, use `just` over `make`, `uv` over `pip`, `gh`/`glab` over manual git operations.

### Which Tool for What

I don't trust any single model or vendor to be the best at everything. When Opus is having a bad day (it happens), I switch to GPT-5.4. When I need a cheap, fast pass, Haiku or Flash will do.

Over time, I've settled into rough patterns:

- **Claude Code** for most coding tasks -- best file editing, good search, Opus as default. Personal projects, NixOS config, and blog work live here.
- **OpenCode** when I want model diversity in one session -- Opus for planning, Sonnet for implementation, GPT-5.4 for review. The sub-agent system is good for firing off parallel reviews across different models.
- **Pi** for infrastructure and incident response -- the extension system gives me structured investigation workflows (I [wrote about this previously](@/posts/pi-sre-mode.md)). Also where I do SSL cert management, Terraform operations, and production diagnostics.
- **Codex CLI** for deep reviews and complex refactors -- GPT-5.4 with `xhigh` reasoning catches architectural issues other models miss. Surprisingly good at Rust.

## The Actual Workflow

Most of the time, I already know what needs to happen. The session is me telling the model what to build, steering when it drifts, and verifying the output. For a well-defined task it's three messages: describe the change, run the tests, commit. Two minutes.

For more complex work, I describe the goal and constraints, then iterate. The model proposes, I redirect, it adjusts. This is where I spend the most time -- shaping the design, not accepting whatever the model suggests. I push back, change my mind, and occasionally throw the whole approach out. The model's job is to present options and implement decisions. My job is to make the decisions.

## The Failure Modes

### Confidence Without Correctness

The most dangerous failure is when the model is confidently wrong about something I don't know enough to question. This happened during a Rust rewrite where the model made architectural choices that seemed reasonable but led to increasingly convoluted code. By the time I noticed, several sessions of work were built on a bad foundation.

The lesson: if you don't understand the technology well enough to evaluate the model's choices, the model alone won't save you. It will happily build a beautiful house on sand.

### Death by a Thousand Yeses

Different from domain ignorance -- this one is about review fatigue. Each individual diff looks fine, so you approve it. But over dozens of changes the codebase drifts from how you think. Variable names you wouldn't have picked, abstractions you wouldn't have reached for, control flow that's correct but not yours. The code works, but when something breaks at 2 AM you're reading a stranger's code.

### The Tunnel Vision Loop

When the model encounters an error, it often fixates on the symptom rather than the cause. It will try three different fixes for the same wrong diagnosis. If you see the model saying "I know why! Let me fix it" more than twice, stop it and re-explain the problem from scratch. Or switch models entirely -- a different model with a clean context often sees the problem differently.

### Over-Engineering by Default

Left unchecked, the model reaches for abstractions you wouldn't have written -- an interface with one implementation, a factory for a single type, an event bus for two subscribers. My `AGENTS.md` explicitly says to avoid unnecessary abstractions and keep things simple. It doesn't eliminate the problem, but it reduces it.

## What's Changed Since 2024

Looking back at my Aider post from 2024, a few things stand out:

**The review threshold shifted.** With Aider, I used `--no-auto-commits` and read every diff line by line. Now, for routine changes in codebases I know well, I skim the diff and verify through tests. For anything architectural or unfamiliar, I still read closely. The question changed from "is this code correct?" to "did this do what I asked, and does the approach make sense?"

**The problem space expanded.** I'm not just writing code anymore -- I'm managing infrastructure, investigating incidents, writing blog posts, and organizing my notes. One tool couldn't cover all of that.

**Skills became the product.** [I wrote about this](@/posts/pi-sre-mode.md) in the context of incident investigation, but it applies broadly. The markdown files that tell the model how to behave -- the commit conventions, the Terraform runbooks, the ClickHouse playbooks, the security review frameworks -- those are where the real value accumulates. The tools come and go. The skills persist.

**The interaction got terser.** In 2024, I wrote paragraph-length prompts. Now, most of my messages are a sentence or less. Strong default rules and shared skill context mean the model already knows most of what it needs; shorter prompts keep it focused.

## What I'd Tell Someone Starting Out

**Write your rules down.** Create an `AGENTS.md` or equivalent with your preferences -- language conventions, tooling choices, patterns you hate. The model will follow these consistently, and you stop repeating yourself every session.

**Build a skill library gradually.** Every time you find yourself explaining the same thing to the model, write a skill for it. After a few months, you'll have a collection of operational knowledge that makes every session faster. This compounds.

**Use multiple models.** Not necessarily multiple tools, but at least multiple models. Different models catch different things. A code review from GPT-5.4 will flag different issues than one from Claude Opus.

## Looking Back

The speed still surprises me. A feature that would have taken a day takes an hour. An incident investigation that burned 40 minutes of manual data-gathering takes 10.

But the speed is also the danger. The best sessions I've had are the ones where the model and I agreed to delete something, simplify an interface, or just not build the feature at all. The real skill isn't prompting. It's knowing what to build.

Fin!
