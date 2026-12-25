# jerks

A one-page Angular site at [jerks.mattjarrett.dev](https://jerks.mattjarrett.dev). It shows a live US map of the cities whose scanners probed the sites on a self-hosted Kubernetes cluster (k3s on Raspberry Pi).

The numbers come from [homelab-stats](https://github.com/cujarrett/homelab-stats), which nginx proxies at `/api/stats/`.

- **Namespace**: `jerks`. nginx proxies to `homelab-stats` in its own namespace.
- **nginx config**: the homelab `Spa` composition generates it. This repo ships none.
- **Angular instructions**: See [.github/instructions/angular.instructions.md](.github/instructions/angular.instructions.md)

### Key Files

| File | Purpose |
|------|---------|
| `Dockerfile` | Multi-stage build: Angular CLI, then the `base-nginx` image |
| `src/app/app.ts` | The page: the map opens on the last 30 days and the count settles in 2 to 3 seconds. The newest attacks then trickle in, and each one flashes its city |
| `src/app/us-map.ts` | Lower-48 outline and the projection that places a city on it |
| `src/app/stats.ts` | The one call to `/api/stats/attacks` |
| `proxy.live.json`, `proxy.local.json` | Dev-server proxies for `/api/stats/`. `npm start` uses the live one, `npm run start:local` the local one |

## Rules

- **Never run `git commit`, `git push`, or any git command that writes to or modifies repository history or remotes.** If a task requires committing or pushing, stop and tell the user to run the git command manually.
- **Never add a `Co-Authored-By` trailer or a "Generated with Claude Code" line** to commit messages or PR descriptions, including in suggested commit messages. Commits are authored by the user alone.
- **When debugging, always list every command used.** Show the command, what it does, and why, so the user can learn the debugging workflow. Do this inline as you debug.
- **Scrutinize every new piece of complexity.** Each new dependency, file, setting, hook or abstraction has to earn its place. Before adding one, ask whether you can skip it or reuse what's already here. If something feels too complex, say so.

### Pre-commit safety check

Before telling the user to commit, always run `/security-review`. It reviews the pending changes on the current branch for security issues. Once it confirms the changes are safe, offer the user a suggested commit message. Never run `git commit` yourself.

## Build & Run

```bash
# Install dependencies
npm install

# Serve locally with hot reload
npm start

# Format check, lint and unit tests
npm run ci

# Production build
npm run build

# Build & run Docker image locally
docker build -t jerks .
docker run -p 8080:80 jerks
```
