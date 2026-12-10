# Obra Contract Challenge - Prototype

This prototype helps Renee Castillo (Operations Manager at Northgate Builders, Inc.) turn existing Word subcontracts into a verified, ready-to-send `.docx` subcontract for a new subcontractor without manually copying and editing old files in Word. It locks shared legal language, flags deviations against the last contract on the same project, and works with or without an AI API key.

## Requirements

- **Node.js:** v22+ (verified on Node `v22.9.0`, npm `11.5.1`)
- **Gemini API key:** Optional. If `GEMINI_API_KEY` is not set, the app runs in Manual Mode (catalog dropdowns + plain form).



## Quick start

```bash
npm install
npm run dev
```

This starts both services concurrently:

- **Frontend (Vue 3 + TypeScript):** `http://localhost:5173`
- **Backend API (Node + TypeScript):** `http://localhost:3001` (`GET /api/health`)
- **OpenAPI 3.1 docs (from Zod schemas):** `http://localhost:3001/api/docs` (`GET /api/openapi.json`)



## Try it as Renee

1. Open `http://localhost:5173`.
2. **Step 1 — Upload & Compare:** Click **Load Northgate sample contracts (3 files)** (or upload the three `.docx` files from `docs/`).
3. **Step 2 — Confirm Blanks:** Review the discovered variable blanks and locked legal clauses. If AI Assist is enabled, click **Suggest names with AI**; otherwise select catalog fields or enter custom field names (`effective_date`, `retainage_percent`). Click **Confirm & Lock Template**.
4. **Step 3 — Enter Deal Details:** Either click **Paste Bayside Concrete brief** + **Extract values with quotes** (when AI Assist is enabled) or fill in the form manually. If prompted with the Lakewood project match from `subcontract-palmetto-drywall.docx`, click **Reuse project number, address & owner**. Enter the remaining fields (subcontract number, effective date, retainage, scope title) and click **Generate & Check Contract**.
5. **Step 4 — Review & Download:** Check the Legal Integrity Verified banner, the comparison against `subcontract-palmetto-drywall.docx`, and the Header/Body/Footer preview, then click **Download** `subcontract-bayside-concrete.docx`.



## Reproduce the deliverable

The deliverable at `[output/subcontract-bayside-concrete.docx](output/subcontract-bayside-concrete.docx)` can be reproduced through the UI steps above or via the backend generator using these input values (see `[PRODUCT.md](PRODUCT.md#6-bayside-concrete-deliverable-assumptions)` for the full list of assumptions):

- `scope_name`: `Concrete`
- `effective_date`: `2026-07-06` (renders as `July 6, 2026` in preamble and `07/06/2026` in signature block)
- `selling_company_name`: `Bayside Concrete Co.` (renders as `BAYSIDE CONCRETE CO.` in signature block)
- `selling_company_issuing_office_address`: `5100 Gandy Blvd, Tampa, FL 33611`
- `selling_company_license_number`: `CGC1533310`
- `selling_company_default_signer_name`: `Luis Ferreira`
- `selling_company_default_signer_title`: `Owner`
- `project_name`: `Lakewood Elementary School Addition`
- `project_number`: `NB-2026-047`
- `project_location_address`: `8800 Lakewood Ranch Road, Sarasota, FL 34240`
- `project_owner_name`: `Coastal County School Board`
- `scope_contract_number`: `NB-2026-047-SC-006`
- `scope_description`: `Concrete foundations and slab on grade` (no invented drawing references)
- `scope_amount`: `638000` (renders as `Six Hundred Thirty-Eight Thousand and 00/100 Dollars` and `$638,000.00`)
- `project_estimated_start_date`: `2026-07-13`
- `project_estimated_end_date`: `2026-11-20`
- `retainage_percent`: `5` (renders as `five percent (5%)`)



## How it works

The backend compares the uploaded `.docx` files deterministically (no AI) across body paragraphs, tables, headers, and footers: text identical across all files is locked legal language, and text that varies becomes a grouped blank with a deterministic transform. Gemini is used only for two optional steps — suggesting field labels and extracting deal values with verbatim quotes verified by substring match — and every suggestion requires user confirmation. All text written into the output `.docx` (amount in words, dual date formats, ALL CAPS signature name, retainage wording) is produced by TypeScript code via `@superdoc/sdk`, and a post-generation integrity check verifies that 100% of locked legal text matches the template character-for-character. See `[PRODUCT.md](PRODUCT.md)` for full details.

## Project structure

- `packages/shared` — Shared Zod schemas, TypeScript types, and deterministic formatters (currency-to-words, dates, percentages, ALL CAPS).
- `packages/backend` — Express + TypeScript API, `@superdoc/sdk` reader/writer (including `storyType: "headerFooterPart"`), multi-doc diff engine, legal integrity verifier, optional Gemini adapter, and OpenAPI 3.1 generator.
- `packages/frontend` — Vue 3 + TypeScript + Vite 4-step UI.
- `docs/` — Three sample Northgate Word subcontracts used for discovery and tests.
- `output/` — Generated Bayside Concrete `.docx` deliverable.



## Tests

Run all workspace tests and typecheck/build:

```bash
npm test
npm run build
```

Test suites (23 tests total across 6 files):

- `packages/shared/src/formatters/__tests__/formatters.test.ts` (11 tests) — USD-to-words, currency formatting, date parsing/formatting, retainage wording, and transform dispatch.
- `packages/backend/src/docx/__tests__/superdoc-spike.test.ts` (1 test) — `@superdoc/sdk` read/write verification across body, tables, `word/header1.xml`, and `word/footer1.xml`.
- `packages/backend/src/diff/__tests__/diff-engine.test.ts` (4 tests) — Deterministic multi-string alignment, occurrence grouping, transforms, and project presets on `docs/*.docx`.
- `packages/backend/src/docx/__tests__/contract-generator.test.ts` (2 tests) — Bayside `.docx` generation, 100% locked-text integrity check, same-project deviation detection, and `start_date < effective_date` warning.
- `packages/backend/src/api/__tests__/api.test.ts` (4 tests) — Mocked Gemini labelling/extraction, quote verification, no-key fallback, OpenAPI endpoint, and full REST API flow.
- `packages/frontend/src/__tests__/App.test.ts` (1 test) — Manual-mode boot and Step 1 → Step 2 sample contract loading.



## Environment variables

The backend loads `.env` via `dotenv/config` from `packages/backend/.env` when started with `npm run dev` (because the backend workspace runs with `cwd = packages/backend`).


| Variable         | Required | Default            | Purpose                                                                                                 |
| ---------------- | -------- | ------------------ | ------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY` | Optional | *(empty)*          | Enables optional AI field labelling and pasted-notes extraction. If unset, the app runs in Manual Mode. |
| `GEMINI_MODEL`   | Optional | `gemini-3.5-flash-lite` | Gemini model ID used by `@google/genai`. Must be a model currently available in the Gemini API.         |
| `PORT`           | Optional | `3001`             | Port for the backend Express API.                                                                       |




## Troubleshooting

**`Embedded SuperDoc CLI binary is missing for this platform`**

`@superdoc/sdk` installs its native CLI binary via `optionalDependencies` (`@superdoc/sdk-linux-x64`, `@superdoc/sdk-linux-arm64`, `@superdoc/sdk-darwin-arm64`, `@superdoc/sdk-darwin-x64`, or `@superdoc/sdk-windows-x64`). All five platform packages are pinned in `package-lock.json`, so a normal `npm install` installs the right binary on Linux, macOS, and Windows.

This error occurs if optional dependencies were skipped (for example `npm install --omit=optional` or `npm config set omit optional`) or if an install was interrupted by low disk space (the binary is ~170 MB).

To fix it:
1. Ensure at least ~300 MB of free disk space (`df -h`).
2. Run `npm install --include=optional` from the repository root.
3. Verify the platform package is installed with `npm ls @superdoc/sdk` and restart `npm run dev`. On startup, the backend checks for the platform binary and logs a clear message if it is missing.

## Limitations and known issues

- **In-memory storage only:** Templates and generated `.docx` files are stored in memory and cleared on backend restart.
- **Same-template assumption:** The diff engine assumes uploaded `.docx` files share the same underlying document structure; comparing unrelated contract layouts is not supported.
- **HTML preview only on Step 4:** The Review & Download screen renders a structured Header/Body/Footer HTML preview alongside the `.docx` download; the read-only SuperDoc browser viewer was not embedded in this build.
- **Manual** `.env` **location:** Putting `.env` at the repository root does not automatically load into the backend workspace; place it in `packages/backend/.env` or export the variables in your shell.
- **Optional Vercel deployment not configured:** `@superdoc/sdk` wraps a platform-specific native CLI binary (`@superdoc/sdk-linux-x64`), so serverless deployment requires container hosting or extra bundling work.


## Licence note

SuperDoc (`@superdoc/sdk`) is licensed under **AGPLv3**.