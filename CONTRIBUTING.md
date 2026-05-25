# Contributing to Chirone

Thanks for your interest in contributing! Chirone is a font design playground
with a Svelte web UI embedded inside a Go binary.

## Local Setup

Chirone uses **Bun** for the frontend and **Go** for the collaboration server.
Tool versions are managed with **mise**.

```bash
# Install toolchain
mise install

# Install frontend dependencies
bun install

# Start the frontend dev server
bun run dev -- --open

# Start the Go collaboration server (optional, for realtime sync)
go run . --addr :8090 --data-dir ./data
```

With Task:

```bash
task install
task dev:web
task collab:server
```

## Development Commands

| Command                    | What it does                            |
| -------------------------- | --------------------------------------- |
| `bun run dev`              | Start Vite dev server                   |
| `bun run build`            | Build embedded web app                  |
| `bun run test`             | Run unit + integration tests            |
| `bun run test:unit`        | Run unit tests (vitest)                 |
| `bun run test:integration` | Run integration tests (Playwright)      |
| `bun run check`            | Type-check with svelte-check            |
| `bun run lint`             | Format check + ESLint                   |
| `bun run format`           | Format with Prettier                    |
| `go run .`                 | Start Go collaboration server           |
| `go build -o chirone .`    | Build standalone binary                 |
| `go test ./...`            | Run Go tests                            |
| `task ci`                  | Run full local CI (check + lint + test) |

## Branch and PR Workflow

1. Fork the repository.
2. Create a feature branch from `main`.
3. Make your changes.
4. Run `task ci` locally and fix any issues.
5. Commit using the commit style below.
6. Push and open a Pull Request against `main`.

Keep PRs focused — one concern per PR.

## Commit Style

This project uses [Conventional Commits](https://www.conventionalcommits.org/).

```
<type>(<scope>): <subject>

reason:
<why this change>

prompt:
<short intent>
```

Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`

The `reason` and `prompt` trailers are required. The subject must be
imperative, lowercase, and explain intent — not the diff.

## Proposing Larger Changes

For larger changes (new features, architectural shifts, API changes):

1. Open a **GitHub Discussion** (category: Ideas or RFC) first.
2. Describe the motivation, scope, and approach.
3. Get feedback before writing significant code.

This avoids wasted effort on changes that don't align with the project
direction.

## Code Style

- **Frontend**: Prettier + ESLint. Run `bun run format` before committing.
- **Go**: `gofmt` + `golangci-lint`. Standard Go conventions.

## Testing

All executable code should have tests. Run both suites before pushing:

```bash
bun run test
go test ./...
```

## Need Help?

Open a [GitHub Discussion](https://github.com/sssuperio/chirone/discussions)
in the Q&A category.
