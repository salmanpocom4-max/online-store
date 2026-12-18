# Online Store API

Backend starter built with Node.js, Express, and PostgreSQL.

## Local/server setup
1. Use Node.js 20 or newer.
2. Run `npm install` in this directory.
3. Create a private `.env` file using `.env.example` as a guide.
4. Create an empty PostgreSQL database.
5. Review and apply `../database/schema.sql` to that database.
6. Run `npm start`.

## Endpoints
- `GET /api/health` — API and database health check.
- `GET /api/categories` — active categories.
- `GET /api/products` — active products; supports `q`, `category`, `limit`, and `offset`.

## Important
This is an initial read-only API foundation. Admin/customer login, OTP, order creation, inventory transactions, payment verification, and the admin UI connection are not implemented yet. Do not expose a production database until authentication, authorization, HTTPS, backups, and rate limiting are completed.

Secrets belong only in the server's environment, never in Git.
