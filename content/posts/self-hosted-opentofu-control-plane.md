+++
title = "Why I'd rather run my own OpenTofu control plane"
date = 2026-12-15
type = "post"
description = "Why SaaS Terraform control planes and raw CI both fall short, and how I built Writ, a self-hosted OpenTofu control plane in Go with Linux run isolation."
in_search_index = true
[taxonomies]
tags = ["OpenTofu", "Self-hosting", "Security", "Golang", "Linux"]
+++

Earlier this month, HashiCorp [suspended HCP Terraform](https://discuss.hashicorp.com/t/hcsec-2026-64-security-update-regarding-hashicorp-ci-systems-updated-december-15-2026/78844) for over five days after unauthorized access to the service. HashiCorp said only a small subset of customers were affected, which didn't matter much if you were one of the unaffected ones—the suspension locked out everyone. Teams had full access to their AWS accounts and their infrastructure code in Git, but still had to sit around refreshing a vendor status page to find out when they could run an apply again.

To run Terraform or OpenTofu on your behalf, you hand a multi-tenant SaaS an IAM role that usually amounts to admin access to your cloud account. You also let it hold your state files (often with plaintext database passwords inside) and the audit log of who changed what in production. If you ever suspect that role was misused, the state and audit log are the first two things you need to inspect.

## The security tradeoff

HashiCorp can hire dedicated security teams to isolate tenant workloads, whereas a small engineering team might struggle to keep a self-hosted VM patched. Leaving long-lived AWS admin keys on an unmaintained VM is obviously a bad idea.

The tradeoff is blast radius and recovery. A single company's VM is a much smaller target than a multi-tenant SaaS holding privileged access to thousands of cloud accounts. And when a vendor has to lock down their platform during an incident, you have no agency. Even if you audit every CloudTrail event in your AWS account and verify nothing happened, you still have to wait for the vendor's investigation to finish.

If the server is in your own account, you can revoke its AWS access, inspect the database, check CloudTrail, and decide for yourself when to resume. I have no interest in babysitting a cluster of workers and a job queue just to run a CLI tool, so self-hosting only makes sense to me if the footprint stays small: a single Go binary on a Linux box and a database on an existing Postgres instance.

## Why raw CI isn't enough

The standard alternative is keeping state in S3 and running OpenTofu in GitHub Actions or GitLab CI with OIDC so there are no static AWS keys. It works fine until you look closely at what happens inside the runner.

Once the CI job exchanges its OIDC token for temporary AWS credentials and exports them, every third-party Action, shell script, and OpenTofu provider in that job can use them. A few minutes is plenty of time to exfiltrate a state bucket. Worse, Terraform and OpenTofu providers are native executables. When CI runs `tofu plan` on a pull request so you can review the diff, any new or updated provider in that PR has already executed with those credentials before anyone approves it.

In October, [Zscaler documented](https://www.zscaler.com/blogs/security-research/suspected-tradertraitor-group-uses-trojanized-terraform-provider-deliver) a trojanized provider called `terraform-provider-awsbeta` that did exactly this. The malicious code ran right inside Go's `main`. On startup, it phoned home to a HashiCorp lookalike domain, downloaded a Bash script, and launched it as a detached process via `sh -c`. On Linux, the script unpacked a backdoor called FLATROOF from a fake `.woff` font file while the provider kept answering Terraform's requests normally. A committed lock file stops someone from swapping a binary for a version you already trust, but when a PR introduces a provider or bumps its version, you're reviewing the new checksums in the same PR.

Even with well-behaved providers, uploading a binary `tfplan` as a CI artifact for a manual apply has a subtle race condition. Say a PR adds a database and a security group. While it waits for review, a teammate fixes an overly permissive rule in the shared security group module on `main`. Because nothing changed in your database directory or its state, OpenTofu will happily apply yesterday's plan, complete with the bug that was just fixed.

## Building Writ

[Writ](https://writ.mrkaran.dev) is a self-hosted OpenTofu control plane I built to sit between Git, CI, and AWS. It's a single Go binary with a server-rendered web UI and a CLI, backed by Postgres, and the source is on [GitHub](https://github.com/mr-karan/writ) under Apache 2.0. I started building it well before December—the timing with the HCP Terraform outage was coincidental.

When CI requests a plan, it sends a commit SHA and a single-use OIDC token; it doesn't even need to check out the repo. Writ fetches the source directly from GitHub or GitLab and verifies the files against their Git blob IDs. For pull requests, Writ stores a masked preview for review and throws away the binary plan. Even if `main` fast-forwards to that exact commit, Writ runs a fresh plan on the default branch and encrypts the saved plan.

Before a teammate can apply a saved plan, Writ checks that the stack directory and any local modules it references haven't changed on the default branch. A README edit won't invalidate the plan, but a fix in a shared security group module forces a re-plan. Writ also checks the state version for its own HTTP backend (for S3, OpenTofu handles lineage and serial checks), and runs Open Policy Agent Rego policies at both plan and apply time. The policies live on the server so a PR can't modify the rules governing itself.

One odd edge case I ran into was protecting the plan file from the tool displaying it. `tofu show` can start a provider to read its schema, meaning a process launched just to read a plan could rewrite it before `tofu apply` opens it. On Linux, Writ passes both commands the same sealed, in-memory file (`memfd`) so the kernel blocks any writes.

For credentials, the AWS SDK inside the run talks to a local broker on loopback. Plans assume a read-only IAM role; applies assume a separate write role only when a human triggers them. The broker sets `SourceIdentity` on each short-lived session, so CloudTrail records which CI pipeline ran the plan and which person clicked Apply this plan, even when everyone shares the same role. Providers still get access to those credentials during their step, so keeping the IAM policies narrow still matters.

## Sandboxing providers on Linux

Asking a malicious binary to please respect `HTTP_PROXY` is wishful thinking. On a Linux team server with the proxy enabled, Writ starts each OpenTofu step in fresh Linux namespaces with only a loopback interface. Before starting OpenTofu, a helper opens three listening sockets—the egress proxy (`:3128`), the AWS credential broker (`:3129`), and the HTTP state backend (`:3130`)—and passes the file descriptors over a Unix socket to `writ serve` on the host. That lets the server handle requests across the network boundary without giving the provider a route to the internet.

By default, the proxy logs unlisted public destinations and lets them through so you can see what a run actually needs. In enforce mode, it rejects unlisted domains before doing a DNS lookup, so a malicious provider can't exfiltrate data through DNS queries.

If a script somehow made it into the environment anyway, Writ uses `pivot_root` to give the step a minimal read-only root filesystem with no `/bin/sh`. A seccomp filter blocks new namespace creation while still allowing normal threads. Because seccomp can't dereference the flags pointer in `clone3`, the filter returns `ENOSYS`, making glibc fall back to `clone` where the flags can be inspected directly. With cgroup v2 delegation, `cgroup.kill` cleans up any detached child processes when the step finishes.

This isn't airtight. A Go provider can still send data over HTTPS on its own, and once the proxy accepts a `CONNECT` request, it can't inspect the TLS payload. Allowing `*.amazonaws.com` lets a provider talk to S3 buckets in other accounts, and allowing `github.com` to fetch modules opens a domain that the `awsbeta` authors actually used to host their payload files.

Writ also masks known secrets in diffs, logs, and outbound connection hostnames. Scheduled drift checks separate changes made in the AWS console from changes merged to Git that haven't been applied yet. You can keep state in S3 or have Writ encrypt it in Postgres; either way, the audit log is written synchronously to Postgres.

## Running it

The real test of self-hosting is whether you can recover when the box dies. Assume the server is gone and try restoring the Postgres backup on another machine. If you use Writ's state backend, try reading state from a backup older than your last key rotation—that will tell you quickly if your offline key backups actually work.

Writ currently runs one `writ serve` process per database and requires OpenTofu 1.13.9. On restart, it marks interrupted runs as failed, revokes their state tokens, and releases abandoned HTTP locks. AWS won't stop provisioning a database just because the control plane crashed, so after an interrupted apply you still have to check what exists in the account and reconcile it with state.

You can try Writ locally with `writ serve --dev`, which uses SQLite and skips the egress proxy (so stick to code you trust). The [run isolation notes](https://writ.mrkaran.dev/docs/server/run-isolation) cover the Linux setup for a team server.
