# Checks Log

Date: 2026-12-09

Scope: read-only review of `BRIEF.md`, `catalog.json` and the three subcontracts in `docs/`. No code was written and no source files were modified.

## Method

| Step | Tool | Result |
|---|---|---|
| Read the brief and the catalog | Read | `BRIEF.md` and `catalog.json` read in full |
| List the contracts | Glob `docs/*` (returned 0 files), then `ls -la docs/` | 3 `.docx` files found |
| Open each contract | SuperDoc `superdoc_open` | 3 sessions opened |
| Counts overview | SuperDoc `superdoc_inspect` with `countsOnly: true` | 27 blocks (25 paragraphs, 2 tables), 1 section, 3 headers, 3 footers, 2 fields |
| Full content | SuperDoc `superdoc_inspect` with `includeDomains`: blocks, tables, headerFooters, sections, comments, trackedChanges, fields | Body text, both tables and both fields extracted. Header and footer `blocks` came back empty |
| Header and footer text | `unzip -p` on `word/header1.xml` and `word/footer1.xml` in each file | Header and footer text confirmed |
| Cleanup | SuperDoc `superdoc_close` | All 3 sessions closed |

No comments or tracked changes exist in any of the three files.

## Identical across the three contracts

- Title: `SUBCONTRACT AGREEMENT`
- Contractor: Northgate Builders, Inc., 1450 Harbor Point Drive, Suite 300, Tampa, FL 33602
- Contractor signer and notice contact: Daniel R. Whitaker, Vice President of Operations
- Table labels: Project, Project Number, Project Location, Owner, Subcontract Number, Subcontractor License No. (summary table); CONTRACTOR, SUBCONTRACTOR, By, Name, Title, Date (signature table)
- Boilerplate: Article 1.2, Article 3.2 (7-day delay notice, claims waived), Article 4.2, Article 5.1 (insurance), Article 6.1 (indemnity, Fla. Stat. 725.06, $2,000,000), Article 8.1 (Florida law, Hillsborough County venue), and the "IN WITNESS WHEREOF" line
- Article 4.1 first sentence: monthly applications due by the 25th

## Varying values

| Element | Gulfstream Mechanical | Palmetto Drywall | Summit Ridge Electric |
|---|---|---|---|
| Scope subtitle | HVAC Work | Metal Framing and Drywall Work | Electrical Work |
| Effective date | March 9, 2026 | May 11, 2026 | March 2, 2026 |
| Subcontractor name | Gulfstream Mechanical Services, Inc. | Palmetto Drywall & Framing Co. | Summit Ridge Electric, LLC |
| Subcontractor address | 77 Commerce Way, Clearwater, FL 33760 | 1925 Old Tampa Highway, Lakeland, FL 33815 | 410 Industrial Parkway, Unit B, Brandon, FL 33511 |
| Subcontractor license | CMC1250937 | CBC1261544 | EC13008421 |
| Subcontractor signer | Thomas J. Oyelaran, Chief Executive Officer | Angela Brooks-Whitfield, Managing Member | Maria L. Santos, President |
| Project | Riverside Medical Office Building | Lakewood Elementary School Addition | Riverside Medical Office Building |
| Project number | NB-2026-031 | NB-2026-047 | NB-2026-031 |
| Project address | 2200 W. Kennedy Blvd, Tampa, FL 33609 | 8800 Lakewood Ranch Road, Sarasota, FL 34240 | 2200 W. Kennedy Blvd, Tampa, FL 33609 |
| Owner | Riverside Health Partners, LLC | Coastal County School Board | Riverside Health Partners, LLC |
| Subcontract number | NB-2026-031-SC-022 | NB-2026-047-SC-005 | NB-2026-031-SC-014 |
| Scope drawings | M-001 to M-305 | A-201 to A-240 | E-001 to E-412 |
| Contract sum | $956,200.00 | $412,750.00 | $1,284,500.00 |
| Start / completion | April 20, 2026 / January 15, 2027 | June 1, 2026 / October 30, 2026 | April 6, 2026 / December 18, 2026 |
| Retainage | 10% | 5% | 10% |

## Varying values not in the catalog

- Effective date and signature date. The catalog's `scope_due_date` means "the date the subcontract must be signed by", which is a different concept.
- Retainage percentage. No catalog field covers it.

Catalog fields that appear in none of the three contracts: `buying_company_license`, `selling_company_dba`, `selling_company_tin`, `scope_due_date`.

## Headers and footers

- Header: `NORTHGATE BUILDERS, INC.` | `Subcontract No. <scope_contract_number>` | `Project: <project_name>`
- Footer: `<selling_company_name>` | `Subcontractor Initials: ________` | `Page <PAGE> of <NUMPAGES>`

Variables that must be updated with the body: subcontract number, project name, subcontractor name.

**Risk:** SuperDoc's `superdoc_inspect` reports the header and footer variants (`default`, `first`, `even`) but returns empty `blocks: []` for them. Before planning around SuperDoc for document generation/editing, we must prove it can actually edit headers and footers (or plan a fallback/complement for OOXML header/footer parts).

## Template formatting and structural requirements

Beyond simple 1:1 text replacement, the template must handle:
- **ALL CAPS subcontractor name** in the signature block (Table 2, e.g. `BAYSIDE CONCRETE CO.`), while using normal casing in the preamble, Article 7.1, and footer.
- **Amount in words** (`scope_amount_in_words`, e.g. `Six Hundred Thirty-Eight Thousand and 00/100 Dollars`) paired with the formatted numeric amount (`$638,000.00`) in Article 2.1.
- **Effective date in two formats:** long form in the preamble (e.g. `May 11, 2026`) and `MM/DD/YYYY` in the signature table for both parties (e.g. `05/11/2026`).
- **Notice contact = signer:** Article 7.1 names the signer as the notice recipient for both Contractor (`Daniel R. Whitaker`) and Subcontractor (e.g. `Luis Ferreira`).

## Bayside Concrete Co. gaps

The brief provides: contract sum, start and completion dates, signer (Luis Ferreira, Owner), address, and license.

Possibly reusable from the Palmetto Drywall contract, since the project name matches (inference, needs confirmation):
- Project number: NB-2026-047
- Project address: 8800 Lakewood Ranch Road, Sarasota, FL 34240
- Project owner: Coastal County School Board

Missing (real gaps needed by the template):
1. Subcontract number (`scope_contract_number`)
2. Effective date (used in both preamble and signature dates)
3. Retainage percentage
4. Scope title (`scope_name`), for example "Concrete Work"
5. Drawing references / scope detail in `scope_description`

*(Note: `selling_company_tin`, `selling_company_dba`, `buying_company_license`, and `scope_due_date` are in `catalog.json` but appear in none of the three contracts, so the template does not use them and Bayside does not need them.)*
