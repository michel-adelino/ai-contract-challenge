# AGENTS.md — Contracts Connected Prototype

## Stack
- **Monorepo:** npm workspaces (`@contract/shared`, `@contract/backend`, `@contract/frontend`), Node 22+, TypeScript.
- **Backend:** Express, Zod, `@superdoc/sdk` (`.docx` body, tables, headers, footers), optional `@google/genai` (`gemini-3.5-flash-lite`), OpenAPI 3.1 (`swagger-ui-express`).
- **Frontend:** Vue 3, Vite, plain CSS (no UI component libraries).
- **Testing:** Vitest (`@vue/test-utils`, `supertest`).

## Commands
- `npm install` — install all workspaces and platform `@superdoc/sdk-*` binary.
- `npm run dev` — start backend (`http://localhost:3001`) and frontend (`http://localhost:5173`) together.
- `npm test` — run all tests across `shared`, `backend`, and `frontend`.
- `npm run build` — typecheck all workspaces and build the frontend.
- `npm run generate:bayside` — generate `output/subcontract-bayside-concrete.docx`.

## Folder Layout
- `packages/shared/` — Zod schemas and deterministic pure formatters (USD words, dual dates, ALL CAPS, retainage).
- `packages/backend/` — Express API (`src/app.ts`), SuperDoc `.docx` service (`src/docx/`), deterministic diff engine (`src/diff/`), optional Gemini adapter (`src/ai/`), OpenAPI (`src/openapi.ts`).
- `packages/frontend/` — Vue 3 4-step workflow (`src/App.vue`, `src/api.ts`, `src/style.css`).
- `docs/` — Northgate sample `.docx` subcontracts and `bayside-template-mapping.json` (`catalog.json` is at the repo root).
- `output/` — Generated `.docx` deliverables.

## Rules
1. **Tests before code:** Write failing unit/integration tests first, then implement the minimal change to make them pass.
2. **Never change locked legal text:** Static legal paragraphs discovered across source `.docx` files are immutable; every generated `.docx` must pass the locked-text integrity check with 0 mismatches.
3. **Contract text is produced by code, never by the LLM:** All formatting (currency in words/figures, dual dates, ALL CAPS signatures, retainage clauses) and `.docx` writes are deterministic code.
4. **LLM output is always validated and confirmed by the user:** Validate all AI responses with Zod, verify extracted quotes verbatim against source text, and require explicit human review/confirmation before generating a contract. The app must work fully without `GEMINI_API_KEY`.
5. **Verify external claims with sources:** Any claim about an external API, model name, or library behavior must include the exact documentation URL actually read (or live API/CLI output verified in this session). Never guess model IDs or SDK signatures from memory.
