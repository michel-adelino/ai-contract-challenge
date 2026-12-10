# First Contract in 10 Minutes: Contracts Connected take-home

This prototype helps Renee Castillo (Operations Manager at Northgate Builders, Inc.) turn existing Word subcontracts into a verified, ready-to-send `.docx` subcontract for a new subcontractor without manually copying and editing old files in Word. It locks shared legal wording, flags every value that differs from the last contract on the same project (highlighting retainage), and works with or without an AI API key.

## Requirements

- **Node.js:** v22+ (verified on Node `v22.9.0`, npm `11.5.1`)
- **Gemini API key:** Optional. If `GEMINI_API_KEY` is not set, the app displays **AI help: off** and runs cleanly in manual mode (standard blank dropdowns + plain form).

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
2. **Step 1 — Upload & Compare:** Drag and drop 2 or more `.docx` subcontracts onto **"Drag your past subcontracts here, or click to choose files"** and click **Compare** (or click the secondary **Load Northgate sample contracts** button below the drop area).
3. **Step 2 — Confirm Blanks:** Review the discovered blanks and locked legal wording. When **AI help: on** is active, click **Suggest names with AI**; otherwise pick from the standard blank dropdown or choose **Custom blank (name it yourself)** and enter a clear name. Click **Confirm & Lock Wording**.
4. **Step 3 — Enter Deal Details:** When **AI help: on** is active, you can click **Paste Bayside Concrete brief** and **Fill blanks from notes** (AI never overwrites fields you have already typed in, marks AI-filled fields with **Check this**, and clears the source chip when you edit a field). If prompted with the Lakewood project match from `subcontract-palmetto-drywall.docx`, click **Reuse project number, address & owner**. Fill in every remaining required blank (including retainage) and click **Create & Check Contract**.
5. **Step 4 — Review & Download:** Check the **Legal wording verified** banner, **Changes compared to your last contract on this project** (with any retainage change highlighted at the top), and **Contract preview (header, body & footer)**, then click **Download subcontract-bayside-concrete.docx**.

## Reproduce the deliverable

You can reproduce [output/subcontract-bayside-concrete.docx](output/subcontract-bayside-concrete.docx) either through the UI steps above or deterministically from the committed, human-reviewed mapping file [docs/bayside-template-mapping.json](docs/bayside-template-mapping.json) using:

```bash
npm run generate:bayside
```

This runs `packages/backend/src/scripts/generate-bayside.ts` against the three Northgate `.docx` contracts in `docs/` and the explicit field mapping and deal values in [docs/bayside-template-mapping.json](docs/bayside-template-mapping.json) (see [PRODUCT.md](PRODUCT.md#6-bayside-concrete-deliverable-assumptions) for the full list of assumptions):

- `scope_name`: `Concrete`
- `effective_date`: `2026-07-06` (renders as `July 6, 2026` in opening and `07/06/2026` in signature block)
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

1. **Deterministic structural comparison (no AI):** The backend checks that all uploaded `.docx` files share the exact same block structure across body paragraphs, tables, headers, and footers (returning HTTP `400` if layouts differ). Identical text is locked legal wording; varying text becomes grouped blanks with deterministic transforms.
2. **Bounded, validated AI assistance (optional):** Gemini (`@google/genai`) is used only for two optional steps, and every suggestion requires human confirmation:
   - **Labelling:** Suggestions are validated with Zod and filtered against the discovered `candidateId`s, `catalog.json` codes/types (when `isCustom` is `false`), and uniqueness (no duplicate codes).
   - **Deal extraction:** Extracted items must match a requested field code, parse for that field's type (`date`, `currency`, `percent`), and match what their verbatim source quote actually says (`sourceText.includes(quote)` plus parsed value agreement). In the UI, AI never overwrites user-typed values, marks AI-filled fields **Check this**, and clears the source chip on edit.
3. **Required-field enforcement:** Missing or blank required values (such as retainage) are blocked at three layers — Zod schema validation (`buildRequiredValuesSchema`, including date/currency/percent format checks), `generateContract()` (throws `MissingRequiredFieldsError` instead of leaving stale base-document text), and Step 3 UI (**Create & Check Contract** stays disabled until every required blank is filled).
4. **Deterministic `.docx` assembly & blocking integrity verification:** All output wording (amount in words/figures, dual date formats, ALL CAPS signature name, retainage wording) is produced by TypeScript code via `@superdoc/sdk` using exact context-anchored slot resolution with overlap detection (no `indexOf` fallback). After writing the `.docx`, the verifier checks exact block counts, pairs blocks by structural key `(region, ordinal, rowIndex, columnIndex, partPath, paragraphIndex)`, and compares every block character-for-character against the rebuilt expected text. If any mismatch is found, `POST /api/templates/:id/generate` deletes the temp file, stores no artifact, omits `downloadUrl`, and returns HTTP `422`.

See [PRODUCT.md](PRODUCT.md) for full product and architecture details.

## Project structure

- `packages/shared` — Shared Zod schemas, typed field validators, and deterministic formatters (currency-to-words, dates, percentages, ALL CAPS).
- `packages/backend` — Express + TypeScript API, `@superdoc/sdk` reader/writer (including `storyType: "headerFooterPart"`), multi-doc diff engine, exact legal integrity verifier, optional Gemini adapter, `generate-bayside.ts` script, and OpenAPI 3.1 generator.
- `packages/frontend` — Vue 3 + TypeScript + Vite 4-step UI.
- `docs/` — Three sample Northgate Word subcontracts and `bayside-template-mapping.json` (`catalog.json` is at the repo root).
- `output/` — Generated Bayside Concrete `.docx` deliverable.

## Tests

Run all workspace tests and typecheck/build:

```bash
npm test
npm run build
```

Test suites (**39 tests total across 6 files**):

- `packages/shared/src/formatters/__tests__/formatters.test.ts` (11 tests) — USD-to-words, currency formatting, date parsing/formatting, retainage wording, and transform dispatch.
- `packages/backend/src/docx/__tests__/superdoc-spike.test.ts` (3 tests) — `@superdoc/sdk` read/write across body, tables, `word/header1.xml`, and `word/footer1.xml`; platform binary startup check; and exact `resolveBlockEdits()` context matching and overlap rejection.
- `packages/backend/src/diff/__tests__/diff-engine.test.ts` (6 tests) — Deterministic multi-string alignment, `staticSegments.length === slots.length + 1` invariant, occurrence grouping, transforms, project presets, and `TemplateStructureMismatchError` on mismatched `.docx` layouts.
- `packages/backend/src/docx/__tests__/contract-generator.test.ts` (4 tests) — Bayside `.docx` generation, full same-project deviation listing with retainage highlighted, `start_date < effective_date` warning, blank retainage rejection, and exact rebuilt-text integrity verifier blind-spot tests.
- `packages/backend/src/api/__tests__/api.test.ts` (7 tests) — Mocked Gemini labelling/extraction validation (unknown IDs/codes, catalog type checks, duplicate codes, unparseable types, value-vs-quote checks), no-key fallback, rejection of `useSuggestedDefaults`, blank-field `400`, integrity-failure `422` blocking, OpenAPI endpoint, and full REST API flow.
- `packages/frontend/src/__tests__/App.test.ts` (8 tests) — `AI help: off`/`AI help: on` tooltip, drag-and-drop `.docx` filtering and keyboard activation, 4-step stepper navigation, recorded Gemini label fixture applied by candidate ID, required-field Create button gating, `422` integrity-failure error handling, and preserving user-typed fields / `"Check this"` chip clearing on edit.

## Environment variables

The backend loads `.env` via `dotenv/config` from `packages/backend/.env` when started with `npm run dev` (because the backend workspace runs with `cwd = packages/backend`).

| Variable         | Required | Default                 | Purpose                                                                                                     |
| ---------------- | -------- | ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY` | Optional | *(empty)*               | Enables optional AI field labelling and pasted-notes extraction. If unset, the app runs with `AI help: off`. |
| `GEMINI_MODEL`   | Optional | `gemini-3.5-flash-lite` | Gemini model ID used by `@google/genai`. Must be a model currently available in the Gemini API.             |
| `PORT`           | Optional | `3001`                  | Port for the backend Express API.                                                                           |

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
- **Same-template requirement:** The diff engine requires all uploaded `.docx` files to share the exact same block structure; comparing unrelated contract layouts returns HTTP `400`.
- **HTML preview only on Step 4:** The Review & Download screen renders a structured Header/Body/Footer HTML preview alongside the `.docx` download; the read-only SuperDoc browser viewer was not embedded in this build.
- **Manual `.env` location:** Putting `.env` at the repository root does not automatically load into the backend workspace; place it in `packages/backend/.env` or export the variables in your shell.
- **Optional Vercel deployment not configured:** `@superdoc/sdk` wraps a platform-specific native CLI binary (`@superdoc/sdk-linux-x64`), so serverless deployment requires container hosting or extra bundling work.
- **Deferred review items:**
  - Long paragraphs where >65% of text varies across uploaded contracts (`>80` chars, `>=3` slots) collapse to a single whole-paragraph slot in `diff-engine.ts` to avoid leaking stray punctuation from free-form scope descriptions.
  - `ConfirmTemplateRequestSchema` does not yet reject manually entered duplicate custom field codes on Step 2 (AI-suggested duplicate codes are rejected).
  - `ai-history/` directory exists at the repo root and is awaiting final chat export before submission.

## Deliverables checklist

- [x] Working prototype (`packages/shared`, `packages/backend`, `packages/frontend`) — `npm run dev`, `npm test` (39/39), `npm run build`
- [x] [PRODUCT.md](PRODUCT.md) — product overview, personas, flow, AI boundaries, assumptions, and SuperDoc findings
- [x] [output/subcontract-bayside-concrete.docx](output/subcontract-bayside-concrete.docx) — generated via `npm run generate:bayside` from [docs/bayside-template-mapping.json](docs/bayside-template-mapping.json) (52 blocks verified, 0 mismatches)
- [x] [PLAN.md](PLAN.md) — implementation plan
- [x] [checks-log.md](checks-log.md) — verification log
- [ ] `ai-history/` — directory created; export final AI session transcript before submission

## Licence note

SuperDoc (`@superdoc/sdk`) is licensed under **AGPLv3**.
