+++
title = "Managing Mutable Dotfiles with NixOS"
date = 2026-01-22
type = "post"
description = "NixOS is great until you use tools that want to change their own mind. Here is how I handle mutable state without losing the declarative benefits."
in_search_index = true
draft = true
[taxonomies]
tags = ["Nix", "Dotfiles", "LLM"]
+++

I love NixOS, but it’s a terrible roommate for tools that have opinions.

When I first switched to Nix, I tried the pure approach. Everything lived in the Nix store. Everything was declared in a `.nix` file. If I wanted to change a VS Code setting or a prompt in my LLM agent, I’d edit the source, run a rebuild, and wait.

That lasted about a day.

The problem is that half the tools I use treat their configuration as a live, mutable database. VS Code wants to sync settings and write to `settings.json` via the UI. LLM agents like OpenCode update their own agent definitions, cache prompts, and store tool registries. 

When you force these into the immutable `/nix/store`, you’re not achieving reproducibility; you’re just creating friction. The app tries to write, Nix says no, and you’re stuck in a loop of `sudo nixos-rebuild switch` just to test a single line change.

I got fed up and found the pragmatic middle ground: `mkOutOfStoreSymlink`.

## The "Impure" Symlink

Home Manager usually copies your files into the Nix store and symlinks `~/.config/app/config` to `/nix/store/abc...-config`. This is fine for your shell aliases, but fatal for anything that needs to be writable.

The fix is to tell Nix: "I'll manage the file, you just manage the wiring."

```nix
xdg.configFile = {
  "opencode/opencode.json".source = config.lib.file.mkOutOfStoreSymlink
    "/home/karan/Code/nix-system/users/karan/dotfiles/opencode/opencode.json";
};
```

Now `~/.config/opencode/opencode.json` points directly to a file in my git-tracked Nix repo. The app can write to it, the UI can change it, and I see the changes instantly. Most importantly, I get version history for free because the target is in my git repo.

## What I Link This Way

I’ve moved all my "high-churn" configs to this pattern.

**OpenCode (LLM Agents):** These files change constantly as I tune prompts or the agent updates its own state. 

```nix
# OpenCode agents and skills
"opencode/agent/review.md".source = config.lib.file.mkOutOfStoreSymlink
  "/home/karan/Code/nix-system/users/karan/dotfiles/opencode/agent/review.md";
"opencode/skill/frontend-design/SKILL.md".source = config.lib.file.mkOutOfStoreSymlink
  "/home/karan/Code/nix-system/users/karan/dotfiles/opencode/skill/frontend-design/SKILL.md";
```

**VS Code Settings:** I use Settings Sync and I like the UI. I don't want to define my font size in Nix code.

```nix
# In vscode.nix
xdg.configFile."Code/User/settings.json" = {
  source = config.lib.file.mkOutOfStoreSymlink
    "/home/karan/Code/nix-system/users/karan/dotfiles/vscode/settings.json";
};
```

**Secrets:** I have a file called `antigravity-accounts.json` that stores API tokens. I symlink it from the repo, but the file itself is gitignored. It lives in the right place, Home Manager ensures the link exists, but the contents never hit the store or my public history.

## Wiring vs. Content

The purist argument is that this breaks reproducibility. If I share my flake, you don’t get my exact VS Code setup unless I also share those symlinked files.

They’re right, but they’re also missing the point. 

The real move isn't just using symlinks—it's deciding what is "system" and what is "state." Stop hiding mutable state inside app directories and caches. By moving these files into my Nix repo and symlinking them, I’m making that state explicit. I’m naming it, locating it, and deciding its lifecycle. 

Nix provides the single control plane for *where* things live and *that* they exist. Git provides the history for what’s *inside* them. 

## The Trade-off

There are gotchas. Some apps write by creating a temp file then renaming it over the destination. This can blow away the symlink itself rather than writing through it. You have to test your specific tools. 

You also lose the ability to "rollback" the content of these files using `home-manager rollback`. If you break a config, you’re back to using `git checkout`. 

But for tools that are self-modifying and iterative—especially LLM agents—the "impure edge" is the only way to stay sane. I can edit an agent, see the change immediately, and if it works, I commit it. No rebuild required.

It’s not as pure as a full declarative setup, but it’s a hell of a lot more usable. 

Fin!
