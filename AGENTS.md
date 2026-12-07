# Agent entry point

This repository uses `agentctl` for work planning, context retrieval, verification and task state. Pi loads this file on startup.

## Task workflow

1. Claim and load the next task: `agentctl task claim next && agentctl task getcontext`.
2. For a specific task: `agentctl task claim 1 && agentctl task getcontext 1`.
3. When resuming, run `agentctl task getcontext` without claiming again.
4. Implement the requirements, run targeted tests as needed, then run `agentctl task complete`. Completion runs all registered gates and marks the task `implemented` only if they pass. Independent review and acceptance remain separate.
5. Record important discoveries with `agentctl task notes add "text"`.

If an orchestrator has already claimed the task and supplied its context, do not claim another task or complete it independently unless instructed.

## Context and discovery

Use `agentctl` instead of manually searching planning documents. Retrieve progressively:

- Discover: `agentctl work list --fields id,title,status,summary --json`.
- Check blockers: `agentctl work blockers --json`.
- Find knowledge: `agentctl knowledge search "topic" --fields id,summary,excerpt --limit 10 --json`.
- Investigate: `agentctl work search '/token|usage/i' --ids 1,2 --group-by none --limit 20 --json`.

Prefer batched retrieval, field projections and scoped searches with explicit limits. Retrieve full bodies with `show ID --body` only when necessary. Provide concise summaries with `--summary` when creating records.

Project context is declared in `.agentctl/project.yaml`; optional paths are references only. Use command-specific `--help` for additional options.

## Verification

Use `agentctl verify` for all gates, `agentctl verify list` to inspect them, or `agentctl verify NAME` for one. Output is failure-focused; use `--verbose` only when full logs are needed.

Add missing gates with `agentctl verify add NAME -- COMMAND`. Never remove or weaken existing gates merely to pass verification.

For model testing, use llama-cpp with `$HOME/ai-models/Qwen3-4B-Q4_K_M.gguf`. Keep the configured context size below 37,000 tokens to avoid exhausting memory.

## Commit messages

Lorebound follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/). Use `type(scope): description` for commit subjects, including squash commits. The scope is optional.

- Use `feat` for new features and `fix` for bug fixes. Other common types include `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `style`, and `chore`.
- Mark a breaking change with `!` before the colon (for example, `feat(api)!: require a profile ID`) or a `BREAKING CHANGE: <description>` footer.

The GitHub Actions release workflow calculates versions using `.release-it.json` and `scripts/release-version.sh`. Commit-based version recommendations are supported by the optional [`@release-it/conventional-changelog` plugin](https://github.com/release-it/conventional-changelog).

## Repository conventions

- Use `scripts/` for executable build, launch and verification helpers. `scripts/verify-host.sh` runs host request checks and invokes the browser suite.
- Put frontend unit tests in `frontend/tests/unit/`, organised by the source module whose public behaviour they exercise.
- Put browser integration tests in `frontend/tests/integration/`. Keep shared fixtures in `frontend/tests/integration/support/` and feature-specific fixtures beside their tests.

Never silently modify accepted requirements, decisions or verification policy merely to pass a task. Never commit credentials or `.agentctl/runtime/`. Parallel worktrees require a shared coordinator.
