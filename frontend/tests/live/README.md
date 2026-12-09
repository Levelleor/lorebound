# Live model tests

Build the current Lorebound checkout and install the Firefox browser for Playwright. Run from the repository root.

```sh
bash scripts/build.sh
npm --prefix frontend exec -- playwright install firefox
npm --prefix frontend run test:live:world
```

The suite starts one loopback `llama-server` with Qwen3 4B in CPU mode, an 8,192-token context, and thinking disabled. It defaults to `~/ai-models/Qwen3-4B-Q4_K_M.gguf` and `llama-server` on `PATH`. Set `LOREBOUND_QWEN_MODEL` or `LOREBOUND_LLAMA_SERVER` to override either path. Each case uses its own disposable Lorebound library.

Firefox sends real narration and interpretation requests to Qwen. The cases check that a generated Brass Compass pickup and an authored handoff update one saved item. They check the holder after a host restart and after Undo, and exercise an authored pickup alongside incomplete actions and mentions. The default unit and integration commands and GitHub Actions exclude this directory.

The Items panel and map have separate live probes for their follow-up stories. Run `node --test --test-timeout=180000 frontend/tests/live/world-ui.test.mjs` when testing those features.

Run one case with the Node test runner from the repository root.

```sh
node --test --test-timeout=180000 --test-name-pattern='Brass Compass' frontend/tests/live/world.test.mjs
```
