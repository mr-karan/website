+++
title = "Why I'd rather run my own IaC control plane"
date = 2026-12-15
type = "post"
description = "Why SaaS Terraform control planes and raw CI both fall short, and how I built Writ, a self-hosted OpenTofu control plane in Go with Linux run isolation."
in_search_index = true
[taxonomies]
tags = ["OpenTofu", "Self-hosting", "Security", "Golang", "Linux"]
+++

For the past few months I've been building [Writ](https://writ.mrkaran.dev), a self-hosted control plane for OpenTofu. It sits between your Git repo, your CI, and your cloud account. CI asks it for plans, people review and apply them in a web UI or from the CLI, and it keeps the state and an audit log of every change. It's a single Go binary backed by Postgres, and the [source is on GitHub](https://github.com/mr-karan/writ) under Apache 2.0.

Earlier this month, HashiCorp [suspended HCP Terraform](https://discuss.hashicorp.com/t/hcsec-2026-64-security-update-regarding-hashicorp-ci-systems-updated-december-15-2026/78844) for over five days after finding unauthorized access. HashiCorp said only a small subset of customers were affected, but the suspension locked out everyone on the service.

The timing is a coincidence. I started Writ well before December, mostly for three reasons:

* I wanted tighter control over which plans can get applied to production.
* I wanted an AWS credential broker so CI never holds cloud credentials at all.
* I wanted to sandbox providers and filter their network access, because malicious providers are a real thing now.

## An IaC control plane is not like other SaaS

I'm happy to pay for most SaaS. If an issue tracker or analytics dashboard is down for a day, work slows down and that's about it.

An IaC control plane is different. To run plans and applies for you, a hosted service needs an IAM role in your cloud account, and in practice that role is often close to admin. The same service keeps your state (which can hold database passwords in plain text) and the audit log of who changed what in production. If you ever suspect that role was misused, the state and the audit log are the first two things you need to inspect—and they're sitting with the same vendor.

The honest counterpoint is that HashiCorp has a security team most companies can't match. A self-hosted box that nobody patches, with long-lived admin keys sitting on disk, is worse than a well-run SaaS.

The tradeoff is blast radius and recovery. Breaking into a VM in your account gets an attacker your account. Breaking into a multi-tenant service with privileged roles in thousands of cloud accounts is worth a lot more effort. And when a vendor has to shut the service down during an incident, everyone waits, including customers who weren't affected. You can audit every CloudTrail event in your account and verify nothing happened, and you still can't run an apply until the vendor turns the service back on.

When the server is in your own account, recovery is your call. You can revoke its role, inspect the database, compare it with CloudTrail, and decide when to start applying again. It might still take you a few days, but you're the one making that call.

Self-hosting this kind of tool used to mean running workers, a job queue, and a separate database just to execute a CLI. Writ is one Go binary on a Linux box and one more database on a Postgres server you probably already back up.

## What S3, CI, and OIDC still leave open

Without a hosted service, the standard setup is state in S3 and OpenTofu running in GitHub Actions or GitLab CI. With OIDC, the job swaps its identity token for temporary AWS credentials, so no long-lived keys are stored in CI. It's a solid setup, but it leaves three gaps.

**Every step in the job sees the credentials.** Once the job exports the temporary credentials, any third-party action, shell script, or provider in that job can use them. They're short-lived, but a few minutes is plenty of time to read a bucket full of state.

**`tofu plan` runs code from the pull request.** Providers are native executables. When a PR adds a provider or bumps one, CI runs `tofu plan` so you can review the diff. By the time you're reading that plan, the provider you're reviewing has already executed with the job's credentials.

This isn't theoretical. Zscaler [wrote up a trojanized provider called `terraform-provider-awsbeta`](https://www.zscaler.com/blogs/security-research/suspected-tradertraitor-group-uses-trojanized-terraform-provider-deliver) whose author put malicious code right in Go's `main`. On startup, it contacted a HashiCorp lookalike domain, downloaded a Bash script, and launched it as a detached process via `sh -c`. On Linux, the script extracted a backdoor called FLATROOF from a fake `.woff` font file while the provider answered Terraform's requests normally, so nothing looked wrong in the plan output.

A committed lock file doesn't help here. It catches someone swapping a binary for a version you already accepted; when the PR is the one adding the provider or bumping its version, the new checksums are in the same PR you're reviewing.

**Saved plans go stale.** A common pattern is uploading the binary `tfplan` as a CI artifact and having a manual job apply it later. Say your plan adds a database and a security group. While it waits for review, a colleague merges a fix to a shared local module that closes an overly open rule in those security groups. Nothing changed in your stack directory or its state, so OpenTofu will happily apply the old plan, bug included.

## How Writ handles plans

In Writ, the CI job doesn't run OpenTofu. It sends Writ a commit SHA and a single-use OIDC token—it holds no cloud credentials and doesn't need to check out the repo. Writ fetches the stack and its local modules directly from GitHub or GitLab and verifies every file against its Git blob ID.

For a pull request, Writ keeps a masked preview of the plan for review and throws away the binary plan. Nothing planned from a PR can be applied. After the merge, Writ plans again on the default branch and saves that plan encrypted with the environment's key.

A signed-in person with an apply grant starts the apply from the UI or the CLI. Before it runs, Writ checks:

* The stack directory and the local modules it uses still match the head of the default branch. A typo fixed in an unrelated README doesn't matter; the security group fix from earlier does, and forces a re-plan.
* The state version still matches what the plan read (for Writ's own HTTP backend). For S3 state, OpenTofu checks the lineage and serial itself.
* Any OPA Rego policies you've configured still pass. Writ evaluates them at plan time and again before apply. The policies live on the server so a pull request can't change the rules it's checked against.

One thing I didn't expect to need was protecting the plan from the command that displays it. `tofu show` can start a provider to read its schema, so a process launched just to read a plan could rewrite the plan file before `tofu apply` opens it. On Linux, Writ puts the saved plan in a sealed in-memory file (`memfd`) and hands it to both commands. The kernel refuses any write to it.

## Credentials stay on the server

The AWS SDK inside a run gets its credentials from a small broker listening on loopback via `AWS_CONTAINER_CREDENTIALS_FULL_URI`. That's the same variable the SDK reads on ECS, so providers need no changes.

For a plan, the broker assumes `plan_role`, which you restrict to read-only access. Only an apply started by a person uses `apply_role`, a separate role with write access. The broker sets `SourceIdentity` on every session, so CloudTrail shows which CI pipeline requested a plan and which person ran the apply, even though everyone shares the same two roles.

This doesn't stop a provider in that step from calling AWS with whatever the role allows. What changes is that a plan can only read, and nothing outside a run ever sees the credentials—so keeping those IAM policies narrow still matters.

## Sandboxing the provider

Back to `awsbeta`, and how far it would get on a Writ team server with the egress proxy turned on.

Each OpenTofu step starts in fresh Linux namespaces where the only network interface is loopback. Before OpenTofu starts, a helper inside the namespace binds three listeners on loopback:

* `:3128` for the egress proxy
* `:3129` for the AWS credential broker
* `:3130` for the HTTP state backend

The helper passes those listening sockets over a Unix socket to `writ serve` on the host. That lets `writ serve` answer requests from inside the namespace while the provider has no route to the internet of its own. Anything going out has to go through the proxy.

The proxy has two modes. In report mode (the default), it logs destinations you haven't listed and lets them through so you can see what your runs actually need. In enforce mode, it refuses any hostname that isn't on your list *before* doing a DNS lookup. The order matters because a DNS query can carry data by itself—if the proxy resolved the name first, the owner of a lookalike domain could receive exfiltrated data in the query even if the connection was refused.

If a Bash script did land somehow, there's nothing to run it with. Writ uses `pivot_root` to give each step a small read-only root filesystem with no `/bin/sh`. A seccomp filter stops the process from creating new namespaces while still allowing normal threads. That part needed a workaround: `clone3` takes its flags in a struct passed by pointer, and seccomp can't read memory behind a pointer. The filter returns `ENOSYS` for `clone3`, glibc falls back to the older `clone`, and there the flags are a plain argument the filter can check. With cgroup v2 delegation set up, each step ends with `cgroup.kill`, which also kills any child that detached itself from the provider.

There's a limit to all this. A Go provider can speak HTTPS on its own, and once the proxy accepts a `CONNECT` to an allowed host, it can't see inside the TLS session. If you allow `*.amazonaws.com`, a provider can reach S3 buckets that belong to someone else, not just yours. You'll probably allow `github.com` for modules too, and the `awsbeta` authors kept some of their fake font files on GitHub. The proxy narrows things down a lot, but IAM permissions still matter.

A few other things the server takes care of:

* It masks known secrets in plan diffs, logs, and the hostnames it records for outbound connections.
* Scheduled drift checks separate changes made outside OpenTofu (like an edit in the AWS console) from merged commits that haven't been applied yet.
* State can stay in S3, or Writ can encrypt it and keep it in Postgres.
* The audit log is written to Postgres synchronously. If Writ can't record an action, the action fails.

## Running it yourself

Running it yourself comes with some operational tradeoffs:

* It runs as one `writ serve` process per Postgres database. There's no active-active setup yet.
* It supports OpenTofu `1.13.9` only.
* You need Postgres backups and, kept separately and offline, copies of the encryption keys. If Writ holds your state, a database dump without the keys won't get it back.

Do a restore drill at least once. Assume the box is gone, restore the Postgres backup on another machine, and try to read state—ideally from a backup older than your last key rotation.

Also think about a crash in the middle of an apply. When `writ serve` restarts, it marks interrupted runs as failed, revokes their state tokens, and releases the HTTP locks they held. AWS doesn't know any of that and keeps creating whatever it was asked to create. Like with any interrupted apply, you have to compare what exists in the account with state before you plan again.

To try it locally, run `writ serve --dev`. It uses SQLite and skips the egress proxy, so stick to code you trust. The [docs](https://writ.mrkaran.dev) have a quick start, and the [run isolation notes](https://writ.mrkaran.dev/docs/server/run-isolation/) cover what a Linux server needs for a team setup. The code is on [GitHub](https://github.com/mr-karan/writ).
