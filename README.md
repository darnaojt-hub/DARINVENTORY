# DAR-IMS (DAR Inventory Management System)

General Services Unit (GSU), Department of Agrarian Reform.

Web-based inventory system for the General Services Unit (GSU), DAR Region I.
No external packages: Node.js 22.13+ with its built-in SQLite database.

## Features
- Single administrator login (no registration), hashed password, sessions, login lockout
- Dashboard with live statistics, stock-level indicators, recent activity
- Inventory CRUD with search, filters, sorting and automatic Item IDs
- Stock In / Stock Out / quantity adjustments, with a full transaction history
- Quantities can never go below zero; every movement is recorded
- 7 reports with date/category/item filters; Print, or download as PDF or Excel in one click
- Activity log, categories, report signatories, database backup download

## Default login
Username `GSU` / Password `GSU@2026` - **change it in Settings after first login.**

## Run locally
    npm start          # http://localhost:3000
    npm run seed       # optional sample data (only on an empty database)

## Configuration (environment variables)
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port (Railway sets this) |
| `DB_PATH` | `./data/gsu.db` | SQLite file. On Railway use a volume, e.g. `/data/gsu.db` |
| `APP_TZ` | `Asia/Manila` | Time zone used for "today" and report dates |

## Deploy on Railway
1. New project -> Deploy from GitHub repo (this repo).
2. Add a **Volume** mounted at `/data`.
3. Set variable `DB_PATH=/data/gsu.db`.
4. Generate a public domain. Health check: `/healthz`.
