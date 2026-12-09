# PRODUCT.md — First Contract in 10 Minutes

## 1. The Problem & Who We Designed For

General contractors like **Northgate Builders, Inc.** already have legally approved subcontracts sitting in a folder of Word files. Today, onboarding onto Contracts Connected stalls because turning those files into a platform template requires days of manual setup. Meanwhile:

- **Renee Castillo (Operations Manager)** just needs to get today's Bayside Concrete subcontract out the door faster than copying the last Word file by hand — without learning jargon like "merge field" or "template variable".
- **Priya Nair (Outside Legal Counsel)** refuses to let AI rewrite a single word of approved legal language.
- **Marcus Hale (Project Manager)** got burned when someone copied an old contract and left retainage at 10% instead of 5%; he needs to see what differs from the last contract on the same project before anything goes out.

**Our thesis:** If the product compares Renee's existing Word files *deterministically* (no AI), locks every shared legal word, lets optional AI only suggest labels and extract pasted deal notes with verbatim quotes, and computes every contract value in code, Renee can go from raw `.docx` files to a legally verified Bayside Concrete `.docx` in under 10 minutes.

---

## 2. Screen-by-Screen Flow

1. **Upload & Compare ("Find what changes"):**
   Renee uploads 2+ past Word subcontracts (or clicks *Load Northgate sample contracts*). The backend compares body paragraphs, tables, headers, and footers purely in code. Text identical in all files is locked; any span that varies in at least one file becomes a blank, grouped across all its physical locations (e.g., subcontractor name in preamble, Art. 7.1, ALL CAPS signature block, and footer).
2. **Confirm Blanks ("Name the blanks"):**
   Renee reviews each discovered blank with examples from her 3 files. If `GEMINI_API_KEY` is configured, she can click *Suggest names with AI* to map blanks to `catalog.json` and propose custom fields for gaps (`effective_date`, `retainage_percent`). Without a key, she picks from dropdowns or names custom fields manually. Locked legal clauses are shown read-only so Priya's boilerplate is visibly protected.
3. **Enter Deal Details ("New subcontract"):**
   When AI is enabled, Renee can paste an email or brief notes; Gemini extracts values with **exact verbatim quotes** verified in code (`sourceText.includes(quote)`), flags missing fields, and offers to reuse project details when `project_name` matches a prior contract (e.g., Lakewood Elementary School Addition from Palmetto Drywall). Retainage shows values from this project (`5%`) and other projects (`10%`) as **reference only — never as a default**. A live warning fires if `start_date < effective_date`, and a code-only preview shows derived values (amount in words, ALL CAPS signature name, dual date formats).
4. **Review & Download ("Check before sending"):**
   Shows a **Legal Integrity Badge** (automated character-for-character verification of all locked text in the generated `.docx`), a **Differences Panel** comparing against the **last contract on the same project** (`subcontract-palmetto-drywall.docx`), a full Header/Body/Footer preview, and a one-click `.docx` download.

---

## 3. What We Did NOT Build (and Why)

- **Login, database, and persistent template library:** Not needed to prove the 10-minute onboarding loop; an in-memory session store keeps the prototype fast and zero-setup (`npm run dev`).
- **Real email sending / e-signature:** "Ready to send" means a verified, clean `.docx` ready for Renee's existing workflow.
- **Browser WYSIWYG Word editing:** Intentionally omitted so users cannot accidentally alter Priya's locked legal clauses.
- **Tracked changes / redlining or heterogeneous template merging:** Out of scope for Day-1 onboarding.

---

## 4. Where AI Is Used & How Humans Stay in Control

Gemini (`gemini-3.8-flash` via `@google/genai`, configurable via `GEMINI_MODEL`) is used in **exactly two bounded places**:
1. **Field labelling:** Suggesting `catalog.json` codes or custom fields for deterministically discovered blanks.
2. **Deal extraction:** Extracting values from pasted notes with verbatim quotes verified programmatically.

**Never touched by AI:** template diffing, legal text, currency-to-words conversion, date formatting, ALL CAPS transforms, retainage phrasing, and `.docx` generation. Every AI suggestion requires explicit human confirmation, and the entire product works end-to-end without `GEMINI_API_KEY`.

---

## 5. Technical Note: SuperDoc & Headers/Footers

During initial inspection via SuperDoc MCP, `superdoc_inspect` returned empty `blocks` for headers and footers. In our Milestone 0 spike with `@superdoc/sdk`, we tested story targeting (`storyType: "headerFooterPart"` with the relationship `refId` from `word/_rels/document.xml.rels`) and proved that `@superdoc/sdk` **both reads and edits** `word/header1.xml` and `word/footer1.xml` natively while preserving styles, tabs, and `PAGE`/`NUMPAGES` fields. No `jszip` XML-editing fallback was needed.

---

## 6. Bayside Concrete Deliverable Assumptions

The generated contract [`output/subcontract-bayside-concrete.docx`](output/subcontract-bayside-concrete.docx) was produced from the prototype using the brief's data plus the following explicit assumptions for the 5 missing items:
- **Subcontract Number:** `NB-2026-047-SC-006` (next sequence on Lakewood Elementary School Addition)
- **Effective Date:** `July 6, 2026` (`07/06/2026` in signature block — prior to the July 13, 2026 start date)
- **Retainage:** `5%` (`five percent (5%)`, consistent with Palmetto Drywall on Lakewood)
- **Scope Title:** `Concrete`
- **Scope Description:** `Concrete foundations and slab on grade` (verbatim from the brief, with no invented drawing references)
- **Project Number / Address / Owner:** Reused from Palmetto Drywall (`NB-2026-047`, `8800 Lakewood Ranch Road, Sarasota, FL 34240`, `Coastal County School Board`)

---

## 7. Risks & How We Would Measure Success

- **Risks:** (1) Structural drift if a contractor uploads two unrelated templates — mitigated by validating alignment and surfacing clear errors. (2) Users blindly clicking through AI suggestions — mitigated by verbatim quote verification, unverified-quote flags, and no auto-default on retainage. (3) Native CLI binary (`@superdoc/sdk-linux-x64`) sizing in serverless deployments like Vercel — mitigated by deploying the backend on a container host if serverless limits are hit.
- **Success metrics:** Time-to-first-contract (< 10 minutes), % of new customers sending a contract in Week 1 (Customer Success's core activation metric), zero legal-integrity verification failures, and rate of caught commercial deviations (e.g. retainage mismatches) before send.
