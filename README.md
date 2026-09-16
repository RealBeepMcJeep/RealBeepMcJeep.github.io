# realbeepmcjeep.github.io

The GitHub Pages user site for [@RealBeepMcJeep](https://github.com/RealBeepMcJeep),
published at <https://realbeepmcjeep.github.io/>.

## What is served

- `index.html` — the portal: an index of every public repository, with the ones that
  actually publish a Pages site listed first and badged `live`.
- `.nojekyll` — disables Jekyll processing so files are served verbatim.

## Regenerating the index

`index.html` is **generated, not hand-written**. Everything on it is discoverable state —
which repositories exist, which serve a site, when each last changed — so a
hand-maintained page would go stale silently the first time a repository was added or a
site removed.

```bash
python3 tools/pages_index.py --out index.html
```

The generator:

1. walks `/users/<login>/repos` (public repositories only — a token cannot widen this,
   and private repositories must never appear on a public page);
2. probes each `https://<login>.github.io/<repo>/` URL and treats a site as live only on
   HTTP 200 whose body is not the `There isn't a GitHub Pages site here` stub — the
   `/repos/{owner}/{repo}/pages` API endpoint answers 404 anonymously even for
   repositories that publish a site, so it cannot answer this question without a token;
3. skips this repository, whose `/<login>.github.io/` path only redirects to the site
   root and would otherwise register as a phantom live site.

A `GITHUB_TOKEN` in the environment is optional and only raises the API rate limit from
60 to 5,000 requests per hour.

Repositories are ordered by most recent push, so the page reorders itself as work lands.

## Deployment

Pages serves `main` at the repository root (`build_type: legacy`), so a push to `main`
deploys automatically. There is no build step — `index.html` is committed.

Everything committed here is publicly fetchable, including `tools/pages_index.py`.
