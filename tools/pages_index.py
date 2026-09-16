#!/usr/bin/env python3
"""Build the index page for RealBeepMcJeep's GitHub Pages user site.

Discovers which repos have a live GitHub Pages site by probing the project
URLs directly (the /repos/{o}/{r}/pages API endpoint requires auth and 404s
for unauthenticated callers even when Pages is enabled), then renders a
single self-contained index.html.

Usage:
    python3 pages_index.py [--out PATH] [--user LOGIN]

Auth: optional. Repositories are enumerated through /users/{login}/repos, which
returns PUBLIC repositories only, token or not — private ones require /user/repos
and must never appear on a public portal. A token therefore only lifts the
anonymous 60 req/hr limit to 5,000. Probing public Pages URLs needs no auth.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://api.github.com"
TIMEOUT = 20


def _headers() -> dict[str, str]:
    h = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "pages-index-builder",
    }
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def get_json(url: str):
    req = urllib.request.Request(url, headers=_headers())
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.load(r)


def list_repos(user: str) -> list[dict]:
    repos: list[dict] = []
    page = 1
    while True:
        chunk = get_json(
            f"{API}/users/{user}/repos?per_page=100&page={page}&sort=pushed"
        )
        if not chunk:
            break
        repos.extend(chunk)
        if len(chunk) < 100:
            break
        page += 1
    return repos


def site_is_live(url: str) -> bool:
    """True when the Pages URL serves a real site (200, not the 'Site not found' stub)."""
    req = urllib.request.Request(url, headers={"User-Agent": "pages-index-builder"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            if r.status != 200:
                return False
            body = r.read(4096).decode("utf-8", "replace")
            return "There isn't a GitHub Pages site here" not in body
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError):
        return False


def rel_time(iso: str) -> str:
    try:
        when = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return ""
    days = (datetime.now(timezone.utc) - when).days
    if days < 1:
        return "today"
    if days == 1:
        return "yesterday"
    if days < 30:
        return f"{days} days ago"
    if days < 365:
        return f"{days // 30} months ago"
    years = days // 365
    return f"{years} year{'s' if years > 1 else ''} ago"


def esc(s: str) -> str:
    return (
        str(s)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{login} &middot; projects</title>
<style>
  :root {{
    --bg: #0d1117; --panel: #161b22; --border: #30363d;
    --text: #e6edf3; --dim: #8b949e; --accent: #58a6ff; --live: #3fb950;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; padding: 3rem 1.25rem 5rem; background: var(--bg); color: var(--text);
    font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  }}
  main {{ max-width: 46rem; margin: 0 auto; }}
  header {{ margin-bottom: 2.5rem; }}
  h1 {{ font-size: 1.6rem; margin: 0 0 .35rem; letter-spacing: -.02em; }}
  h1 .at {{ color: var(--dim); font-weight: 400; }}
  header p {{ margin: 0; color: var(--dim); font-size: .95rem; }}
  h2 {{
    font-size: .78rem; text-transform: uppercase; letter-spacing: .09em;
    color: var(--dim); font-weight: 600; margin: 2.25rem 0 .75rem;
  }}
  ul {{ list-style: none; margin: 0; padding: 0; }}
  li + li {{ margin-top: .6rem; }}
  a.card {{
    display: block; padding: .9rem 1.1rem; background: var(--panel);
    border: 1px solid var(--border); border-radius: 10px;
    text-decoration: none; color: inherit; transition: border-color .15s, transform .15s;
  }}
  a.card:hover {{ border-color: var(--accent); transform: translateX(2px); }}
  .row {{ display: flex; align-items: baseline; gap: .6rem; flex-wrap: wrap; }}
  .name {{ font-weight: 600; font-size: 1rem; }}
  .name .arrow {{ color: var(--accent); font-weight: 400; }}
  .badge {{
    font-size: .68rem; text-transform: uppercase; letter-spacing: .06em;
    padding: .15rem .45rem; border-radius: 999px;
    border: 1px solid currentColor; color: var(--live);
  }}
  .badge.fork {{ color: var(--dim); }}
  .home {{ color: var(--dim); font-size: .78rem; margin-left: auto; font-variant-numeric: tabular-nums; }}
  .desc {{ color: var(--dim); font-size: .9rem; margin-top: .25rem; }}
  .empty {{ color: var(--dim); font-size: .9rem; font-style: italic; }}
  footer {{ margin-top: 3rem; padding-top: 1.25rem; border-top: 1px solid var(--border); color: var(--dim); font-size: .8rem; }}
  footer a {{ color: var(--dim); }}
  @media (prefers-color-scheme: light) {{
    :root {{ --bg:#fff; --panel:#f6f8fa; --border:#d0d7de; --text:#1f2328; --dim:#656d76; --accent:#0969da; --live:#1a7f37; }}
  }}
</style>
</head>
<body>
<main>
  <header>
    <h1>{login}<span class="at"> / projects</span></h1>
    <p>{tagline}</p>
  </header>

  <h2>Live sites</h2>
  <ul>
{live_cards}
  </ul>

  <h2>Repositories</h2>
  <ul>
{repo_cards}
  </ul>

  <footer>
    <p>{count} repositories &middot; updated {built} &middot; <a href="https://github.com/{login}">github.com/{login}</a></p>
  </footer>
</main>
</body>
</html>
"""


def render(user: str, repos: list[dict], live: dict[str, str]) -> str:
    live_cards = []
    for repo in repos:
        url = live.get(repo["name"])
        if not url:
            continue
        desc = repo.get("description") or "No description."
        live_cards.append(
            f'    <li><a class="card" href="{esc(url)}">\n'
            f'      <div class="row"><span class="name">{esc(repo["name"])} '
            f'<span class="arrow">&rarr;</span></span>'
            f'<span class="badge">live</span></div>\n'
            f'      <div class="desc">{esc(desc)}</div>\n'
            f'    </a></li>'
        )
    if not live_cards:
        live_cards.append('    <li class="empty">No Pages sites published yet.</li>')

    repo_cards = []
    for repo in repos:
        badges = []
        if repo["name"] in live:
            badges.append('<span class="badge">site</span>')
        if repo.get("fork"):
            badges.append('<span class="badge fork">fork</span>')
        desc = repo.get("description") or "No description."
        pushed = rel_time(repo.get("pushed_at", ""))
        pushed_html = f'<span class="home">{esc(pushed)}</span>' if pushed else ""
        repo_cards.append(
            f'    <li><a class="card" href="{esc(repo["html_url"])}">\n'
            f'      <div class="row"><span class="name">{esc(repo["name"])}</span>'
            f'{"".join(badges)}{pushed_html}</div>\n'
            f'      <div class="desc">{esc(desc)}</div>\n'
            f'    </a></li>'
        )

    return TEMPLATE.format(
        login=esc(user),
        tagline="Assorted tools, scripts, and things I tinker with.",
        live_cards="\n".join(live_cards),
        repo_cards="\n".join(repo_cards),
        count=len(repos),
        built=datetime.now(timezone.utc).strftime("%b %d, %Y"),
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--user", default="RealBeepMcJeep")
    ap.add_argument("--out", default="index.html")
    args = ap.parse_args()

    repos = list_repos(args.user)
    # The user site repo (owner.github.io) IS the portal, not a project site: its
    # /<owner>.github.io/ path just redirects to the root, which would otherwise be
    # reported as a live project site.
    portal = f"{args.user}.github.io".lower()
    repos = [r for r in repos if r["name"].lower() != portal]
    print(f"{len(repos)} repositories for {args.user}", file=sys.stderr)

    live: dict[str, str] = {}
    base = f"https://{args.user.lower()}.github.io"
    for repo in repos:
        url = f"{base}/{repo['name']}/"
        if site_is_live(url):
            live[repo["name"]] = url
            print(f"  LIVE  {url}", file=sys.stderr)
        else:
            print(f"  --    {url}", file=sys.stderr)

    html = render(args.user, repos, live)
    out = Path(args.out)
    out.write_text(html, encoding="utf-8")
    print(f"wrote {out} ({len(html)} bytes, {len(live)} live site(s))", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
