# Live model tests

Build the current Lorebound checkout and install the Firefox browser for Playwright. Run from the repository root.

```sh
bash scripts/build.sh
npm --prefix frontend exec -- playwright install firefox
npm --prefix frontend run test:live:world
```

The suite starts one loopback `llama-server` with Qwen3 4B in CPU mode, an 8,192-token context, and thinking disabled. It defaults to `~/ai-models/Qwen3-4B-Q4_K_M.gguf` and `llama-server` on `PATH`. Set `LOREBOUND_QWEN_MODEL` or `LOREBOUND_LLAMA_SERVER` to override either path. Each case uses its own disposable Lorebound library and restarts that host before checking the saved world state.

The cases generate and explicitly accept a real continuation, then check for a new item in **Items** and a newly visited location on the map. On a checkout with the item commit and replay foundation alone, Story acceptance and restart can succeed while the world assertions fail. Keep those assertions active as the interpretation and UI work lands. The default unit and integration commands and GitHub Actions exclude this directory.

Run one case with the Node test runner from the repository root.

```sh
node --test --test-timeout=180000 --test-name-pattern='Brass Compass' frontend/tests/live/world.test.mjs
```
