# DAR-IMS (DAR Inventory Management System)

General Services Unit (GSU), Department of Agrarian Reform.

Web-based inventory system for the General Services Unit (GSU), DAR Region I.
No external packages: Node.js 22.13+ with its built-in SQLite database.

## Features
- Single administrator login (no registration), hashed password, sessions, login lockout
- Dashboard with live statistics, stock-level indicators, recent activity
- Inventory CRUD with search, filters, sorting and automatic Item IDs
- Stock In / Stock Out / quantity adjustments / borrow and return, with a full transaction history
- Quantities can never go below zero; every movement is recorded
- **RIS slips**: encode each Requisition and Issue Slip once; Yes/No availability and quantity issued come from the current balance, direct issuance is kept off the stock
- **RSMI (Appendix 64)** per month or per year, **Stock Cards** for every item, and the **RIS form (Appendix 63)**, generated as Excel files in the official layout
- 9 reports with date/category/item filters, Print, PDF and Excel export
- Activity log, categories, report signatories, database backup download

## Default login
Username `GSU` / Password `GSU@2026` - **change it in Settings after first login.**

## Moving from the old Excel files
1. Settings > Load Excel records: choose the DAR-IMS records file (`.json`). It can be run again safely; existing items and slips are skipped.
2. Enter the actual count of items that start at 0 because they had no stock card (Inventory > Adjust quantity).
3. Encode new slips in RIS Slips and deliveries in Stock In. Download the files from RSMI & Stock Cards.

Records files hold real names and stock data. Do not commit them to this repository.

## Run locally
    npm start          # http://localhost:3000
    npm test           # RIS, RSMI and stock card tests
    npm run seed       # optional sample data (only on an empty database)

## Configuration (environment variables)
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port (Railway sets this) |
| `DB_PATH` | `./data/gsu.db` | SQLite file. On Railway use a volume, e.g. `/data/gsu.db` |
| `APP_TZ` | `Asia/Manila` | Time zone used for "today" and report dates |
| `ADMIN_RESET_PASSWORD` | - | Forgot the password: sets this temporary password once, on the next start |
| `ADMIN_RESET_USERNAME` | - | Optional, sets the username in the same reset |

**Forgot the login?** Set the reset variables on the server and let it restart, log in, change the password in Settings, then delete the variables. Each value works once; records are not affected.

## Deploy on Railway
1. New project -> Deploy from GitHub repo (this repo).
2. Add a **Volume** mounted at `/data`.
3. Set variable `DB_PATH=/data/gsu.db`.
4. Generate a public domain. Health check: `/healthz`.
