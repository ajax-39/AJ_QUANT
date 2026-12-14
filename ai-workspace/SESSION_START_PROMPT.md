# Orderbook-main — Copy-Paste Prompt for Every New AI Chat

> Copy and paste this at the start of any new chat when continuing work on `Orderbook-main`.

---

## Standard Session Start Prompt

```text
Read `Orderbook-main/ai-workspace/` in this order:
1. `00_CONTEXT.md` — project origin, vision, architecture, rules
2. `PROGRESS.md` — what is done, what is next, open questions
3. `CODEBASE_MAP.md` — what every key file does and what is safe to modify

Project path: y:\Project\AJAX\Orderbook-main\
Reference project (fully working multi-engine dashboard): y:\Project\Open Sorce Dashboard\AJAX_QUANT\

Current state:
- Upstox is the default live data provider (auto-detected via .cache/credentials/upstox.json)
- Fallback: Yahoo Finance when Upstox credentials absent
- App runs on http://localhost:5173 via `npm start`
- npm test: 33 test files, all passing

Now I want to: [DESCRIBE YOUR GOAL HERE]

Follow: questions → approach → code. Ask design questions first.
```

---

## Prompt Variant — Adding a New Ranking Engine

```text
Read `Orderbook-main/ai-workspace/` (00_CONTEXT.md, PROGRESS.md, CODEBASE_MAP.md).
Also read `AJAX_QUANT/ai-workspace/ONBOARDING_NEW_PROJECT_PLAYBOOK.md` for the step-by-step SOP.

I want to add the `<ENGINE_NAME>` ranking engine from `<SOURCE_FOLDER>` into Orderbook-main:
- Include ONLY its F&O stock ranking / board feature.
- Keep 100% of its core calculation math untouched (verify SHA256 exact match).
- Wire it to the already-running UpstoxLiveFeed in MarketService — zero new Upstox API calls.
- Add a new API endpoint `/api/<engine-slug>/board` and a minimal board UI.

Follow: questions → approach → code.
```

---

## Quick Reference — Key Facts

| Fact | Value |
| :--- | :--- |
| **App URL** | `http://localhost:5173` |
| **Start command** | `npm start` (or `start.cmd` on Windows) |
| **Test command** | `npm test` |
| **Dev mode (hot reload)** | `npm run dev` |
| **Upstox credentials** | `.cache/credentials/upstox.json` (gitignored ✅) |
| **Core engine (never alter)** | `public/assets/engine.js`, `server/board-worker.mjs` |
| **Add new API routes** | `server/utility-api.mjs` |
| **Provider switching UI** | Settings → Data providers (in running app) |
| **Reference project** | `y:\Project\Open Sorce Dashboard\AJAX_QUANT\` |
