# First Contract in 10 Minutes — Prototype

A working prototype for **Contracts Connected** that takes **Renee Castillo** (Operations Manager at Northgate Builders, Inc.) from her folder of existing Word subcontracts (`docs/`) to a verified, ready-to-send **Bayside Concrete Co.** `.docx` subcontract in ~10 minutes.

## Quick Start

```bash
npm install
npm run dev
```

This starts both services concurrently:
- **Frontend (Vue 3 + TypeScript):** `http://localhost:5173`
- **Backend API (Node + TypeScript + SuperDoc SDK):** `http://localhost:3001`
- **OpenAPI 3.1 Docs (generated from Zod):** `http://localhost:3001/api/docs` (`/api/openapi.json`)

## Environment Variables (Optional)

Copy `.env.example` to `.env` if you want to enable optional Gemini AI assistance:

```bash
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.8-flash
PORT=3001
```

If `GEMINI_API_KEY` is **not** set, the app runs cleanly in **Manual Mode** (manual field labelling dropdowns + plain deal form), with zero broken calls.

## Running Tests & Typechecks

```bash
npm test
npm run build
```

## Deliverables

- **Prototype:** `packages/shared`, `packages/backend`, `packages/frontend`
- **Product write-up:** [`PRODUCT.md`](PRODUCT.md)
- **Generated Bayside Concrete subcontract:** [`output/subcontract-bayside-concrete.docx`](output/subcontract-bayside-concrete.docx)
- **Verification & planning notes:** [`checks-log.md`](checks-log.md), [`PLAN.md`](PLAN.md)
