# Project Status

Last updated: 2026-12-18

## Project direction
Custom ecommerce storefront (not WordPress). Preserve existing WordPress/WooCommerce installations; this repository is a separate custom-store project.

## Confirmed decisions
- Persian, right-to-left storefront for customers across Iran.
- Admin interface model 2 (separate sections) is the selected direction.
- Store manager sets shipping cost.
- Orders require admin review before fulfillment.
- Prices are stored as integer toman values.
- No destructive database reset or data deletion without explicit approval.

## Implemented in repository (not yet deployed)
- PostgreSQL schema for admins, categories, products, customers, addresses, orders, order items, inventory movements, payment records, and store settings.
- Express API for health, public categories/products, admin login, product/category CRUD, order listing/status transitions, customer listing/editing, inventory history/movements, and manual card-transfer payment review.
- Admin UI ready to connect to the API for products, categories, orders, payments, customers, and inventory.
- Separate demo storefront and demo admin remain available; demo data is browser-local and is not production data.

## Important implementation notes
- Product/category deactivation is soft deactivation; it does not physically delete records.
- Admin passwords use bcrypt; admin sessions use short-lived JWTs.
- Manual card-transfer approval checks the payment amount against the order total and records the reviewing admin.
- Payment rejection does not automatically cancel an order.
- Payment review does not verify a bank transfer with the bank; a human must inspect the actual bank account/receipt.
- SQL schema is additive and contains no DROP statements.

## Not yet implemented / external dependencies
1. Customer phone verification (requires choosing and configuring an SMS provider).
2. Customer-facing order creation and address selection, with verified customer sessions.
3. Secure receipt upload and storage (requires choosing a private file-storage service; do not trust arbitrary customer-provided URLs).
4. Online payment gateway integration (requires selecting a gateway and private credentials).
5. Deployment of the API and PostgreSQL database with HTTPS, backups, environment secrets, and correct CORS.
6. Runtime and end-to-end testing against a real staging database.
7. Product catalog import and verified product imagery.

## Current truth
The code is stored in GitHub and some static checks were performed. The API has not been deployed and the database schema has not been applied to a live database. No real orders or payments can currently be accepted. Never present the demo storefront as a live shop.

## Next development sequence
1. Choose SMS provider and implement customer OTP/session security.
2. Implement customer addresses and transactional order creation with stock locking.
3. Implement secure receipt upload and customer payment submission.
4. Connect the storefront to live products and checkout.
5. Deploy staging API/database and test the complete customer-to-admin flow.
6. Only after staging passes, prepare production deployment and domain connection.

## Maintenance review (2026-12-18)
- Reviewed the PostgreSQL schema, API route definitions, and API README against the current repository state.
- Fixed Persian Unicode slug validation for category creation/editing. The previous category validator accidentally treated the Unicode escape sequences as literal backslash characters, which could reject Persian slugs.
- Corrected a literal escaped newline in the API endpoint list so the customer endpoints render as separate Markdown bullets.
- Re-fetched both changed files after commit and confirmed the corrected validator and README line are present.
- GitHub Actions run lookup for the latest documentation commit returned no runs; automated workflow execution is therefore still unverified. No claim is made that CI passed.
- No database, deployment, storefront design, or customer data was changed in this maintenance pass.

## Admin authorization hardening (2026-12-18)
- Updated admin authorization middleware to re-check the administrator record in PostgreSQL on each protected API request.
- Requests now use the current database role and reject accounts that have been deactivated, so an older still-valid JWT cannot retain access after an account is disabled or its role is changed.
- Database lookup failures return a temporary service-unavailable response instead of being misreported as an invalid token.
- The change was committed and re-fetched from GitHub for confirmation. GitHub Actions still returned no run for the push commit, so CI execution remains unverified.
- No UI, database schema, existing data, or deployment settings were changed.

## Payment/order consistency guard (2026-12-18)
- Reviewed the manual card-transfer payment verification flow.
- Added a guard that prevents an administrator from marking a pending payment as verified when its order is already cancelled or returned. The transaction is rolled back and a clear conflict response is returned; the payment/order financial state is left unchanged for separate review.
- Re-fetched the API file after commit and confirmed the guard is present.
- This is a source-level review only; it has not been exercised against a live PostgreSQL database or deployed service.
- No UI, schema, customer records, or existing data were changed.

## Duplicate payment protection (2026-12-18)
- Reviewed the manual card-transfer verification transaction for duplicate full-order payments.
- Added a transaction-level check that refuses to verify a second payment record when the same order already has a verified payment. The order row is locked during review, serializing concurrent verification attempts for different payment records belonging to that order.
- Re-fetched the API source and confirmed the check is present.
- GitHub Actions validation run #11 was created for the change and was observed queued; its final result has not yet been confirmed.
- No UI, database schema, deployment, or customer data was changed.

## Admin preview script syntax fix (2026-12-18)
- GitHub Actions run #11 confirmed backend JavaScript checks and storefront JavaScript checks passed, but the inline script check in prototype/admin-live.html failed.
- The log identified an incorrectly escaped HTTPS URL regular expression in the receipt-link rendering code, causing a JavaScript parser error before the panel script could run.
- Corrected the regular expression and re-fetched the file; the source now contains the intended HTTPS-only pattern.
- A new validation run for this correction has not yet appeared in the Actions run lookup, so the fix is committed and source-confirmed but its rerun remains unverified.
- No visual design, database schema, deployment, or customer data was changed.

## Further validation and setup hardening (2026-12-18)
- Corrected the HTTPS-only receipt URL regular expression in prototype/admin-live.html. The first attempted correction still had a missing regex delimiter; the subsequent correction was verified by GitHub Actions validation run #15, which passed backend, storefront, and inline admin JavaScript syntax checks.
- Product stock validation now rejects values above PostgreSQL INTEGER maximum (2,147,483,647) and unsafe numeric values; product category query IDs now require a strict positive integer string rather than accepting parseInt prefixes such as "12abc".
- Initial owner creation now validates trimmed name/phone/password limits and uses a PostgreSQL advisory transaction lock plus a transaction around the empty-admin check and insert, preventing concurrent first-run attempts from both creating an owner. The source was re-fetched after the change.
- GitHub Actions validation run #19 for the owner-setup changes was observed queued; its final result is still pending.
- GitHub Pages was not enabled in repository settings, so its publish workflow failed at Configure Pages before upload/deployment. To respect the decision to defer publishing, pages.yml now runs only when manually dispatched; it will not attempt deployment on every push. The existing raw.githack preview links remain separate and unchanged.
- No production database, customer records, store appearance, SMS, payment gateway, or server deployment was changed.

## Database connection failure handling (2026-12-18)
- Reviewed all async route handlers for awaited operations occurring before their error-handling blocks; none were found in that scan.
- Five transactional routes (product create/update, order status update, manual payment review, and inventory movement) previously acquired a PostgreSQL client before entering their try/catch blocks. Connection acquisition failures could escape Express 4 async error handling.
- Moved client acquisition into its own guarded block and return a clear HTTP 503 response when the database pool cannot provide a connection. Re-fetched the source and confirmed all five acquisition sites are guarded.
- GitHub Actions validation run #22 for this change completed successfully: backend, storefront, and inline admin JavaScript syntax checks all passed.
- No database records, schema, customer data, or visual design were changed.


## Expanded store scope approved by user (2026-12-18)
- User asked to add the full set of recommended store capabilities, with no rush on delivery.
- Added `FEATURE_ROADMAP.md` covering customer accounts/checkout, orders, payments, shipping, returns, coupons, brands/specifications, suppliers/purchasing, profit reporting, reviews, support, audit logs, SEO, Torob, backups, and security.
- Added additive migration `database/migrations/20261218_expand_store_features.sql` for brands and product attributes, suppliers and purchasing, coupons/redemptions, returns, reviews, support tickets/messages, shipments, banners, admin audit logs, and customer wishlists. It adds one nullable brand reference to products. It contains no DROP, DELETE, or data rewrite statements.
- These files establish the roadmap and database foundation only. They do not yet provide the corresponding APIs, admin/storefront screens, or external integrations. The migration has not been applied to any database.
- Continue implementing in tested feature groups. Preserve all existing pages and data. Do not change the visual design until the user has seen and approved a proposal. Do not deploy or configure live SMS/payment services without the required provider details and explicit authorization.


## First expanded API feature group (2026-12-18)
- Added public active-brand listing and protected brand management endpoints (list/create/edit/soft-deactivate).
- Connected product create/edit and public/admin product reads to the new nullable `brand_id` column from the additive migration.
- Added protected product-specification dictionary listing/creation, transactional product specification upsert, and public specification reads for active products.
- Product specification updates preserve existing values for attributes omitted from the request; they do not bulk-delete unspecified values.
- Updated the API endpoint documentation. These routes require the additive migration to be applied before use.
- Source-level syntax/CI validation is pending for the latest commits. No UI, existing database, production deployment, SMS, or payment gateway was changed.


## Catalog metadata and audit API foundation (2026-12-18)
- Added a separate `server/src/catalog-extra.js` router to keep new catalog features isolated from the existing API routes.
- Added public active-brand listing; protected brand create/edit/soft-deactivate; product specification dictionary listing/creation; transactional per-product specification upsert; public product specification reads; and owner/manager audit-log listing.
- Connected product create/edit and public/admin product reads to the additive `products.brand_id` column. Product brand IDs are validated and database foreign keys enforce referential integrity.
- Audit records are written for brand and specification changes. Audit write failures are logged server-side and do not falsely report a failed catalog save.
- Product specification upserts preserve values for omitted attributes; the endpoint does not delete unspecified existing values.
- CI workflow now also syntax-checks the new router. These endpoints require `database/migrations/20261218_expand_store_features.sql` to be applied before use.
- No storefront/admin visual changes, production DB changes, deployment, SMS, or live payments were made. Runtime DB integration tests are still pending.


## Catalog API validation result (2026-12-18)
- GitHub Actions validation run #41 completed successfully after the audit-log SQL filter was corrected.
- Backend API source, new catalog router, storefront JavaScript, and inline admin JavaScript syntax checks all passed.
- This is syntax validation only. PostgreSQL migration execution and runtime endpoint tests remain pending.


## Supplier and purchasing API group (2026-12-18)
- Added a separate `server/src/operations-extra.js` router and mounted it without changing existing routes.
- Added supplier list/create/edit APIs with validation and permission checks.
- Added purchase-order creation with supplier/product validation, duplicate-product prevention, safe integer money calculations, generated purchase numbers, and transactional creation of order lines.
- Added partial/full receiving API. It locks the purchase order, purchase lines, and products; checks remaining quantities and stock integer limits; updates product stock, received quantities, purchase status, and stock movement history in one transaction.
- Added audit events for supplier and purchase-order operations. API and documentation changes require the additive feature migration.
- CI syntax validation for this new router is pending. No UI, production database, deployment, SMS, or gateway changes were made.


## Coupon campaign administration (2026-12-18)
- Added protected coupon list/create/edit/soft-deactivate APIs.
- Validates coupon codes, percent/fixed discounts, minimum basket, maximum discount, global/per-customer limits, date formats, and active state. Database constraints remain the final guard.
- Coupon creation and changes are written to the admin audit log.
- This is campaign administration only. Server-side coupon quotation/redemption during checkout is intentionally pending the transactional customer order flow, so no discount can yet be applied to a real order.
- CI syntax validation for the operations router is pending.


## Returns and review moderation foundation (2026-12-18)
- Added protected admin return-request listing and approve/reject review.
- Return approval is transactional, restricted to delivered orders, validates that requested order items belong to the order, and checks prior approved/received/refunded return quantities to prevent over-returning.
- Added protected product-review listing and approve/reject moderation, with moderator identity and timestamp.
- Customer-facing return submission, physical receipt inspection, restocking/refund completion, and customer review submission still depend on customer authentication and the next workflow group; no automatic refund or inventory restock is performed at approval.
- Coupon, return, review, supplier, and purchasing endpoints are syntax-validated. Live PostgreSQL integration testing remains pending.


## Additional growth features requested by user (2026-12-19)
- Added the user's requested scope to `FEATURE_ROADMAP.md`: verified customer ratings/reviews, online chat/support, Rubika integration, related-product recommendations, wholesale/shopkeeper accounts and tiered pricing, multi-currency display, future mobile app/PWA, SEO, and automated SMS/email.
- Important implementation constraints are documented: Toman remains the accounting currency; foreign-currency checkout waits for settlement/tax/legal confirmation; Rubika requires verified official API access; messaging requires selected providers and consent controls; live chat requires a reliable realtime service.
- These are roadmap items, not completed functionality. No UI, external connection, live message, production DB, or deployment was changed.


## Growth feature implementation pass (2026-12-19)
- Added `server/src/growth.js` and mounted it in the API.
- Added rule-based related-product endpoint using shared category, brand, and product attributes; it returns active products only and reports its recommendation strategy.
- Added public approved-review listing and aggregate rating endpoint. Customer submission remains intentionally blocked until verified customer identity/session support exists; no unverified review path was introduced.
- Added dynamic `/sitemap.xml` and `/robots.txt` routes. Sitemap output requires `PUBLIC_SITE_URL`; canonical URLs must be configured for the actual storefront before search-engine submission.
- Added additive migration `database/migrations/20261219_growth_features.sql` for wholesale customer groups/memberships, tiered wholesale price lists and quantity/pack rules, notification templates/preferences/outbox queue, and exchange-rate snapshots.
- Updated the CI syntax workflow and API documentation for the new routes.
- Not yet done: wholesale management/approval and server-side price resolution APIs; support ticket/customer conversation APIs; customer verified review submission; notification queue worker/provider integration; Rubika official API verification; exchange-rate provider integration; frontend SEO metadata/schema integration; PWA/mobile application.
- No migration was executed, no external provider connected, no messages sent, no storefront/admin visual changes, and no deployment performed. CI syntax run for this commit is pending; syntax checks do not replace PostgreSQL/runtime integration tests.


## Wholesale, support and notification admin API pass (2026-12-19)
- Added protected admin APIs for customer-group creation/listing, wholesale membership review, and transactional creation of wholesale price lists with product validation, minimum order quantities, and pack quantities.
- Added protected support inbox, conversation history, staff replies/internal notes, status/priority/assignment management.
- Added protected SMS/email template listing and creation. No worker sends these messages and no provider is connected.
- Added a public read endpoint for the latest stored exchange-rate snapshots; it does not fetch live rates or enable non-Toman checkout.
- Mounted the new router and added it to CI syntax validation.
- Customer membership application, customer support ticket creation, verified customer identity, checkout-time wholesale price resolution, notification delivery/retry worker, and live FX provider remain pending.
- Requires the unexecuted additive growth migration. No UI, external service, production DB, or deployment was changed.


## Category management enhancement (2026-12-19)
- Added a dedicated category-management section to the selected model-2 admin preview. It supports creating an unlimited number of category names, renaming categories (including updating demo products assigned to the old name), and deleting categories only when no demo products are assigned.
- The PostgreSQL schema already supports parent/child categories through `parent_id`; the admin category APIs already support create/list/edit/deactivate and validate parent selection to prevent cycles.
- Improved the API category-deactivation route so deactivating a parent also deactivates its active descendants. This is soft deactivation only: product rows, category rows, and historical references are not physically deleted.
- Re-fetched the changed sources and parsed the model-2 inline script and API JavaScript successfully. GitHub Actions validation run #95 was created and was still in progress at the last check; final CI result is not yet confirmed.
- The preview admin category manager still stores demo data in browser localStorage and is not connected to the PostgreSQL API. No migration, live database, or deployment was performed.


## Product variants foundation (2026-12-19)
- Added additive migration `database/migrations/20261219_product_variants.sql`: variant rows with independent price, stock, SKU, image and option combination; a separate variant stock movement ledger; nullable order-item variant reference and immutable option/SKU snapshots. No existing records are deleted or rewritten.
- Added `server/src/variants.js` and mounted its router. Admin APIs list/create/edit/soft-deactivate variants; public API lists active variants for an active product. Exact option combinations are unique per product, stock is validated, and initial/adjustment stock changes are recorded transactionally.
- Existing simple products remain compatible and continue using product-level price/stock. The public variant endpoint includes zero-stock variants so a future customer interface can show them as unavailable; checkout must reject them.
- Updated API documentation and CI syntax checks to include the new router.
- Not yet done: migration execution, PostgreSQL runtime tests, admin variant editor, customer option selector/cart integration, and transactional checkout validation/stock reservation. No UI was changed, no live database migration was run, and nothing was deployed.


## Smart search and filtering foundation (2026-12-19)
- Added additive migration `database/migrations/20261219_smart_search.sql` with PostgreSQL trigram extension/indexes and optional country-of-origin product field. Existing product data is preserved.
- Upgraded public `GET /api/products` with search across product name, SKU/technical code, brand, category, country, specification names/values (including model), and active variant SKU/options; fuzzy trigram matching supports likely typos.
- Added filters for category, brand, price range, stock availability, country of origin, and model; sorting supports lowest/highest price, popularity, and newest. Variant products use their lowest active variant price and variant stock availability.
- Added `GET /api/search/suggestions?q=...` for product, category, and brand autocomplete suggestions.
- Added optional country-of-origin to admin product API payloads; the admin form has not yet been changed.
- Not yet done: migration execution, PostgreSQL runtime/query-plan tests, autocomplete UI, filter controls, cross-page search UI, and customer-side end-to-end testing. Popularity uses recorded paid/shipped/delivered order quantities and will become meaningful after real orders exist.
- No storefront/admin visual change, live database migration, external service connection, or deployment was performed.


## Product variants and smart search preview (2026-12-19)
- Created a separate product-variant management preview page linked from the selected admin model 2 panel. It supports up to three named option pairs per variant (for example color, size, model), a per-variant SKU, price, and stock quantity, duplicate-combination checks, editing, and soft deactivation.
- Variant preview data is stored under a separate browser-local key and does not overwrite or migrate the existing demo product records.
- Improved the demo storefront search with Persian character/digit normalization, typo-tolerant matching, and browser autocomplete suggestions. The preview searches product name/category and optional SKU/brand/model metadata when present.
- The API already contains server-side variant CRUD and fuzzy suggestion routes; this change does not apply database migrations or connect the demo preview to the live API.
- Work is committed on branch `feature/product-variants-smart-search`; it has not been merged into the default branch or deployed. No production database, WordPress/WooCommerce installation, or customer data was changed.
- Remaining work: customer-facing variant selection/cart pricing, actual admin-to-API authentication and integration, search filters for brand/model/price/stock/country, and staging end-to-end tests. CI has not yet been confirmed for this branch.


## Live catalog, customer variant selection, and admin API integration (2026-12-19)
- Extended the storefront preview to use the configured API base URL (shared from the live admin connection setting) to load active products and categories, and to populate brand filters.
- Added live catalog filters for category, brand, model attribute, country of origin, minimum/maximum price, and stock availability; sorting supports price ascending/descending, popularity, newest, and local alphabetical name ordering.
- The storefront now requests public variant lists for live products and displays selectable option combinations with each variant's own price and stock. The demo cart keeps variants as separate line items and enforces the available variant quantity in the browser preview.
- Autocomplete now combines local preview suggestions with results from the public search suggestions API when a valid API base URL is configured.
- The live admin panel now includes product variant listing, creation, editing, and soft deactivation through the existing authenticated variant API. Stock adjustments continue through the API's variant stock ledger.
- The existing local-only variant manager remains available for offline preview; it stores its data separately from the sample product records.
- These are source-code changes only. They are committed on `feature/product-variants-smart-search` and included in the open draft PR #1; the PR is not merged and nothing is deployed.
- Live catalog and variant API features require the backend and the documented additive database migrations to be deployed/applied to a reviewed staging database. No migration was executed and no live database or existing customer/order data was changed.
- CI runs for the latest branch commits were queried but no workflow runs were returned. Browser-level and staging API tests remain outstanding.


## Source syntax verification (2026-12-19)
- Re-fetched the latest storefront and admin HTML files from the feature branch and parsed the storefront script plus both admin inline scripts with the JavaScript engine; all three parsed successfully.
- Parsed the backend entry point and the existing variants/search route modules successfully.
- GitHub Actions did not report a run for the latest branch commit, so this is a source syntax check only, not a CI, browser, API, or database integration test.


## Live product editor and specifications (2026-12-19)
- Expanded the connected admin panel with authenticated product creation, editing, and soft deactivation using the existing product API.
- Product form now supports category, brand, SKU, price, base stock, image URL, country of origin, description, and a JSON dictionary of specifications (including model).
- When saving specifications, the panel reuses existing specification definitions or creates missing filterable definitions, then writes product values through the existing transactional API. Omitted old specifications are preserved by the API; this UI does not delete specification history.
- Product listing now exposes edit/deactivation actions and the form loads category and brand choices from public catalog endpoints.
- This remains source code in the feature branch only; it is not deployed. Syntax checks passed for the storefront and both admin scripts. CI, browser, staging database, and end-to-end testing remain unverified.


## Excel/CSV product import (2026-12-19)
- Added an authenticated batch endpoint for importing 1–25 new products per request. Each batch is transactional: if a row has an invalid category/brand reference or a duplicate SKU/slug, the whole current batch rolls back. Earlier successfully imported batches are retained.
- The connected admin panel now accepts Excel and CSV files, includes a downloadable CSV template, recognizes Persian/English column headers, and sends small batches with progress feedback.
- Imports create initial inventory movement records. Existing products are never overwritten by this import path.
- Import requires the connected API and the product schema already deployed. No live import has been run and no database migration was executed.


## Product import safety and source checks (2026-12-19)
- The batch import API validates each row before opening a transaction, rejects malformed row objects, and rolls back only the current batch on a database constraint/reference failure.
- The connected admin import UI processes files in batches of 10 (within the API's 25-row limit), reports progress, and clearly reports that earlier successful batches remain if a later batch fails.
- Persian/English headers and Persian/Arabic digits are normalized; generated slugs are restricted to the same Latin/Persian characters accepted by the product API.
- Latest backend, storefront, and admin inline scripts were parsed successfully with the JavaScript engine. This does not replace browser, API, or database integration tests.


## CI validation passed (2026-12-19)
- GitHub Actions workflow run #147 for commit `a2601a8be74a9badba9add2f085687bffaad69a3` completed successfully.
- The backend JavaScript checks, storefront JavaScript syntax check, and inline JavaScript checks for both admin pages all passed.
- This validates syntax only; it does not mean the database migrations have been applied, the API is deployed, or browser/staging checkout tests have passed.


## Responsive overflow fixes (2026-12-19)
- Reviewed the storefront, connected admin panel, demo admin panel, and product-variant preview styles for narrow-screen overflow risks.
- Updated the storefront navigation to wrap instead of forcing a single long row; constrained product/filter/card content, allowed product action rows and headings to wrap, and added a narrower-phone layout for benefits and filters.
- Updated both admin panels and the variant manager to use shrinkable grid columns, wrapping navigation/actions, and horizontally scrollable data tables rather than pushing the whole page outside the viewport.
- These are CSS-only responsive changes on `feature/product-variants-smart-search`. No application data, database schema, WordPress/WooCommerce installation, or production deployment was changed.
- Source review is complete; actual visual testing at device widths and browser-based overflow measurement remain outstanding.


## Second-pass responsive review (2026-12-19)
- Performed a second source-level review of the storefront, both admin layouts, and the product-variant page after the first mobile overflow patch.
- Added further safeguards for long Persian labels, navigation dropdown contents, promo-slider text, product prices/cart rows, footer and closing-banner content, admin action buttons, and narrow-screen statistic cards.
- The connected admin and variant forms now explicitly constrain field widths; action controls wrap instead of forcing a wider row; tabular data remains horizontally scrollable inside its own container.
- The storefront navigation links may wrap onto multiple lines on phones; category chips and wide data tables intentionally scroll within their own sections where appropriate.
- Changes remain on the feature branch only. No deployment, merge, database migration, data deletion, or WordPress/WooCommerce change was made.
- A real browser/device screenshot pass could not be completed in this environment; GitHub Actions did not return a workflow run for the latest head commit. These changes are source-reviewed, not visually/browser-verified.


## Customer commerce implementation pass (2026-12-19)
- Added a customer commerce router and mounted it in the API.
- Added fail-closed SMS OTP request/verification, one-time challenge expiry/attempt limits, HMAC-protected code hashes, and separate customer JWT audience/session validation. SMS sending requires private `CUSTOMER_OTP_PEPPER`, `SMS_PROVIDER_URL`, and `SMS_PROVIDER_TOKEN`; no fixed test code or bypass exists.
- Added customer profile and saved-address endpoints; customer order history; customer support ticket creation/list/conversation reads; verified-delivery review submission pending moderation; return requests for delivered orders; and wholesale/partner membership applications.
- Added transactional checkout with server-side price calculation, row locks, product/variant stock checks, variant snapshots, an idempotency key, and stock reservation records. Only card transfer and cash on delivery are enabled; online gateway payment remains disabled.
- Added an additive final migration `20261219_z_customer_identity.sql` for OTP challenges, idempotency records, stock reservations, cancellation stock release, and one-review-per-purchased-item enforcement. It depends on the earlier catalog expansion and product-variant migrations and must be applied last.
- Important: the migration has not been run, no SMS provider credentials are configured, no staging database exists in this verified workflow, and no production deployment or real order/payment has occurred.
- Remaining before customer launch: connect the storefront checkout/account/support/review/return/wholesale UI; confirm the chosen SMS provider's exact request contract; add online gateway adapter and secure receipt upload; add customer notifications and shipping-cost quotation/confirmation; run migration and full concurrency/security tests in staging.


## Customer storefront UI connection (2026-12-19)
- Replaced the placeholder account button with a customer sign-in flow using the OTP request/verification endpoints. Customer bearer tokens are kept in sessionStorage rather than persistent localStorage.
- Added customer address listing/creation and a checkout form for live catalog items. Checkout submits product/variant IDs and quantities to the server, sends an Idempotency-Key, and displays the returned order number.
- Demo/sample products are deliberately blocked from real checkout; the UI requires live catalog mode and real product IDs. Preview mode ignores the configured API URL as before.
- Added responsive modal styling for account and checkout flows.
- Customer return/review/support/wholesale APIs exist, but their customer-facing screens are still pending. OTP and order UI have not been tested in a browser or against staging; SMS provider and migration setup are still absent.
- GitHub Actions run lookup for the latest UI commit did not return a workflow run. Syntax validation is therefore pending, not passed.


## Customer self-service UI expansion (2026-12-19)
- Added customer order history in the account dialog, including verified-purchase review submission for delivered order items and return requests with per-item quantity selection.
- Added customer support ticket creation, ticket list, message history and authenticated customer replies.
- Added wholesale/partner group discovery and customer membership application form.
- Added a public endpoint that exposes only active wholesale/partner group names and approval requirements.
- These screens call the customer API; runtime/browser validation remains pending. They require the final additive migration and a configured SMS provider for customer sign-in.


## Shipping quote and customer approval workflow (2026-12-19)
- Added manager endpoint and live admin orders control to set shipping fee in toman and optional customer-facing note.
- New customer orders enter `awaiting_store_quote`; the admin sets the fee, which recalculates the final total transactionally and moves the quote to `pending_customer`.
- Customer order history shows item total, shipping fee, final total and quote note; customer can accept or reject the quote. Customer can cancel an unpaid early-stage order; the stock-reservation trigger restores stock on cancellation.
- Admin order status transitions and manual payment verification are guarded until the customer has accepted the shipping quote.
- Added additive migration `20261220_shipping_quotes.sql`. It defaults existing orders to accepted without changing their totals, preserving backward compatibility. The migration has not been applied.
- Runtime verification still requires staging PostgreSQL and browser testing. No production data or site deployment was changed.


## PWA foundation (2026-12-19)
- Added install metadata, SVG app icon, HTTPS service-worker registration and a static offline shell cache.
- The service worker intentionally excludes all API requests and private customer/order/payment data. It only caches the storefront shell assets.
- Added CI checks for service-worker JavaScript syntax and manifest JSON parsing.
- This provides an installable web app foundation, not a native Android/iOS application. Browser installability and offline behavior still require HTTPS hosting and device/browser tests.


## Notification outbox worker (2026-12-19)
- Added a standalone notification worker and `npm run worker:notifications`.
- Worker claims queued records with `FOR UPDATE SKIP LOCKED`, sends through configurable HTTPS JSON providers, stores provider IDs, retries with exponential backoff and avoids duplicate concurrent claims.
- New order confirmation SMS is queued only when an active `order.created` template exists and transactional SMS preference is enabled.
- Added CI syntax validation and documented provider environment variables.
- No worker is running on a server and no SMS/email delivery credentials are configured. Provider-specific request formats still need to be adapted and tested against the chosen vendors.


## Latest syntax validation (2026-12-19)
- GitHub Actions validation run #247 on commit `cc709b469dbd35a9ce0134c2e0d2a607ef56684b` completed successfully.
- Passed: backend JavaScript syntax (including customer commerce, shipping quote and notification worker), storefront JavaScript, service-worker syntax, PWA manifest JSON parsing, and inline scripts in both admin pages.
- This remains syntax validation only; it is not PostgreSQL integration, payment/SMS provider, concurrency, browser, staging, or production verification.


## Product detail administration (2026-12-19)
- Added protected administrator endpoints to read and update product-detail metadata: original/list price, technical code, additional HTTPS image URLs, and similar/complementary product relationships.
- Added a separate Persian RTL admin page at `prototype/product-detail-admin.html`. It authenticates through the existing admin login, lists products, loads their existing detail metadata, and submits updates to the protected API.
- Image and relation writes are additive/upsert-only. This pass does not delete existing images, relations, products, or other records. Image file upload/storage is not implemented; the current UI accepts HTTPS image URLs only.
- Existing product-attribute API remains the route for technical specifications. The product-detail migration remains required before these endpoints can operate against PostgreSQL.
- This is committed to the feature branch only. It has not been deployed, and no production database migration has been run. Browser/runtime integration and CI are pending confirmation.


## Product detail integration into main admin form (2026-12-19)
- Integrated the additional product-detail fields into the existing main product create/edit form in `prototype/admin-live.html`: original price, technical code, extra HTTPS image URLs, similar-product IDs, and complementary-product IDs.
- Editing a product now loads its existing detail metadata, image URL list, and related-product IDs from the protected product-detail admin endpoint.
- Saving a product sends the extra fields to the existing protected detail API. Existing images are not resubmitted or deleted; new image URLs are appended. Existing relations are safely upserted.
- Added validation for original price, HTTPS image URLs, positive related-product IDs, and duplicate IDs.
- Added `product-detail-admin.js` syntax validation to the GitHub Actions workflow.
- This is committed to the feature branch only. It is not deployed. The additive product-detail migration still needs to be applied to a staging database before the connected workflow can be runtime-tested. Product image upload is not implemented; this form currently accepts HTTPS image URLs. Customer review submission/moderation and a real customer cart/checkout remain separate unfinished work.
- No production data, existing images, WordPress/WooCommerce installation, or database was changed.


## Product reviews connected to customer purchase flow (2026-12-19)
- The public product detail endpoint now reads customer reviews from the existing `product_reviews` table and displays only manager-approved reviews; the average score and count use the same approved set.
- Added a «دیدگاه‌ها» section to the main connected admin panel, using the existing review list and moderation APIs. Managers can approve or reject pending reviews from the same panel.
- Customer review submission already exists in the customer API and is restricted to items in delivered orders; new reviews remain pending until moderation.
- No review records were moved, deleted, or rewritten. The separate `product_detail_reviews` table from the earlier additive migration is not used by the public review display.

## Product form and optional detail display rules (2026-12-19)
- Recorded the user's explicit requirement that optional product information must not create an empty row/section on the public product page. For example, when manufacturer country is not entered, the country-of-origin row must be omitted entirely rather than shown with a blank value or placeholder.
- Recorded that motorcycle-compatible model selection must be removed from the new product registration/editing form and must not be a required field or part of the new product-entry rules.
- These are confirmed product requirements. They must be implemented and verified in the storefront rendering and main admin form before being described as complete. Do not delete the existing compatibility database table or migration as part of this UI/rule change; any database removal would require separate review and explicit approval.
- No production deployment or database migration was performed by this documentation update.


## Cart persistence improvement (2026-12-19)
- The storefront cart now restores its line items from browser local storage and saves quantity changes automatically, so a page refresh or browser revisit on the same device does not immediately empty the cart.
- Cart restoration validates stored item shape and numeric values before use. This is a browser-local convenience only; it is not a server-synchronized cart and does not guarantee cross-device recovery.
- Guest checkout is not implemented: order creation currently requires an authenticated customer account and saved delivery address.
- Online gateway payment is not implemented: current order creation accepts card transfer and cash on delivery only. A real gateway requires selection of the Iranian payment provider and private merchant credentials/callback configuration.
- Return-request creation is available to customers for delivered orders, and admin list/review APIs exist. The main admin panel still needs a returns-management screen and the return lifecycle needs explicit inspection/refund/restock handling before being considered complete.
- Source changes are on `feature/product-variants-smart-search` only. No database migration, production deployment, gateway transaction, or customer data change was performed.


## Cart persistence and return management panel (2026-12-19)
- The storefront cart now restores saved line items from browser local storage and persists quantity changes across page refreshes/revisits on the same browser. Stored cart entries are shape-checked before restoration. This is not a server-synchronized cart and does not provide cross-device synchronization.
- Added a «مرجوعی‌ها» section to the connected admin panel. It lists customer return requests, order/customer details, requested items and quantities, and allows authorized managers to approve initially or reject with an optional admin note through the existing protected return-review API.
- The panel explicitly distinguishes initial approval from physical receipt, inventory restocking, and refund. The current backend review endpoint does not itself execute a refund or restock; those later lifecycle operations remain to be implemented and tested.
- Guest checkout is not implemented: order creation currently requires an authenticated customer account and saved delivery address.
- Online gateway payment is not implemented: current order creation accepts card transfer and cash on delivery only. A real gateway requires selection of the Iranian payment provider and private merchant credentials/callback configuration.
- Source changes are on `feature/product-variants-smart-search` only. No database migration, production deployment, gateway transaction, or customer data change was performed.


## Guest checkout and extended return/payment foundations (2026-12-19)
- Added `POST /api/guest/orders`: checkout without account registration or OTP, using a normalized Iranian mobile number, recipient name, and delivery address. Guest orders use the same server-side product/variant price checks, stock locks, reservations, and order transaction as signed-in orders. The route has per-IP rate limiting and an idempotency key. A guest order is attached to the customer record for that phone so a later verified OTP login can expose its order history.
- Added an order `checkout_type` marker (`guest` or `account`) and exposed it in the admin order list. The connected storefront now offers guest checkout or account login when the cart is connected to the live catalog.
- Added additive migration `database/migrations/20261222_checkout_returns_payments.sql`: order checkout origin, received quantities and return receipt/refund audit fields, provider-neutral gateway payment attempts, and a nullable payment-record link to an attempt. No DROP/DELETE statements and no existing rows are intentionally rewritten.
- Extended return management: an authorized manager can record physical receipt, select resolution (refund/replacement/store credit), and explicitly decide whether the inspected item is resalable and should be restocked. Restock movements are written to the product or variant stock ledger within the same transaction. Manual refund records require a paid order, received items, a bounded amount, and a real transfer reference; this records accounting history only and does not transfer money.
- The admin panel now exposes receive/restock and manual-refund actions only at the corresponding return stages. Refund action is hidden for unpaid orders and non-refund resolutions.
- Added `server/PAYMENT_GATEWAY.md` defining a provider-neutral adapter contract, toman/rial boundary conversion, server-to-server verification, callback rules, and private-secret handling. Zarinpal remains unselected; no provider adapter, online payment initiation, callback verification, or credentials are enabled.
- Remaining prerequisites: apply all migrations in order to a disposable/staging PostgreSQL database; run CI and end-to-end tests; choose and implement the selected gateway adapter; configure SMS only if account OTP is wanted; deploy API/database with HTTPS, backups, and secrets only after explicit approval.
- All changes remain on `feature/product-variants-smart-search`. No production deployment, live migration, real order, inventory mutation, or payment/refund transfer was performed.


## Final guest checkout and return workflow refinements (2026-12-19)
- Guest address creation now happens inside the same database transaction as order creation and stock reservation. If the order fails validation or stock locking, the guest address and order changes roll back together.
- Guest checkout validates the cart before creating customer/request records, supports Persian and Arabic numerals in Iranian mobile numbers, validates product/variant IDs, and reuses the same idempotency key when the guest form is retried.
- Admin orders identify guest versus account checkout.
- Return workflow now supports: initial review; physical receipt; explicit resalable/restock decision; resolution as refund, replacement, or store credit; manual refund recording with paid-order validation and a unique transfer reference; and audited closure for manually completed replacement/store-credit cases. Closed returns remain included in the purchased-quantity protection so they cannot be requested again.
- Manual refund, replacement, and store-credit controls record actions/references only. They do not send money, create a replacement shipment, or issue a spendable wallet balance automatically.
- GitHub Actions syntax checks passed on commit `bbc9944091b2dbfed65ebd48234778734afc642b`, covering the guest checkout, storefront, admin return controls, and backend JavaScript. The PostgreSQL migration-validation job for that commit was still running at the last check; full CI is not yet declared green.


## مدیریت پیشرفته محصولات — ۱۴۰۵/۰۹/۲۸

- پنل مدیریت به ابزار انتخاب چند محصول و تغییر گروهی قیمت پایه مجهز شد: قیمت ثابت، افزایش/کاهش مبلغ و افزایش/کاهش درصدی. هر تغییر در `admin_audit_logs` ثبت می‌شود و عملیات در تراکنش انجام می‌شود.
- خروجی Excel از محصولات دریافت‌شده در پنل اضافه شد.
- مدیریت برندها در پنل اضافه شد: ثبت، مشاهده و غیرفعال‌سازی امن.
- مدیریت فرهنگ ویژگی‌های اختصاصی در پنل اضافه شد؛ ویژگی‌های تعریف‌شده برای مشخصات محصولات قابل استفاده‌اند.
- ورود Excel/CSV از قبل وجود داشت و همچنان فقط محصولات جدید را وارد می‌کند؛ تکراری‌ها به‌روزرسانی خودکار نمی‌شوند. هر بسته مستقل است و بسته‌های قبلی پس از خطای بسته بعدی باقی می‌مانند.
- افزودن/ویرایش محصول، دسته‌بندی، تصاویر چندگانه با نشانی HTTPS، قیمت و ویژگی‌های اختصاصی از قبل در مسیرهای موجود قرار دارند. حذف محصول همچنان soft-disable است و سوابق پاک نمی‌شوند.
- محدودیت‌های باقی‌مانده: خروجی Excel فعلاً از فهرست دریافت‌شده در پنل (حداکثر ۱۰۰ مورد در هر دریافت) تهیه می‌شود؛ آپلود مستقیم فایل تصویر و پردازش دسته‌ای قیمت تنوع‌ها هنوز پیاده نشده‌اند.
- تغییرات روی شاخه توسعه‌اند؛ deploy و migration روی دیتابیس زنده انجام نشده است. CI run `50449194303` هنگام ثبت این یادداشت در صف اجرا بود.


## Optional product-detail display refinement (2026-12-19)
- Updated `prototype/product-detail.js` so the entire quick-information block is hidden when every optional field (brand, technical code, country of origin, stock) is absent.
- Original/list price and discount elements are individually hidden when there is no actual discount; the price row is hidden if no price value is available.
- The rating summary is hidden when there are no approved reviews, avoiding an empty-looking zero-star/zero-review row.
- Existing per-field hiding for missing country, brand, technical code, stock, description, specifications, reviews, and related products is preserved.
- This is a source change on the feature branch only. Browser verification and connected API testing remain pending; no deployment or database changes were made.


## Real motorcycle part sample image gallery (2026-12-19)
- Added `prototype/sample-images.html`, a static preview gallery with real product photographs for two brake-pad examples (SBS, TRW) and two headlight examples (Uno Minda HL-5253M, Yamaha FZ8 listing).
- Each photo links to its source product/manufacturer/seller page. The gallery explicitly states that images are samples, not yet linked to database products, that commercial republication rights must be checked, and that photo appearance does not establish motorcycle compatibility.
- Images are hotlinked from their source URLs; they have not been downloaded into repository storage. External hosts may change URLs or block hotlinking.
- No production product records, database rows, or customer-facing live catalog were changed. No deployment was performed.


## Product image library and rights tracking (2026-12-19)
- Added additive migration `database/migrations/20261223_product_image_library.sql`: active/archive flag, source-page URL, rights status (unverified, written permission, own photo, licensed), and rights note. Existing image rows remain active and are not deleted.
- Admin product image API now supports editing alt text, sort order, primary-image selection, and rights metadata. A separate archive action hides an image from the public gallery while preserving its database record; no hard-delete route was added.
- Adding a new primary image clears the primary flag on other active images for that product. Public product detail now returns active images only.
- Extended the product-detail admin tool with source URL and rights fields, image previews, primary selection, metadata editing, and safe archive controls.
- The sample gallery images remain demonstration-only and their commercial usage rights are not verified. Do not publish them as sellable product photography until permission is documented. Publicly accessible images are not automatically reusable; permission should cover commercial use, channels, edits, and duration. See source guidance: https://www.doba.com/blog/doba-guides-and-tools/tools-and-integrations/is-it-legal-to-use-supplier-product-images-for-dropshipping-39820 and https://www.eda.org.uk/support-and-resources/white-papers/.
- This is feature-branch source only. The new migration has not been applied to any live database; no product records were changed and no deployment was performed.

- The main `admin-live.html` product editor now also records a source-page URL and image-rights status/note for each additional gallery image; the dedicated detail admin tool supports preview, primary selection, metadata edits, and non-destructive archive.
- CI's inline-script syntax validation now includes `prototype/product-detail-admin.html`, and the disposable-PostgreSQL validation checks the new image metadata columns.
- Local parser checks passed for `server/src/product-detail-admin.js`, `server/src/product-detail.js`, and the inline script in `prototype/product-detail-admin.html`. GitHub Actions run status for the latest branch commits was not returned yet, so CI is not being claimed as passed.


## Direct product photo upload (2026-12-19)
- Added authenticated multipart endpoint `POST /api/admin/products/:id/images/upload` to the product detail admin router.
- Added Multer dependency and disk-backed storage. JPEG, PNG, and WebP are accepted, each limited to 8 MiB; the server checks actual file signatures against MIME type. SVG and other formats are rejected.
- Uploads are stored in `server/uploads/products` by default, configurable through `PRODUCT_IMAGE_UPLOAD_DIR`; `PUBLIC_BASE_URL` configures the canonical public API origin. Files are publicly served under `/uploads/products/`.
- Product detail admin page now supports selecting and uploading multiple photos from phone/computer, with progress/status, alt text, source page, usage-rights status and note. Uploads are sequential; successful earlier files remain if a later file fails.
- Product image cap remains 30 active images. First image becomes primary when product has no active primary image. Existing image records and archived files are not deleted.
- Production prerequisite: mount persistent storage for `PRODUCT_IMAGE_UPLOAD_DIR`, set `PUBLIC_BASE_URL` to the HTTPS API origin, and back up image files separately from PostgreSQL. Ephemeral storage is not suitable. No live server/storage is configured, so actual production upload is not yet available.
- Source code and UI changes are on the feature branch only; no deployment or production database changes were made.


## Reversible product-relation management (2026-12-19)
- Added additive migration `20261224_product_relations_archive.sql` with an `is_active` flag and an index. Existing product links remain active; no relation rows are deleted.
- Product detail reads now show only active links. Re-adding an archived relation reactivates the existing row through the existing upsert path.
- Admin panel now offers “خارج‌کردن از نمایش” for similar/complementary links. The API soft-deactivates the selected relation; it retains the database record for later recovery.
- Demo mode mirrors the interaction locally and clearly reports that it is not saved to the server.
- The migration workflow now checks for the new column. No production database migration or deployment was run.


## Archived image recovery (2026-12-19)
- Product detail admin API now returns both active and archived image metadata.
- Added an authenticated restore endpoint for archived images. It locks the product row, enforces the 30-active-image limit, and restores the image without deleting or duplicating its existing record. If the gallery has no active primary image, the restored image becomes primary.
- Admin panel now shows a separate archived-images section with a restore action. Demo mode mirrors archive and restore locally and labels those changes as non-persistent.
- No production migration or deployment was performed; this uses the existing additive image-library `is_active` column.

## Product gallery mobile interaction refinement (2026-12-20)
- Added touch-swipe navigation to the product image gallery and its enlarged lightbox, while leaving vertical page scrolling available.
- Fixed gallery state handling when selecting product variants: a variant-specific image can temporarily replace the main image, and switching to a variant without its own image restores the original product gallery instead of losing it.
- Lightbox image now follows gallery navigation so the enlarged image stays synchronized when swiping or using keyboard arrows.
- Change committed on `feature/product-variants-smart-search`. Source was re-fetched and the expected changes were confirmed. Automated CI status was not returned at the time of this update; browser/mobile runtime verification remains pending. No database, hosting configuration, product data, or deployed files were changed.

## Product editor validation refinement (2026-12-20)
- The main admin product form now rejects an empty selling-price field instead of silently converting it to zero. This matches the form's stated requirement that price is mandatory.
- Product stock remains optional and defaults to zero when left blank, as the form's helper text already promises.
- Persian/Arabic numerals are normalized before numeric validation for price and stock.
- The primary product image URL is now checked to require HTTPS, matching the validation already applied to additional gallery image URLs and image-source pages.
- Source change committed on `feature/product-variants-smart-search` and re-fetched to confirm the new validation. GitHub Actions/check status was not returned at the time of this update; browser form testing remains pending. No production deployment, database, product data, or hosting configuration was changed.


## Product detail and storefront cart key consistency (2026-12-20)
- Aligned live-catalog product cart keys across the product detail page and storefront listing. Products with a valid database product ID now use `product-{id}` in both places; demo cards without IDs retain the name-based fallback. Variant items continue to use `variant-{id}`.
- This prevents the same product being added from the listing and detail page as two separate cart lines solely because the pages used different keys. Existing cart contents are not deleted or rewritten, and order submission continues to send product/variant IDs for server-side price and stock validation.
- Source change is on the development branch only. Runtime browser testing and CI result remain pending; no deployment, database, or customer data was changed.
