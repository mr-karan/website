+++
title = "Why I'd rather run my own IaC control plane"
date = 2026-12-15
type = "post"
description = "Why SaaS Terraform control planes and raw CI both fall short, and how I built Writ, a self-hosted OpenTofu control plane in Go with Linux run isolation."
in_search_index = true
[taxonomies]
tags = ["OpenTofu", "Terraform", "Self-hosting", "Security", "Golang", "Linux"]
[extra]
og_preview_img = "/images/og/self-hosted-opentofu-control-plane.png"
og_image_alt = "Why I'd rather run my own IaC control plane: Writ self-hosted OpenTofu architecture"
og_image_width = 1200
og_image_height = 630
og_image_type = "image/png"
+++

For the past few months I've been building [Writ](https://writ.mrkaran.dev), a self-hosted control plane for OpenTofu. It sits between Git, CI, and your cloud account. CI asks it for plans, people review and apply them in a web UI or CLI, and Writ keeps the state and an audit log of every change. It's a single Go binary backed by Postgres, and the [source is on GitHub](https://github.com/mr-karan/writ) under Apache 2.0.

Earlier this month, HashiCorp [suspended HCP Terraform](https://discuss.hashicorp.com/t/hcsec-2026-64-security-update-regarding-hashicorp-ci-systems-updated-december-15-2026/78844) for over five days after finding unauthorized access. Only a small subset of customers were affected, but the suspension locked out everyone on the service.

I started Writ before December because I wanted tighter control over which plans reach production, an AWS credential broker so CI never holds cloud credentials, and a way to sandbox providers and filter their network access.

## Why self-host an IaC control plane

I'm happy to pay for most SaaS. If an issue tracker or analytics dashboard is down for a day, work slows down and that's about it.

An IaC control plane is different. To run plans and applies, a hosted service needs an IAM role in your cloud account that is usually close to admin. It also holds your state (which can contain plaintext database passwords) and the audit log of production changes. If you suspect that role was misused, the state and audit log are the first things you need, and they're sitting with the same vendor.

A single company's VM is also a smaller target than a multi-tenant service holding privileged roles in thousands of cloud accounts. When a vendor shuts down during an incident, everyone waits. You can audit every CloudTrail event in your account and confirm nothing happened, and you still can't run an apply until the vendor turns the service back on.

With a server in your own account, recovery is your call. You can revoke its role, inspect the database, check CloudTrail, and decide when to resume.

Self-hosting used to mean running workers, a job queue, and a separate database just to execute a CLI. Writ is one Go binary on a Linux box and one more database on a Postgres server you already back up.

## What S3, CI, and OIDC still leave open

Without a hosted service, the usual setup is state in S3 and OpenTofu in GitHub Actions or GitLab CI. OIDC lets the job swap its identity token for temporary AWS credentials, avoiding long-lived keys in CI.

Once the job exports those credentials, though, any third-party action, shell script, or provider in that job can use them. A few minutes is enough time to read a bucket full of state.

`tofu plan` also executes native binaries from the pull request. When a PR adds or bumps a provider, CI runs `tofu plan` so you can review the diff. By the time you read that plan, the provider has already run with the job's credentials.

Zscaler [documented a trojanized provider called `terraform-provider-awsbeta`](https://www.zscaler.com/blogs/security-research/suspected-tradertraitor-group-uses-trojanized-terraform-provider-deliver) that put malicious code directly in Go's `main`. On startup, it contacted a HashiCorp lookalike domain, downloaded a Bash script, and launched it as a detached process via `sh -c`. On Linux, the script pulled a backdoor called FLATROOF out of a fake `.woff` font file while answering Terraform's requests normally.

A committed lock file only catches someone swapping a binary for a version you already accepted. When the PR itself adds or bumps the provider, the new checksums are in the same PR you're reviewing.

Saved plans can also go stale. A common pattern is uploading the binary `tfplan` as a CI artifact for a manual apply job later. If a colleague merges a fix to a shared local security-group module while your PR waits for review, nothing changed in your stack directory or state. OpenTofu will apply the old plan, bug included.

## How Writ handles plans

In Writ, CI doesn't run OpenTofu. It sends Writ a commit SHA and a single-use OIDC token, so it holds no cloud credentials and doesn't need to check out the repo. Writ fetches the stack and its local modules directly from GitHub or GitLab and verifies every file against its Git blob ID.

For pull requests, Writ saves a masked preview for review and discards the binary plan. Nothing planned from a PR can be applied. After merge, Writ plans again on the default branch and encrypts the saved plan with the environment's key.

A signed-in user with an apply grant starts the apply from the UI or CLI. Before running, Writ checks that the stack directory and any local modules it uses still match the head of the default branch. An unrelated README edit is ignored; a fix in a shared module forces a re-plan.

Writ also checks the state version for its own HTTP backend (OpenTofu checks lineage and serial for S3 state). Any OPA Rego policies are evaluated at plan time and again before apply. Because the policies live on the server, a pull request can't modify the rules it's checked against.

`tofu show` can also start a provider to read its schema, meaning a process launched just to display a plan could rewrite the plan file before `tofu apply` opens it. On Linux, Writ puts the saved plan in a sealed in-memory file (`memfd`) and passes it to both commands so the kernel refuses any writes.

## Credentials stay on the server

The AWS SDK inside a run gets credentials from a local broker on loopback via `AWS_CONTAINER_CREDENTIALS_FULL_URI`. That's the same variable the SDK reads on ECS, so providers need no changes.

For a plan, the broker assumes `plan_role`, which you restrict to read-only access. Only an apply started by a person uses `apply_role`, a separate role with write access.

The broker sets `SourceIdentity` on every session. CloudTrail shows which CI pipeline requested a plan and which person ran the apply, even though everyone shares the same two roles.

A provider in that step can still call AWS with whatever the role allows, so keep those IAM policies narrow. What changes is that plans are read-only and nothing outside a run sees the credentials.

## Sandboxing the provider

Going back to `awsbeta`, here is how far it gets on a Writ team server with the egress proxy enabled.

Each OpenTofu step starts in fresh Linux namespaces where the only network interface is loopback. A helper inside the namespace binds three listeners on loopback (`:3128` for the egress proxy, `:3129` for the AWS credential broker, and `:3130` for the HTTP state backend) and passes those sockets over a Unix socket to `writ serve` on the host. `writ serve` answers requests from inside the namespace while the provider has no direct route to the internet.

<figure>
<a href="/images/writ-sandbox-excalidraw.png" class="lightbox-thumbnail"><img src="/images/writ-sandbox-excalidraw.png" alt="Excalidraw diagram showing an OpenTofu step in fresh Linux namespaces with loopback-only networking, three FD-passed loopback listeners bridged over a Unix socket to writ serve on the host, and outbound traffic split between allowed hosts, pre-DNS blocked domains, AWS STS, and Postgres"></a>
<figcaption>Linux namespace boundary, FD-passed loopback listeners, and host-side egress/credential routing in Writ (click to enlarge).</figcaption>
</figure>

In report mode (the default), the proxy logs unlisted destinations and lets them through so you can see what your runs need. In enforce mode, it rejects unlisted hostnames before doing a DNS lookup, preventing data exfiltration via DNS queries.

If a Bash script did land, there's nothing to run it with. Writ uses `pivot_root` to give each step a minimal read-only root filesystem with no `/bin/sh`.

A seccomp filter blocks new namespace creation while allowing normal threads. Because `clone3` passes its flags in a struct pointer that seccomp can't read, the filter returns `ENOSYS` for `clone3`; glibc falls back to `clone`, where the filter inspects the flags directly. With cgroup v2 delegation, each step ends with `cgroup.kill`, terminating any detached child processes.

Egress filtering isn't airtight either. Once the proxy accepts a `CONNECT` to an allowed host, it can't inspect TLS, so allowing `*.amazonaws.com` still lets a provider reach S3 buckets in other accounts (and `github.com` can host attacker payloads too). It narrows the blast radius, but it doesn't replace tight IAM policies.

Writ also masks known secrets in plan diffs, logs, and recorded outbound hostnames. Scheduled drift checks separate console edits from merged commits that haven't been applied yet. State can live in S3 or encrypted in Postgres, and the audit log is written to Postgres synchronously; if Writ can't record an action, the action fails.

## Running it yourself

Writ currently runs as one `writ serve` process per Postgres database (no active-active setup yet) and supports OpenTofu `1.13.9` only.

If Writ holds your state, back up Postgres and keep offline copies of the encryption keys separately. A database dump without the keys won't recover it.

When `writ serve` restarts after a crash mid-apply, it marks interrupted runs as failed, revokes their state tokens, and releases abandoned HTTP locks. AWS keeps creating whatever it was asked to create, so you still have to compare what exists in the account with state before planning again.

Running your own IaC control plane takes a bit of upfront setup, but you end up with something small, auditable, and under your control when it matters most.

If you want to try Writ locally, `writ serve --dev` spins up a single-user server with SQLite (without the Linux egress proxy, so use it on repos you trust). The [quick start](https://writ.mrkaran.dev/docs/get-started/quick-start/), [run isolation docs](https://writ.mrkaran.dev/docs/server/run-isolation/), and [source code on GitHub](https://github.com/mr-karan/writ) are all up if you want to dig in.
