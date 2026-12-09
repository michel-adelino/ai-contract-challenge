# Implementation Plan — First Contract in 10 Minutes

> **Goal:** Take Renee Castillo (Operations Manager at Northgate Builders, Inc.) from her folder of existing Word subcontracts (`docs/`) to a verified, ready-to-send Bayside Concrete `.docx` subcontract in ~10 minutes, while protecting approved legal language (Priya) and surfacing deviations from standard terms (Marcus).
>
> **Time budget:** ~6 hours total (strict TDD: tests written before implementation in every milestone).

---

## 1. Locked Architectural Decisions

1. **Deterministic template discovery (no AI):**
   - Compare the uploaded `.docx` files directly in code across body paragraphs, tables, headers, and footers.
   - Text identical in all documents is **locked legal language**.
   - Text that varies in at least one document (`uniqueValues.size > 1`) is a **variable slot**.
   - Repeated occurrences of the same underlying value (exact, ALL CAPS, dual date formats, currency figures + words) are grouped deterministically into logical field candidates with explicit code-driven transforms.
2. **Gemini used in exactly two places (via `@google/genai`, structured JSON output):**
   - **Step A — Field labelling:** Map each discovered variable slot to an entry in `catalog.json`, or propose a new custom field when none fits (e.g., `effective_date`, `retainage_percent`).
   - **Step B — Deal extraction:** Extract deal values from pasted unstructured text (e.g., email/brief notes), returning an **exact verbatim quote** from the source text for every extracted value (verified programmatically via substring check).
   - Every AI suggestion requires explicit human confirmation before use.
   - **Graceful fallback:** When `GEMINI_API_KEY` is not set, AI endpoints report `aiEnabled: false` and the UI seamlessly falls back to manual field labelling and a plain form.
3. **100% deterministic contract assembly (code only, never LLM):**
   - Every string written into the output `.docx` is formatted by pure TypeScript functions:
     - Currency formatting (`$638,000.00`) and English amount in words (`Six Hundred Thirty-Eight Thousand and 00/100 Dollars`).
     - Dual date formatting: long US form in preamble (`July 13, 2026`) and `MM/DD/YYYY` in the signature table (`07/13/2026`).
     - ALL CAPS transform for the subcontractor name in the signature block (`BAYSIDE CONCRETE CO.`), normal casing elsewhere (preamble, Art. 7.1, footer).
     - Retainage formatting (`five percent (5%)` / `ten percent (10%)`).
     - Notice contact in Article 7.1 bound to the signer name.
   - **Legal integrity guarantee:** After generating the `.docx`, an automated verifier re-reads the output file and asserts that 100% of locked legal text matches the template character-for-character (covered by unit and integration tests).
4. **Application architecture:**
   - Monorepo with npm workspaces:
     - `packages/shared/` — Zod schemas, shared TypeScript types, deterministic formatters.
     - `packages/backend/` — Node 22 + TypeScript + Express (or Fastify) + `@superdoc/sdk` + Vitest. No database, no auth (in-memory session store).
     - `packages/frontend/` — Vue 3 + TypeScript + Vite + Vitest.
   - Single `npm run dev` from the repo root starts both backend and frontend concurrently.
   - SuperDoc MCP server is **dev-only** (for inspecting `.docx` files during development) and is not part of the runtime app.

```mermaid
flowchart LR
  subgraph frontend [Frontend: Vue 3 + TS]
    S1["1. Upload & Compare"]
    S2["2. Confirm Labels"]
    S3["3. Fill Deal + Paste Notes"]
    S4["4. Deviation Review & Export"]
    S1 --> S2 --> S3 --> S4
  end

  subgraph backend [Backend API: Node + TS]
    Diff["Deterministic Multi-Doc Diff"]
    SuperDoc["SuperDoc Node SDK (+ OOXML Header/Footer)"]
    Format["Deterministic Formatters & Integrity Check"]
    Gemini["Gemini Adapter (Optional: Label & Extract)"]
  end

  S1 -->|POST /templates/analyze| Diff
  S2 -->|POST /templates/:id/label| Gemini
  S2 -->|PUT /templates/:id/confirm| Diff
  S3 -->|POST /templates/:id/extract| Gemini
  S4 -->|POST /templates/:id/generate| Format
  Format --> SuperDoc
  SuperDoc -->|Verified .docx| S4
```

---

## 2. Milestones & Acceptance Criteria (~6 Hours Total)

### Milestone 0 — Repo Scaffold & SuperDoc Header/Footer Spike (~45 min)
**Purpose:** De-risk `@superdoc/sdk` before writing application code, specifically proving whether it can read and edit `word/header1.xml` and `word/footer1.xml` using story targeting (`storyType: "headerFooterPart"`).

**Tasks:**
- Initialize root `package.json` (npm workspaces: `packages/shared`, `packages/backend`, `packages/frontend`), TypeScript config, Vitest, and a single `npm run dev` script (`concurrently`).
- Write a failing spike test in `packages/backend/src/docx/__tests__/superdoc-spike.test.ts` that opens `docs/subcontract-palmetto-drywall.docx` with `@superdoc/sdk`, tests reading and replacing text in body, Table 1, Table 2, and headers/footers via `storyType: "headerFooterPart"`, saves to a temp file, and verifies the resulting `.docx` XML.
- Lock in the document adapter design based on spike outcome:
  - **Path A (preferred):** `@superdoc/sdk` handles body, tables, headers, and footers end-to-end (including `storyType: "headerFooterPart"`).
  - **Path B (approved fallback ONLY if Path A fails):** `@superdoc/sdk` handles body and tables; a strictly-scoped OOXML helper (`jszip`) handles `word/header*.xml` and `word/footer*.xml` while preserving `<w:rPr>`, `<w:tab/>`, and `PAGE`/`NUMPAGES` fields. Document the exact failure reason in `PRODUCT.md`.

**Acceptance criteria:**
- `npm run dev` starts both backend (`/api/health`) and frontend (Vite dev server) with one command.
- `npm test` runs Vitest across workspaces.
- Spike test passes and proves we can reliably read and update body, tables, header, and footer in `docs/*.docx` without corrupting XML, formatting, or page fields.

---

### Milestone 1 — Deterministic Multi-Doc Diff & Slot Grouping Engine (~1h 15m)
**Purpose:** Extract locked legal text and variable fields purely by comparing the uploaded `.docx` documents, with zero AI.

**TDD first (`packages/backend/src/diff/__tests__/`):**
- Unit tests for token-level multi-string alignment across 2 and 3 inputs (including the case where 2 of 3 docs match and only 1 differs — e.g., Riverside vs Lakewood project info, and `10%` vs `5%` retainage).
- Unit tests for grouping repeated occurrences and inferring transforms:
  - Normal vs ALL CAPS (`Palmetto Drywall & Framing Co.` vs `PALMETTO DRYWALL & FRAMING CO.`).
  - Long US date vs `MM/DD/YYYY` (`May 11, 2026` vs `05/11/2026`).
  - Currency figures vs amount in words (`$412,750.00` vs `Four Hundred Twelve Thousand Seven Hundred Fifty and 00/100 Dollars`).
  - Retainage phrase (`five percent (5%)` vs `ten percent (10%)`).
- Integration test running the engine on all three files in `docs/`:
  - Asserts exact count and locations of variable slots across body, Table 1, Table 2, header, and footer.
  - Asserts Northgate contractor details and Articles 1.2, 3.2, 4.2, 5.1, 6.1, 8.1 are classified as locked legal text.
  - Asserts **no majority baseline** is computed; instead, captures per-project history (latest contract on the same project, ordered by effective date) and reference retainage values grouped by "this project" vs "other projects" (reference only, never a default).

**Acceptance criteria:**
- All tests pass against the real files in `docs/`.
- Zero LLM calls anywhere in the diff/discovery pipeline.
- Produces a deterministic `TemplateAnalysis` object matching shared Zod schemas.

---

### Milestone 2 — Deterministic Formatters, `.docx` Generation & Legal Integrity Verifier (~1h 15m)
**Purpose:** Build the code-only document generator and the automated legal-text verification guard.

**TDD first (`packages/shared/src/formatters/__tests__/` & `packages/backend/src/docx/__tests__/`):**
- Unit tests for pure formatters:
  - `numberToUsdWords(638000)` -> `"Six Hundred Thirty-Eight Thousand and 00/100 Dollars"` (plus edge cases: cents, millions, hyphens like `Nine Hundred Fifty-Six Thousand Two Hundred`).
  - `formatCurrencyUsd(638000)` -> `"$638,000.00"`.
  - `formatDateLong("2026-07-13")` -> `"July 13, 2026"` and `formatDateShort("2026-07-13")` -> `"07/13/2026"`.
  - `formatPercentWithWords(5)` -> `"five percent (5%)"`, `formatPercentWithWords(10)` -> `"ten percent (10%)"`.
  - `toUpperCaseName("Bayside Concrete Co.")` -> `"BAYSIDE CONCRETE CO."`.
- Integration tests for contract generation:
  - Round-trip test: generate a contract using Palmetto Drywall's values against a Gulfstream base template and verify every slot (body, Table 1, Table 2, header, footer) matches Palmetto Drywall's values.
  - **Fixed-text integrity test:** re-read generated `.docx`, mask out only variable slot spans, and assert **100% character-for-character equality** of all locked legal text against the template.
  - Deviation detector test: compares entered values against the **last contract on the same project** (e.g., Palmetto Drywall for Lakewood Elementary School Addition) and surfaces reference retainage values from this project (`5%`) and other projects (`10%`) without auto-defaulting retainage.
  - Date validation test: emits a validation warning when `start_date < effective_date`.
  - Bayside Concrete generation test: produces a valid `.docx` using the UI-entered Bayside values (`NB-2026-047-SC-006`, `5%` retainage, scope `"Concrete"`, brief's scope text with no invented drawing references, effective date before July 13, 2026), passing the legal integrity check and containing zero leftover strings from Gulfstream/Palmetto/Summit Ridge.

**Acceptance criteria:**
- All formatter, round-trip, deviation, and fixed-text integrity tests pass.
- Generated `.docx` opens cleanly via SuperDoc SDK and preserves styles, tables, tabs, and `PAGE`/`NUMPAGES` fields.

---

### Milestone 3 — Gemini AI Adapters (Label + Extract) & Backend REST API (~1h)
**Purpose:** Wire the REST API with Zod validation and add the two strictly bounded Gemini capabilities with graceful no-key fallback.

**TDD first (`packages/backend/src/ai/__tests__/` & `packages/backend/src/api/__tests__/`):**
- Mocked Gemini client tests for **AI Step 1 (Labelling)**:
  - Maps known slots to `catalog.json` codes (`selling_company_name`, `project_name`, `scope_amount`, etc.).
  - Proposes custom fields when no catalog entry fits (`effective_date`, `retainage_percent`) with `isCustom: true`, label, type, and rationale.
  - Rejects/sanitizes malformed LLM output via Zod schema validation.
- Mocked Gemini client tests for **AI Step 2 (Deal Extraction)**:
  - Extracts values from Bayside text and attaches an exact `quote` per value.
  - **Quote verifier test:** code checks that `sourceText.includes(quote)` for every returned field; any ungrounded quote is dropped/flagged rather than silently trusted.
  - Reports missing required fields explicitly.
- Fallback tests: with `GEMINI_API_KEY` unset, `/api/health` returns `aiEnabled: false`, AI endpoints return deterministic fallback responses (`aiEnabled: false`) without errors, and the entire manual flow works end-to-end via Supertest.
- API integration tests covering every endpoint (upload -> confirm -> generate -> download).

**Acceptance criteria:**
- All API and AI adapter tests pass both with mocked Gemini and with `GEMINI_API_KEY` unset.
- Strict Zod request/response validation on every endpoint.

---

### Milestone 4 — Vue 3 Frontend Workflow (Renee's 10-Minute Experience) (~1h 30m)
**Purpose:** Build a clean, non-technical, confidence-inspiring 4-step UI in Vue 3 + TypeScript tailored to Renee, Marcus, and Priya.

**TDD first (`packages/frontend/src/__tests__/`):**
- Component/store tests (Vitest + Vue Test Utils) for:
  - Upload step (file selection + 1-click "Load Northgate sample contracts" helper).
  - Confirm Labels step: displays AI badges when enabled, manual catalog dropdown + custom field creation when `aiEnabled: false`, and requires explicit confirmation before locking the template.
  - Fill Deal step: paste-notes extraction with inline verbatim quote chips, missing-field checklist (highlighting the 5 Bayside gaps), project-match reuse banner ("Inferred from Palmetto Drywall — confirm"), and live preview of derived fields (amount in words, ALL CAPS signature, dual dates).
  - Review & Export step: **hybrid preview** — HTML differences panel (comparing against the last contract on the same project + retainage reference from this project vs other projects) + locked legal text verification badge (Priya's guarantee) + **read-only SuperDoc browser viewer** for the generated `.docx` (time-boxed at 45 min, falling back to structured HTML preview if blocked) + `.docx` download button.

**Acceptance criteria:**
- Complete flow from uploading `docs/*.docx` to downloading the verified Bayside Concrete `.docx` works smoothly in the browser both with and without `GEMINI_API_KEY`.
- Zero jargon ("merge field", "template variable") exposed in primary UI copy — plain language ("Blanks found", "Locked legal text", "Differs from usual terms").

---

### Milestone 5 — Deliverables, End-to-End Verification & Docs (~30 min)
**Purpose:** Produce all required challenge artifacts and verify everything cleanly from a fresh start.

**Tasks:**
- Generate the final Bayside Concrete `.docx` contract through the prototype and inspect it via SuperDoc MCP + XML check (verifying zero leftover strings from the 3 sample docs, header/footer updated, locked text identical).
- Write `README.md` (single `npm run dev` command, env vars, test command, architecture summary).
- Write `PRODUCT.md` (1–2 pages covering problem & personas, screen-by-screen flow, what was not built and why, AI boundaries & human control, risks & success metrics, and SuperDoc header/footer findings).
- Verify `ai-history/` export instructions and ensure all tests pass (`npm test`).

**Acceptance criteria:**
- `npm install && npm run dev` works from a clean clone.
- `npm test` is 100% green.
- All deliverables listed in `BRIEF.md` are present and verified.

---

### Milestone 6 — Optional Stretch (Post-6h / If Time Remains)
- **OpenAPI 3.1 docs from Zod schemas:** Add `@asteasolutions/zod-to-openapi` (or `fastify-type-provider-zod` + `@fastify/swagger`) serving `/api/openapi.json` and Swagger UI at `/api/docs`.
- **Vercel deployment:** Deploy Vue 3 static frontend on Vercel and evaluate backend deployment (note native binary risk for `@superdoc/sdk` in serverless functions — see Section 5).

---

## 3. API Endpoints

All request and response payloads are defined once in `packages/shared/src/schemas.ts` using Zod.

| Method | Path | Purpose | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/health` | Service readiness & feature flags | — | `{ status: "ok", aiEnabled: boolean, superdocReady: boolean }` |
| `GET` | `/api/catalog` | Return known platform fields | — | `{ merge_fields: CatalogField[] }` (from `catalog.json`) |
| `POST` | `/api/templates/analyze` | Deterministic multi-doc diff (no AI) | `multipart/form-data` (`files[]`: 2+ `.docx`) OR JSON `{ useSampleDocs: true }` | `{ templateId, documents, lockedBlocks, fieldCandidates, baselineDefaults, projectPresets }` |
| `POST` | `/api/templates/:id/label` | **AI Step 1:** propose catalog labels & custom fields | `{}` (uses stored `fieldCandidates` + `catalog.json`) | `{ aiEnabled: boolean, suggestions: FieldLabelSuggestion[] }` |
| `PUT` | `/api/templates/:id/confirm` | User confirms labels, custom fields & standards | `{ fields: ConfirmedField[] }` | `{ templateId, confirmed: true, fields: ConfirmedField[] }` |
| `POST` | `/api/templates/:id/extract` | **AI Step 2:** extract deal values + verbatim quotes | `{ sourceText: string }` | `{ aiEnabled: boolean, extracted: ExtractedValue[], missingFieldCodes: string[], projectSuggestion?: ProjectPreset }` |
| `POST` | `/api/templates/:id/generate` | Deterministic `.docx` generation + integrity check | `{ values: Record<string, string \| number>, acknowledgedDeviations: string[] }` | `{ contractId, fileName, integrityCheck: { passed: boolean, lockedBlockCount: number, mismatches: [] }, deviations: Deviation[], updatedLocations: UpdatedLocation[], downloadUrl: string }` |
| `GET` | `/api/contracts/:id/download` | Download generated `.docx` | — | Binary `.docx` (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`) |
| `GET` | `/api/openapi.json` | *(Optional M6)* Generated OpenAPI 3.1 spec | — | OpenAPI JSON document |

---

## 4. What's Out of Scope

- **Authentication, user accounts, RBAC, and multi-tenancy** (explicitly not needed per `BRIEF.md`).
- **Persistent database / cloud object storage** (in-memory session Map on backend; ephemeral `.docx` buffers).
- **Real email delivery or e-signature workflow** ("ready to send" = verified, downloadable `.docx` + summary checklist).
- **AI editing or rewriting legal clauses** (explicitly forbidden by Priya and locked architectural decisions).
- **Arbitrary heterogeneous template merging** (e.g., comparing two completely unrelated contract structures — the diff engine assumes uploaded files are instances of the same underlying company template, and fails clearly with a helpful message if structural alignment fails).
- **Rich WYSIWYG Word editing inside the browser** (to keep scope inside 6h and prevent accidental edits to locked legal text; users fill structured fields and review a clean preview + downloadable `.docx`).
- **Tracked changes / redline negotiation loop** (out of scope for first-contract onboarding).

---

## 5. Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| **SuperDoc SDK cannot read or edit headers/footers** (observed in SuperDoc MCP: `headerFooters[].blocks` was empty despite text in `word/header1.xml` & `word/footer1.xml`) | **High** | Test immediately in **Milestone 0 spike**. If confirmed, use `@superdoc/sdk` for body & tables and a tiny, test-covered OOXML helper (`jszip`) scoped strictly to `word/header*.xml` and `word/footer*.xml` while preserving styles, tabs, and `PAGE`/`NUMPAGES` fields. Document clearly in `PRODUCT.md`. |
| **OOXML run splitting (`<w:r>` fragmentation)** breaking text replacement or formatting | **Medium** | Verified `docs/*.docx` XML has clean per-value runs, and `@superdoc/sdk` handles paragraph-level replacements safely. Still add tests asserting exact formatting preservation (bold/size/tabs) and zero leftover placeholder text. |
| **Token diff edge cases** (e.g., 2 of 3 docs share a project/retainage; punctuation adjacent to fields like commas/parentheses) | **Medium** | Treat any span with `uniqueValues.size > 1` as variable; tokenize preserving whitespace/punctuation boundaries so commas, parentheses, and `($...)` stay locked. Validate against all 3 files in `docs/` in Milestone 1 tests. |
| **LLM hallucinating values or quotes in Step B** | **Medium** | Require verbatim `quote` in Gemini's Zod schema and verify `sourceText.includes(quote)` in backend code; drop/flag ungrounded values; always require user confirmation before generation. |
| **Gemini API latency, quota, or missing key during live demo** | **Medium** | Graceful no-key fallback built as a first-class path; add timeout + clean error fallback to manual mode if Gemini fails at runtime. |
| **Vercel serverless incompatibility with `@superdoc/sdk` native CLI binary** (`@superdoc/sdk-linux-x64`) | **Low (M6 optional)** | Keep Vercel deployment in optional Milestone 6; if serverless bundling hits binary/size limits, deploy frontend on Vercel and run backend locally (or on a container host like Fly.io/Render). |
| **6-hour time box overrun** | **Medium** | Strict vertical milestones with TDD; Milestone 6 is explicitly optional; avoid over-engineering styling or browser WYSIWYG editor. |

---

## 6. Resolved Decisions (Answers to Open Questions)

1. **Bayside Concrete deliverable inputs & validation:**
   - All Bayside values are user inputs entered through the UI.
   - For the deliverable `.docx`, use: subcontract number `NB-2026-047-SC-006` (`SC-006`), `5%` retainage, scope title `"Concrete"`, the brief's exact scope text (`"concrete foundations and slab on grade"`) with **no invented drawing references**, and an effective date **before July 13, 2026** (e.g., `July 6, 2026`).
   - List all of these explicitly as assumptions in `PRODUCT.md`.
   - Add a **validation warning** whenever `start_date < effective_date`.
2. **Header/footer editing via SuperDoc story targeting first:**
   - Test `storyType: "headerFooterPart"` via `@superdoc/sdk` in Milestone 0 first.
   - The `jszip` OOXML fallback is approved **only if** SuperDoc story targeting fails, and the reason must be documented in `PRODUCT.md`.
3. **Hybrid preview on the Review & Export screen:**
   - HTML differences panel + Legal Integrity Badge, plus the **SuperDoc browser viewer in read-only mode** for the document preview.
   - Time-box SuperDoc browser viewer integration at **45 minutes**, with structured HTML preview as the fallback.
4. **Gemini default model & SDK (verified Dec 9, 2026):**
   - Checked the official Gemini API models/deprecations docs: `gemini-2.5-flash` is access-limited for new projects; the current stable GA Flash model is **`gemini-3.8-flash`** (with `gemini-3.5-flash-lite` as lightweight option).
   - Default to `gemini-3.8-flash`, configurable via `GEMINI_MODEL` env var, using `@google/genai` with `config: { responseMimeType: 'application/json', responseJsonSchema }` and strict Zod `.parse()` validation.
5. **Deviation comparison (no majority baseline):**
   - Do **not** compute a majority baseline.
   - Compare against the **last contract on the same project** (ordered by effective date).
   - For **retainage**, show values from this project (`5%`) and other projects (`10%`) as **reference only — never as a default**.
