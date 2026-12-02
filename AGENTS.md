# Agent entry point

This repository uses `agentctl` for work planning and task state. Pi loads this file on startup.

1. Run `agentctl task claim next` to select by priority or `agentctl task claim STORY-0001` to claim that task directly; both return the claimed story metadata, not its prompt.
2. Run `agentctl task getcontext [STORY-0001]` to load the full task context after claiming or when resuming.
3. Implement and test, then run `agentctl task complete [STORY-0001]`. This marks work `implemented`, not verified or accepted.
4. Record task discoveries with `agentctl task notes add "text"` (or `task STORY-0001 notes add "text"`).
5. Run `agentctl verify` for all gates, `verify list` to inspect them, or `verify NAME` for one. Add missing gates with `verify add NAME -- COMMAND` without weakening existing ones. This is your testing entrypoint, this also must pass for task complete command to be allowed so rely on it.
6. Use `agentctl --help` for all commands, or `--json` for integration.
7. You can use llama-cpp to actually launch an AI model at `/~/ai-models/Qwen3-4B-Q4_K_M.gguf` to perform the testing. Keep the context size below 37000 tokens so that it doesn't fail due to lack of memory.

Use `agentctl work` and `agentctl knowledge` instead of manually finding planning documents. Project context is declared in `.agentctl/project.yaml`; optional paths are references only.

Never silently modify accepted requirements, decisions or verification policy merely to pass a task. Never commit credentials or `.agentctl/runtime/`. Parallel worktrees require a shared coordinator.

## Repository scripts and frontend tests

- Use `scripts/` for executable workflow helpers that build, launch, or verify the project. For example, `scripts/verify-host.sh` runs host request checks and invokes the browser suite.
- Put frontend unit tests in `frontend/tests/unit/` under the source module whose public behavior they exercise. Use the module name for the test file or group suites for a larger module in a directory named after it.
- Put browser integration tests in `frontend/tests/integration/`. Keep shared integration fixtures in `frontend/tests/integration/support/` and feature-specific fixtures beside the tests that use them.
