+++
title = "Building an Agentic Code Reviewer with OpenHands SDK"
date = 2025-11-19
type = "post"
description = "A deep dive into building autonomous AI agents using the OpenHands SDK, featuring a case study of 'hodor', an agentic code reviewer."
in_search_index = true
draft = true
[taxonomies]
tags = ["AI", "Agents", "OpenHands", "LLM", "Automation"]
[extra]
og_preview_img = ""
+++

# Building an Agentic Code Reviewer with OpenHands SDK

Code review automation typically falls into two categories: static analysis tools that run predefined checks, and LLM-based services that generate feedback through templated prompts. The former is deterministic but rigid. The latter is flexible but often produces shallow analysis—dump the diff, ask for feedback, format the output.

What's missing is autonomous reasoning: the ability to grep for similar patterns when spotting suspicious code, check for test coverage when reviewing new features, or read related files to understand context. These are judgment calls that human reviewers make instinctively. Traditional automation doesn't have the agency to make these decisions.

This post explores how to build that agency. We'll start by demystifying what an "agent" actually is, and then walk through building **hodor**, an autonomous code reviewer built with the [OpenHands Software Agent SDK](https://github.com/All-Hands-AI/OpenHands).

## The Anatomy of an Agent

"Agent" is a loaded term, often marketed as magic. But if we peel back the hype, an agent is just a software loop composed of three fundamental building blocks:

1.  **The Brain (LLM)**: The reasoning engine that interprets intent, handles ambiguity, and formulates execution plans.
2.  **The Tools (Capabilities)**: The interfaces that allow the agent to manipulate its environment (file I/O, command execution).
3.  **The Loop (Control Flow)**: The iterative process that drives decision making: *Observation → Reasoning → Action*.

Without the loop, an LLM is just a chatbot. It waits for you to type.
*With* the loop, it becomes an agent. It talks to itself, decides what to do next, executes it, and reacts to the result.

### The Loop in Action

In OpenHands, this loop is the core abstraction. Here is what a simplified agent loop looks like conceptually:

```python
while not task_complete:
    # 1. Observe: Look at conversation history and tool outputs
    context = get_history()
    
    # 2. Think: Ask the LLM what to do next
    action = llm.predict(context)
    
    # 3. Act: Execute the tool
    if action.is_tool_call():
        result = execute_tool(action)
        history.append(result)
    else:
        task_complete = True
```

This simple `while` loop is what turns a static model into a dynamic problem solver. It allows the system to recover from errors ("Oh, that file doesn't exist? Let me list the directory instead") and explore complex problems step-by-step.

## Case Study: Hodor

[hodor](https://github.com/mr-karan/hodor) is an experiment in applying this pattern to code review. Rather than following a linear script (fetch diff -> prompt LLM -> post comment), hodor operates as an agent. It maintains conversation state, executes tools based on observations, and adapts its review strategy dynamically.

### The Toolkit (Capabilities)

For an agent to be effective, it requires a comprehensive set of interfaces to interact with the codebase. For a code reviewer, this means direct access to standard developer tools. Hodor uses the OpenHands tool ecosystem:

```python
from openhands.sdk import LLM, Agent, Tool
from openhands.tools.terminal import TerminalTool
from openhands.tools.grep import GrepTool
from openhands.tools.file_editor import FileEditorTool

tools = [
    Tool(name=TerminalTool.name, params={"terminal_type": "subprocess"}),
    Tool(name=GrepTool.name),
    Tool(name=FileEditorTool.name),
]

agent = Agent(llm=llm, tools=tools)
```

*   **TerminalTool**: Allows execution of `git` commands to understand changes.
*   **GrepTool**: Enables "semantic search" - finding where else a function is used.
*   **FileEditorTool**: Provides precise reading of file content with line numbers.

What makes this powerful is that we don't hardcode *when* to use these. The agent decides. If it sees a function call it doesn't recognize, it can autonomously decide to `grep` for the definition.

### The Workflow (The Loop in Practice)

When hodor reviews a PR, it doesn't just "read the diff". It investigates. The event stream reveals this reasoning process:

1.  **Execute**: `git diff --name-only main...feature-branch`
2.  **Observe**: `src/database.py` modified.
3.  **Execute**: `git diff main...feature-branch -- src/database.py`
4.  **Observe**: New SQL query added without parameterization.
5.  **Execute**: `grep -r "execute(" src/`
6.  **Observe**: Other queries use parameterized statements.
7.  **Reason**: "Inconsistency detected. This is a risk."

This chain of reasoning emerges from the model, not hardcoded logic.

## Engineering the Agent

While the "loop" provides the capability, making it reliable requires engineering. Here are the patterns that make hodor work in production.

### 1. Structured Prompting

A raw "review this code" prompt leads to hallucinations. Hodor uses a multi-phase prompt strategy inspired by [Codex's review prompt](https://github.com/openai/codex/blob/main/codex-rs/core/review_prompt.md):

*   **Phase 1: Discovery**: List files and plan the review order.
*   **Phase 2: Investigation**: Read and analyze files sequentially.
*   **Phase 3: Calibration**: Filter feedback based on priority (P0-P3).

This structure constrains the agent's *process* without restricting its *thinking*.

### 2. Context Management (Memory)

LLM context windows are finite. OpenHands handles this with a **Condenser**. When the conversation history gets too long (e.g., after reviewing 10 files), it summarizes older events while keeping the initial instructions intact.

```python
from openhands.utils.condenser import LLMSummarizingCondenser

condenser = LLMSummarizingCondenser(
    llm=llm,
    max_size=80,    # Keep recent history detailed
    keep_first=4    # Always remember the original mission
)
```

This allows hodor to review large PRs without "forgetting" what it's doing or crashing due to token limits.

### 3. Repository Skills

Every codebase has unwritten rules. OpenHands allows injecting these as "Skills". Hodor scans for `.cursorrules` or `.hodor/skills/*.md` and injects them into the system prompt.

If your team has a rule "Always use `logger.error` instead of `print`", you document it once in the repo. The agent reads this skill and enforces it, making the review personalized to your project's culture.

## Conclusion

Building agents isn't about magic; it's about giving LLMs the right tools and the autonomy to use them. By moving from rigid scripts to reasoning loops, we can build tools like hodor that don't just follow instructions, but actually *understand* the work they're doing.

The [OpenHands SDK](https://github.com/All-Hands-AI/OpenHands) makes the plumbing easy, so you can focus on the behavior.

The full source code for hodor is available on [GitHub](https://github.com/mr-karan/hodor).
