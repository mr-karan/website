#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# ///
"""
Pick the GitHub projects worth showing and write them to content/projects/data.toml.

A project gets in when it is well starred or is being worked on now. Reads public repositories only,
through the gh command, which has to be logged in. Usually run as `make projects`.
"""

import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

USER = "mr-karan"
DATA = Path(__file__).resolve().parent.parent / "content" / "projects" / "data.toml"

# What gets in.
STARS = 50  # this many, however old the project is
COMMITS = 10  # or this many commits in the last year
SOME_STARS = 10  # or this many stars, and any commit in the last year
ALWAYS = {"awesome-investing"}  # archived, which rules a project out, but only doggo has more stars
NEVER = {"website"}  # this one

QUERY = """
query($user: String!, $since: GitTimestamp!, $cursor: String) {
  user(login: $user) {
    repositories(first: 50, after: $cursor, privacy: PUBLIC, ownerAffiliations: OWNER, isFork: false) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name description homepageUrl url isPrivate isArchived createdAt stargazerCount
        primaryLanguage { name }
        defaultBranchRef { target { ... on Commit { committedDate history(since: $since) { totalCount } } } }
      }
    }
  }
}
"""


def fetch(since: datetime) -> list[dict]:
    repos, cursor = [], None
    while True:
        args = ["gh", "api", "graphql", "-f", f"query={QUERY}", "-f", f"user={USER}", "-f", f"since={since:%Y-%m-%dT%H:%M:%SZ}"]
        if cursor:
            args += ["-f", f"cursor={cursor}"]
        answer = subprocess.run(args, check=True, capture_output=True, text=True).stdout
        page = json.loads(answer)["data"]["user"]["repositories"]
        repos += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            return [r for r in repos if not r["isPrivate"]]
        cursor = page["pageInfo"]["endCursor"]


def worth_showing(p: dict) -> bool:
    if p["name"] in NEVER or not p["description"]:
        return False
    if p["name"] in ALWAYS:
        return True
    if p["archived"]:
        return False
    return p["stars"] >= STARS or p["commits"] >= COMMITS or (p["stars"] >= SOME_STARS and p["commits"] > 0)


def tidy(text: str) -> str:
    """A GitHub description without its emoji, ending like a sentence."""
    text = re.sub(r":[a-z0-9_+-]+:(?=\s|$)|\d\ufe0f?\u20e3|[\U0001f000-\U0001faff\u2600-\u27bf\ufe0f\u200d]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text if not text or text[-1] in ".!?" else text + "."


def is_gone(url: str) -> bool:
    """True only for a missing page or a domain that no longer exists: a slow or wary server keeps its link."""
    # curl, because the Python that uv installs finds no certificates on NixOS.
    got = subprocess.run(["curl", "-sSL", "-m", "15", "-o", "/dev/null", "-w", "%{http_code}", "--url", url], capture_output=True, text=True)
    return got.returncode == 6 or got.stdout in ("404", "410")


def month(stamp: str) -> str:
    return datetime.fromisoformat(stamp).strftime("%b %Y")


def describe(repo: dict) -> dict:
    last = (repo["defaultBranchRef"] or {}).get("target") or {}
    return {
        "name": repo["name"],
        "description": tidy(repo["description"] or ""),
        "created": month(repo["createdAt"]),
        "updated": month(last.get("committedDate") or repo["createdAt"]),
        "commits": last.get("history", {}).get("totalCount", 0),
        "stars": repo["stargazerCount"],
        "language": (repo["primaryLanguage"] or {}).get("name"),
        "archived": repo["isArchived"],
        "homepage": (repo["homepageUrl"] or "").strip(),
        "github": repo["url"],
    }


def to_toml(p: dict) -> str:
    quote = lambda s: json.dumps(s, ensure_ascii=False)
    lines = ["[[project]]"]
    lines += [f"{key} = {quote(p[key])}" for key in ("name", "description", "created", "updated")]
    lines += [f"commits = {p['commits']}", f"stars = {p['stars']}"]
    if p["language"]:
        lines.append(f"language = {quote(p['language'])}")
    if p["archived"]:
        lines.append("archived = true")
    links = [("Homepage", p["homepage"])] * bool(p["homepage"]) + [("GitHub", p["github"])]
    lines += ["links = [", *(f"  {{ name = {quote(n)}, url = {quote(u)} }}," for n, u in links), "]"]
    return "\n".join(lines) + "\n"


def main() -> None:
    now = datetime.now(timezone.utc)
    repos = [describe(r) for r in fetch(now - timedelta(days=365))]
    picked = sorted(filter(worth_showing, repos), key=lambda p: (-p["stars"], -p["commits"], p["name"]))
    if not picked:
        sys.exit("No projects came back, so data.toml is left as it was.")
    for p in picked:
        if p["homepage"] and is_gone(p["homepage"]):
            print(f"{p['name']}: {p['homepage']} is gone, so its name links to GitHub", file=sys.stderr)
            p["homepage"] = ""
    head = (
        f"# {len(picked)} of {len(repos)} public repositories, written by `make projects` on {now:%Y-%m-%d}.\n"
        "# What gets in is decided at the top of scripts/fetch_all_github_projects.py.\n"
        "# commits counts the last twelve months, updated is the last commit.\n"
    )
    DATA.write_text("\n".join([head, *map(to_toml, picked)]))
    print(f"{len(picked)} of {len(repos)} projects written to {DATA.name}", file=sys.stderr)


if __name__ == "__main__":
    main()
