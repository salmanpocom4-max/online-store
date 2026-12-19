# Online Store API

Backend API built with Node.js 20+, Express, and PostgreSQL.

## Setup
1. Install Node.js 20 or newer.
2. Run `npm install` in this directory.
3. Create a private `.env` from `.env.example`.
4. Create an empty PostgreSQL database.
5. Review and apply `../database/schema.sql` to that database.
6. Review and apply additive migrations in `../database/migrations/` in filename order. This includes catalog/operations/growth, product variants, search, customer identity, shipping quotes, product detail, and the checkout/returns/payment-attempt migration. The final migrations depend on earlier catalog and customer tables.
7. Set `DATABASE_URL`, `JWT_SECRET` (at least 32 characters), and the appropriate `CORS_ORIGIN` in the private server environment.
8. Run `npm start`.

## Create the first owner
Set these variables only in the private server environment: `ADMIN_NAME`, `ADMIN_PHONE`, and `ADMIN_PASSWORD` (at least 12 characters). Run `npm run create-owner` once. The script refuses to create an owner if any admin already exists. Remove the three `ADMIN_*` variables immediately after successful creation. Never put credentials in Git or send them in chat.

## Endpoints
- `GET /api/admin/categories` — authenticated category list with product counts.
- `GET /api/admin/brands`, `POST /api/admin/brands`, `PATCH /api/admin/brands/:id`, `DELETE /api/admin/brands/:id` — manage brands; delete is soft deactivation.
- `GET /api/admin/product-attributes`, `POST /api/admin/product-attributes` — manage the specification dictionary.
- `PUT /api/admin/products/:id/attributes` — transactionally add or update product specification values; omitted existing values are preserved.
- `GET /api/admin/audit-logs` — owner/manager access to catalog-change history.
- `GET /api/admin/suppliers`, `POST /api/admin/suppliers`, `PATCH /api/admin/suppliers/:id` — manage suppliers.
- `GET /api/admin/purchase-orders`, `POST /api/admin/purchase-orders` — create/list supplier purchase orders.
- `POST /api/admin/purchase-orders/:id/receive` — receive all or part of a purchase order; product stock and stock-movement history are updated in one transaction.
- `GET /api/admin/coupons`, `POST /api/admin/coupons`, `PATCH /api/admin/coupons/:id`, `DELETE /api/admin/coupons/:id` — manage percentage/fixed coupon campaigns, dates, minimum basket, usage limits, and soft deactivation.
- `GET /api/admin/returns`, `PATCH /api/admin/returns/:id/review`, `PATCH /api/admin/returns/:id/receive`, and `POST /api/admin/returns/:id/close` — list, review, record physical receipt, and close replacement/store-credit cases. Receipt records a per-item resolution and only restocks when the authorized manager explicitly confirms that the item is resalable.
- `POST /api/admin/returns/:id/refund` — records a manually completed refund only after physical receipt, paid-order validation, a bounded refund amount, and a real transfer reference. It does not initiate a bank transfer.
- `GET /api/admin/reviews` and `PATCH /api/admin/reviews/:id/moderate` — list and moderate product reviews.
- `GET /api/admin/brands`, `POST /api/admin/brands`, `PATCH /api/admin/brands/:id`, `DELETE /api/admin/brands/:id` — manage brands; delete is soft deactivation.
- `GET /api/admin/product-attributes`, `POST /api/admin/product-attributes` — manage the specification dictionary.
- `PUT /api/admin/products/:id/attributes` — add or update product specification values transactionally; omitted existing values are preserved.
- `POST /api/admin/categories` — create a category with an optional parent.
- `PATCH /api/admin/categories/:id` — edit category fields and prevent parent cycles.
- `DELETE /api/admin/categories/:id` — deactivate a category without deleting its data or products.
- `POST /api/guest/orders` — guest checkout without account registration or OTP; requires name, Iranian mobile number, delivery address, allowed current payment method, cart lines, and an `Idempotency-Key`. Stock and prices are revalidated on the server.
- `GET /api/health` — API and database health check.
- `GET /api/categories` — active categories.
- `GET /api/brands` — active brands for the storefront.
- `GET /api/products/:id/attributes` — public specifications for an active product.
- `GET /api/products/:id/attributes` — public specifications for an active product.
- `GET /api/products` — active products; supports `q`, `category`, `limit`, and `offset`.
- `POST /api/admin/login` — admin phone/password login; limited to five attempts per 15 minutes per IP.
- `GET /api/admin/products` — authenticated product list.
- `POST /api/admin/products` — create product.
- `POST /api/admin/products/bulk-price` — transactionally update the base prices of up to 100 selected active products (fixed, amount, or percentage operations); every changed price is written to the admin audit log.
- `POST /api/admin/products/import` — transactionally import a batch of 1–25 new products and create initial stock movements; duplicate SKU/slug or invalid references roll back the entire current batch. This endpoint does not update existing products.
- `PATCH /api/admin/products/:id` — edit product and record stock adjustments.
- `DELETE /api/admin/products/:id` — soft-disable product; it does not physically delete data.
- `GET /api/admin/orders` — authenticated order list; supports `status`, `q`, `limit`, and `offset`; includes whether checkout used a customer account or guest checkout.
- `PATCH /api/admin/orders/:id/status` — change an order status using the allowed workflow; records the approving admin when an order leaves review. Non-cancelled fulfillment transitions require customer acceptance of the shipping quote.
- `PATCH /api/admin/orders/:id/shipping-quote` — set the shipping fee in toman and send the quote to the customer for acceptance.
- `GET /api/admin/payments` — authenticated payment list; supports status and customer/order search.
- `PATCH /api/admin/payments/:id/review` — manually verify or reject pending card-transfer payments; verification requires the amount to match the order total.
- `GET /api/admin/customers` — authenticated customer list with search, order totals, and saved addresses.
- `PATCH /api/admin/customers/:id` — update a customer's display name without changing their phone number or order history.
- `GET /api/admin/inventory` — searchable inventory list; supports `low_stock=true` for products with five or fewer units.
- `GET /api/admin/inventory/:productId/history` — recent stock movement history for a product.
- `POST /api/admin/inventory/:productId/movements` — record incoming stock, returns, or a signed adjustment in one transaction; prevents negative stock.

Admin endpoints require `Authorization: Bearer <token>`. Login tokens expire after two hours. Product and brand/specification writes are restricted to owner, manager, and catalog roles. Admin passwords are stored as bcrypt hashes. SQL statements are parameterized.

## Important
This API code has not yet been deployed or tested against a staging database. Do not expose a production database until HTTPS, backups, environment secrets, and deployment settings are configured. Customer OTP and customer order/account APIs are implemented in source, but OTP remains disabled until a dedicated `CUSTOMER_OTP_PEPPER` and a provider-compatible SMS adapter are configured. Card-transfer review is implemented; online payment gateway callbacks and secure private receipt upload/storage are not implemented. SMS/email outbox delivery requires provider-specific adapter verification and private credentials. A separate connection-ready admin page is available at `prototype/admin-live.html`; it can check API health, log in, and read products, categories, orders, payments, customers, and inventory after the API is deployed. The existing demo admin page remains separate and continues to use browser-local sample data.


## Growth endpoints and configuration

- `GET /api/products/:id/related`: rule-based related products using shared category, brand, and product attributes.
- `GET /api/products/:id/reviews`: approved review list plus average rating and count. Customer review submission still requires verified customer authentication.
- `GET /sitemap.xml`: dynamic sitemap for active product/category slugs.
- `GET /robots.txt`: basic crawler rules and sitemap reference.
- Set `PUBLIC_SITE_URL` to the canonical public storefront origin before enabling sitemap discovery. It must be an HTTPS URL in staging/production.

The new additive migration `database/migrations/20261219_growth_features.sql` adds wholesale customer groups and price lists, notification templates/preferences/outbox, and exchange-rate snapshots. It does not configure a messaging provider, send messages, retrieve exchange rates, or enable foreign-currency checkout. Apply migrations only to a reviewed staging database when deployment is explicitly approved.


## Wholesale, support and notification administration APIs

- `GET/POST /api/admin/customer-groups`: create/list retail, wholesale, and partner groups.
- `GET /api/admin/wholesale-memberships` and `PATCH /api/admin/wholesale-memberships/:id/review`: review membership requests.
- `GET/POST /api/admin/wholesale-price-lists`: create tiered price lists with per-product minimum and pack quantities. Price resolution at checkout is not yet enabled.
- `GET /api/admin/support/tickets`, `GET /api/admin/support/tickets/:id/messages`, `POST /api/admin/support/tickets/:id/reply`, and `PATCH /api/admin/support/tickets/:id`: admin support inbox and replies. Customer ticket creation/authentication is still pending.
- `GET/POST /api/admin/notification-templates`: manage SMS/email templates; no delivery worker or provider is configured.
- `GET /api/currency-rates`: reads the latest stored IRR exchange-rate snapshots. No external FX feed is configured.

All these endpoints require `database/migrations/20261219_growth_features.sql` and the earlier feature migration. Do not treat stored rates as live until a verified provider and update process are configured.


## Product variants

- Apply the additive migration `database/migrations/20261219_product_variants.sql` after the base schema and existing feature migrations.
- `GET /api/products/:productId/variants` returns active purchasable variants for an active product.
- `GET /api/admin/products/:productId/variants` lists all variants for an existing product.
- `POST /api/admin/products/:productId/variants` creates a variant using `option_values` (for example `{"رنگ":"مشکی","سایز":"۴۲"}`), its own `price_toman`, `stock_quantity`, optional `sku`, and optional HTTPS `image_url`.
- `PATCH /api/admin/variants/:variantId` edits variant options, price, stock, image, SKU, or active state. Stock changes are recorded in the separate variant stock ledger.
- `DELETE /api/admin/variants/:variantId` soft-deactivates a variant; it does not erase the variant or its history.
- Exact option combinations are unique per product. A zero-stock variant remains visible to the storefront API so the customer UI can label it unavailable, but it must not be purchasable.
- The migration adds nullable variant references and immutable label/SKU snapshots to order items for future checkout integration. Customer checkout/order creation does not yet exist, so no real order can currently reserve or decrement variant stock.
- Existing simple products continue using their current product-level price and stock. Variant API and migration are source code only until reviewed migrations are applied to a staging database.


## Smart catalog search and filtering

- Apply `database/migrations/20261219_smart_search.sql` after the base schema and catalog feature migration. It enables PostgreSQL trigram matching, adds optional `products.country_of_origin`, and creates supporting indexes. It is additive only.
- `GET /api/products` supports `q`, `category`, `brand_id`, `min_price`, `max_price`, `in_stock=true|false`, `country`, `model`, `sort=price_asc|price_desc|popular|newest`, `limit`, and `offset`.
- Search checks product name, technical SKU, brand, category, country, product specification names/values (including model attributes), and active variant SKUs/options; trigram similarity provides typo tolerance.
- Price filtering/listing uses the lowest active variant price where variants exist, otherwise the simple product price. Availability checks variant stock when active variants exist.
- Popularity sorting uses quantities in paid/preparing/shipped/delivered orders; until real customer checkout data exists, it may be sparse.
- `GET /api/search/suggestions?q=...` returns matching product, category, and brand suggestions for autocomplete.
- UI autocomplete, filter controls, country/model fields in the product form, and cross-page search experience remain pending and require a reviewed design before changing the storefront or selected admin appearance.

## Customer account, checkout and service APIs

Customer identity and checkout are implemented in `src/customer-commerce.js` and mounted by the main API:
- `POST /api/customer/otp/request` — requests a six-digit SMS code (5-minute expiry; at most 3 requests per phone per 15 minutes).
- `POST /api/customer/otp/verify` — verifies the one-time code and returns a 30-day customer JWT.
- `GET /api/customer/me` and `GET/POST /api/customer/addresses` — customer profile and saved delivery addresses.
- `POST /api/customer/orders` — creates an order from server-side prices, locks stock rows, reserves product/variant stock transactionally, snapshots purchased lines, and requires an `Idempotency-Key` header. Only card transfer and cash on delivery are accepted; online gateway payment is deliberately not enabled.
- `GET /api/customer/orders` — customer order history, shipping quote status and final totals.
- `POST /api/customer/orders/:id/shipping-quote` — accept or reject the store's shipping fee.
- `POST /api/customer/orders/:id/cancel` — cancel an unpaid order in an eligible early state; reserved stock is released by the database trigger.
- `POST /api/customer/support/tickets`, `GET /api/customer/support/tickets`, `GET /api/customer/support/tickets/:id/messages`, and `POST /api/customer/support/tickets/:id/reply` — customer support requests and authenticated conversation replies.
- `POST /api/customer/reviews` — review submission only for a product line in a delivered order; reviews are pending moderation.
- `POST /api/customer/returns` — request return of quantities from a delivered order; approval, inspection, refund and restocking remain separate admin operations.
- `GET /api/customer-groups` and `POST /api/customer/wholesale-memberships` — list active wholesale/partner groups and request membership; approval is still required.

Configure the following only in the private server environment:
- `CUSTOMER_OTP_PEPPER`: a random secret of at least 32 characters, separate from the JWT secret.
- `SMS_PROVIDER_URL`: HTTPS endpoint for the selected SMS provider.
- `SMS_PROVIDER_TOKEN`: private bearer token. The generic adapter sends JSON `{ "to": "+989...", "message": "..." }`; adapt the provider contract before enabling if the provider expects another format.
- `JWT_SECRET`: at least 32 characters, used to sign customer and admin tokens.

If SMS settings are absent, OTP requests fail closed with HTTP 503; no test code or SMS bypass is exposed. The final additive migration `20261219_z_customer_identity.sql` creates OTP challenges, order idempotency records, stock reservations, a cancellation-release trigger, and a uniqueness guard for verified-purchase reviews. When an order is cancelled, reserved stock is restored transactionally by the database trigger; when fulfillment begins, the reservation is marked consumed.

This is source implementation only. The migration has not been applied, no SMS provider credentials are configured, and no live order/payment has been accepted. The storefront now has an OTP account dialog, saved-address form, and live-catalog checkout UI wired to these endpoints. Customer return/review/support/wholesale screens are connected to the customer API. The complete customer flow still needs browser and staging tests.


The additive migration `20261220_shipping_quotes.sql` adds a shipping-quote state and optional note to orders. New customer orders wait for the store to set a shipping fee; the customer must accept the quote before the admin can move the order into payment/fulfillment. Existing orders retain their current totals and are marked accepted for backward compatibility. The migration is not applied until explicitly approved for staging.


## Progressive Web App (PWA)
The storefront includes a web app manifest, SVG app icon, and a service worker for an offline static shell. The service worker caches only the storefront HTML/CSS/JavaScript/manifest/icon and deliberately bypasses all API requests, so customer accounts, orders, payments, and other private data are never cached for offline use. PWA installation requires HTTPS and a hosting origin that permits service workers. This does not replace a native Android/iOS application.


## Notification delivery worker
The queue worker is available with `npm run worker:notifications`. It claims queued messages with PostgreSQL row locks (`SKIP LOCKED`), sends them through configured HTTPS JSON endpoints, records provider message IDs, and retries failures with capped exponential backoff. It only sends messages already placed in `notification_outbox`; order confirmation SMS is queued only when an active `order.created` SMS template exists and transactional SMS preference is enabled.

Configure privately:
- `SMS_DELIVERY_URL` and `SMS_DELIVERY_TOKEN` for SMS outbox delivery.
- `EMAIL_DELIVERY_URL` and `EMAIL_DELIVERY_TOKEN` for email outbox delivery.
- `NOTIFICATION_POLL_MS` optionally controls idle polling (minimum 1 second).

The generic worker posts JSON `{ "to": "...", "subject": "...", "message": "..." }` with bearer authorization. Adapt the provider adapter to the exact selected vendor contract before enabling it. This worker is not running on any server yet, and no provider credentials are configured.


## Guest checkout, returns and online payment preparation

- Guest checkout creates or reuses the customer record by normalized Iranian mobile number, stores the delivery address, and creates the order through the same transactional price/stock reservation path as account checkout. No OTP or customer account login is required at checkout. The phone number can later be verified through the normal OTP flow to access order history.
- Guest order creation is rate-limited per IP and protected by an idempotency key. Guest/account origin is stored on the order for admin reporting. Apply `database/migrations/20261222_checkout_returns_payments.sql` before using the new route or return lifecycle fields.
- Return lifecycle: approve request → record physical receipt and resolution → optionally restock only after an explicit resalable-item confirmation → record a manually completed refund with a real transfer reference. The system never claims to transfer money automatically.
- Online payment remains disabled. `database/migrations/20261222_checkout_returns_payments.sql` creates provider-neutral payment-attempt storage. See `PAYMENT_GATEWAY.md` for the backend adapter contract, currency handling, callback verification, and secret-management requirements. Zarinpal is only a possible provider; no merchant credentials or provider-specific behavior are assumed.
- No migration has been applied to a live database, no gateway credentials have been configured, and no production deployment has occurred.

## Product image uploads
- Admin endpoint: `POST /api/admin/products/:id/images/upload` using multipart form field `image`; optional fields: `alt_text`, `source_url`, `rights_status`, `rights_note`, `sort_order`, and `is_primary`.
- Allowed image formats are JPEG, PNG, and WebP only; each file is limited to 8 MiB. The server checks the file signature as well as the declared MIME type. SVG and arbitrary file uploads are not accepted.
- Files are stored outside the database in `server/uploads/products` by default. Configure `PRODUCT_IMAGE_UPLOAD_DIR` to a persistent mounted directory in production. Configure `PUBLIC_BASE_URL` to the canonical HTTPS API origin when behind a reverse proxy or load balancer.
- Public image URLs are served under `/uploads/products/`. Back up this directory together with PostgreSQL; database backups alone do not include image bytes. Do not use ephemeral container storage for production uploads.
- Archived images are hidden from the product gallery but their files and database records are intentionally retained. No image cleanup or hard-delete job is enabled.

## Admin account management

- `GET /api/admin/admins` — owner-only list of admin accounts; password hashes are never returned.
- `POST /api/admin/admins` — owner-only account creation; accepts `full_name`, `phone`, `password` (minimum 12 characters), and one of `owner`, `manager`, `catalog`, `orders`, `warehouse`, or `support`.
- `PATCH /api/admin/admins/:id` — owner-only update of name, phone, role, active state, or password. Account changes are written to `admin_audit_logs`.
- `GET /api/admin/admin-activity` — owner/manager access to recent admin audit records, with `limit` and `offset` pagination.

The last active owner cannot be demoted or deactivated; an owner cannot deactivate or demote their own account. Disabling an account takes effect on its next authenticated request because admin status and role are re-read for each request. `POST /api/admin/logout` increments the account's `token_version`, immediately invalidating all of that admin's active JWT sessions. The additive migration `20270101_admin_session_revocation.sql` adds the version field; after applying it, existing JWTs without a session version are treated as version 0 until revoked. The staff management UI is available under the owner-only «کارکنان و دسترسی‌ها» tab. These endpoints and UI are source-code additions only until deployed and tested against a staging database.

## نقش‌ها و محدودیت‌های پنل کارکنان

سطح دسترسی در API سمت سرور کنترل می‌شود؛ پنهان‌کردن دکمه‌ها در پنل فقط برای ساده‌ترشدن محیط کار است و جایگزین کنترل سمت سرور نیست.

- `owner`: دسترسی کامل مدیریتی، کارکنان و گزارش‌های مالی.
- `manager`: مدیریت روزمره، سفارش‌ها، کالاها، انبار و گزارش‌های مدیریتی؛ بدون مدیریت حساب کارکنان.
- `catalog`: کالاها، تنوع‌ها، دسته‌بندی‌ها، برندها و دیدگاه‌ها؛ بدون سفارش‌ها، پرداخت‌ها، انبار و گزارش سود.
- `orders`: سفارش‌ها، پرداخت‌های دستی، مرجوعی‌ها و اطلاعات لازم مشتری؛ بدون تغییر کالا یا گزارش مالی.
- `warehouse`: عملیات انبار و موجودی و ثبت دریافت کالای مرجوعی؛ در API تنوع‌ها فقط `stock_quantity` قابل تغییر است و قیمت محصول/تنوع از پاسخ‌های مدیریتی انبار حذف می‌شود.
- `support`: مشتریان، دیدگاه‌ها و مشاهده مرجوعی‌ها به‌صورت فقط‌خواندنی؛ بدون تأیید، دریافت، بازپرداخت یا بستن مرجوعی و بدون دسترسی به پرداخت‌ها و گزارش‌های مالی.

قیمت خرید، بهای تمام‌شده و سود فقط در APIهای مالی مجاز برای مدیر اصلی و مدیر مجموعه باقی می‌مانند و در APIهای مشتری ارائه نمی‌شوند.


## گزارش و فیلتر سوابق فعالیت کارکنان
- مسیر `GET /api/admin/admin-activity` فقط برای نقش‌های `owner` و `manager` فعال است.
- گزارش بر اساس تاریخ شروع و پایان، نام کارمند و نوع رویداد فیلتر می‌شود؛ تاریخ پایان نیز به‌صورت کامل در بازه لحاظ می‌شود.
- خروجی صفحه‌بندی‌شده است: حداکثر ۱۰۰ مورد در هر درخواست، همراه با تعداد کل نتایج.
- پنل مدیریت فیلترها، پاک‌کردن فیلترها و دریافت صفحه بعد را دارد.
- سوابق شامل عملیات حساب کارکنان، ثبت/ویرایش/غیرفعال‌سازی محصول و تنوع و تغییر وضعیت سفارش است؛ گردش موجودی در سوابق مستقل انبار نیز نگهداری می‌شود.
- این گزارش گزارش حسابرسی است، نه محاسبه بهره‌وری یا حقوق کارکنان؛ رویدادهایی که هنوز در سامانه audit ثبت نمی‌شوند در آن ظاهر نخواهند شد.

## گزارش یکپارچه سوابق عملیات کارکنان
- API سوابق کارکنان از جدول موجود `admin_audit_logs` استفاده می‌کند و برای مشاهده فقط به نقش‌های owner و manager اجازه می‌دهد.
- بررسی، دریافت فیزیکی، ثبت بازپرداخت و بستن درخواست مرجوعی از قبل در این جدول ثبت می‌شوند؛ برای جلوگیری از رکورد تکراری، گردش‌های مرجوعی دوباره ثبت نمی‌شوند.
- تغییر واقعی شرکت حمل‌ونقل، کد رهگیری یا لینک رهگیری با snapshot قبل/بعد در همان تراکنش به‌روزرسانی سفارش ثبت می‌شود؛ ذخیره مجدد اطلاعات یکسان رویداد ممیزی جدید نمی‌سازد.
- اصلاح دستی موجودی محصول با مقدار قبل/بعد، مقدار تغییر، دلیل و شناسه گردش انبار ثبت می‌شود. دریافت خرید و مرجوعی از رویدادهای موجود خود استفاده می‌کنند.
- فیلتر نوع فعالیت پنل شامل رویدادهای ارسال، مرجوعی، اصلاح موجودی، دریافت سفارش خرید و به‌روزرسانی گروهی محصول است.
- snapshotهای این گزارش برای این رویدادها شامل بهای خرید، هزینه واحد یا سود نیستند. گزارش همچنان حسابرسی عملیات است، نه سنجش کامل بهره‌وری.
- آزمون واقعی PostgreSQL و staging و نتیجه CI باید جداگانه بررسی شوند.

## Audit trail for variant stock
- Variant stock adjustments continue to create exactly one row in `variant_stock_movements` and one existing audit event; stock-only edits are classified as `variant.stock_adjustment`, while combined catalog/stock edits remain `variant.update`.
- The audit snapshot includes the stock movement note and movement ID when stock changes. The audit insert and stock movement share the same database transaction.
- Positive initial stock set during single or bulk variant creation is recorded as `variant.initial_stock` with a link to its movement row. A zero initial quantity does not create a movement or audit event.
- The admin activity report filters these two events separately. This is an audit view, not a replacement for the detailed variant movement history endpoint.

## گزارش گردش واقعی موجودی
- در پنل سوابق کارکنان، منبع گزارش را می‌توان بین «سوابق عملیات کارکنان» و «گردش واقعی موجودی انبار» تغییر داد.
- گزارش گردش موجودی، رکوردهای `stock_movements` و `variant_stock_movements` را با `UNION ALL` در یک فهرست زمان‌بندی‌شده نشان می‌دهد؛ محصول و تنوع، کد کالا، نوع گردش، مقدار تغییر، دلیل، نام کارمند و زمان ثبت نمایش داده می‌شود.
- فیلتر تاریخ شروع/پایان، نام کارمند و نوع گردش روی هر دو منبع اعمال می‌شود؛ صفحه‌بندی حداکثر ۱۰۰ رکورد دارد.
- گزارش فقط سوابق گردش واقعی انبار را می‌خواند و به `admin_audit_logs` نمی‌پیوندد؛ بنابراین اصلاح موجودی که هم در گردش انبار و هم در ممیزی ثبت شده، دوبار در این گزارش شمرده نمی‌شود.
- بهای خرید، قیمت فروش، هزینه و سود در پاسخ این گزارش وجود ندارد. دسترسی endpoint فقط برای owner و manager است.
- فیلترهای شناخته‌شده فعلی: موجودی اولیه، ورود از خرید، اصلاح دستی و بازگشت مرجوعی؛ با انتخاب «همه گردش‌ها» انواع دیگر ثبت‌شده نیز قابل مشاهده‌اند.

## گزارش موجودی اول و پایان دوره
- endpoint مدیریتی `GET /api/admin/inventory-summary` فقط برای owner و manager فعال است و به تاریخ شروع و پایان معتبر نیاز دارد.
- موجودی هر ردیف بر پایه موجودی فعلی و دفتر گردش محاسبه می‌شود: موجودی پایان دوره = موجودی فعلی منهای خالص گردش‌های بعد از پایان دوره؛ موجودی اول دوره = موجودی پایان دوره منهای خالص گردش‌های خود دوره.
- ورودی و خروجی با علامت مثبت/منفی گردش‌ها محاسبه می‌شوند؛ اصلاحات دستی به‌صورت خالص جداگانه گزارش می‌شوند.
- محصولات دارای تنوع، فقط از موجودی هر تنوع محاسبه می‌شوند؛ موجودی والد به‌عنوان قلم مستقل شمرده نمی‌شود. کلید نوع قلم نیز از برخورد شناسه محصول و تنوع جلوگیری می‌کند.
- گزارش شامل تعداد قلم‌ها و جمع موجودی اول، ورودی، خروجی، خالص اصلاحات و موجودی پایان است؛ جست‌وجوی نام/SKU و صفحه‌بندی نیز دارد.
- محاسبه متکی به کامل بودن گردش‌های ثبت‌شده از زمان ایجاد موجودی است؛ برای داده‌های واردشده قدیمی که گردش مبنا ندارند، تطبیق اولیه لازم است. هیچ بهای خرید، قیمت یا سودی در این API نیست.
