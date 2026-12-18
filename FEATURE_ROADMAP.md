# Store Feature Roadmap

Updated: 2026-12-18

This roadmap expands the approved custom Persian RTL ecommerce project. It is additive: existing storefront, model-2 admin concept, APIs, schema, and demo previews must be preserved. No visual redesign is authorized until the proposed screen is shown to the user and approved. No production deployment, real gateway, SMS sending, or destructive database operation is authorized by this roadmap.

## Delivery principles
- Implement real server-side behavior, not decorative admin buttons.
- Use PostgreSQL transactions and row locks for stock, coupons, refunds, and purchasing.
- Derive all prices, discounts, permissions, and state transitions on the server.
- Keep secrets out of the public Git repository; use environment variables and private storage.
- Add tests and update API documentation for each feature group.
- Keep customer data private and minimize access by staff role.
- Preserve all existing data; schema changes must be additive migrations.

## Complete target scope

### Customer storefront and account
- Customer phone verification and secure sessions (SMS provider selection/configuration is a later external decision).
- Customer profile, multiple delivery addresses, order history, order details, invoices, and order tracking.
- Cart persistence, server-priced checkout, coupon validation, shipping quotation by store manager, and duplicate-submit protection.
- Customer cancellation rules, return requests, verified-purchase review submission with star ratings, support tickets/messages, online chat, and wishlist.
- Automated transactional notifications by SMS and email (order received, payment status, shipment/tracking, delivery, return updates, password/login security), using templates, retry queue, delivery logs, consent/preferences, and opt-out where legally required.

### Orders, payment, shipping, returns
- Transactional order creation with product row locks, stock validation/decrement, stock movement records, immutable product price/name snapshots, and safe order numbering.
- Manual card-transfer payment evidence workflow using private object storage; never accept arbitrary public receipt URLs as proof.
- Online payment gateway adapter interface; actual gateway remains disabled until provider and private credentials are supplied.
- Shipping carrier/method management, shipments, tracking codes/URLs, delivery status, and shipping cost records.
- Wholesale and shopkeeper cooperation: application and manual approval, customer business profiles, tiered/contract price lists, minimum order quantities, carton/pack quantities, bulk order workflow, and separate wholesale permissions.
- Return/refund workflow with eligibility rules, item quantity validation, admin review, inventory restock only after receipt, and refund audit trail.

### Catalog and merchandising
- Brands, product attributes/specifications, filterable attributes, product image gallery, related-product recommendations, SEO metadata, and safe bulk import/export.
- Product ratings and review summaries on product pages; only verified buyers may submit purchase-verified reviews, with moderation and anti-spam controls.
- Product reviews with moderation and verified-purchase checks.
- Homepage banners/content blocks with scheduling.
- Coupon campaigns with date windows, usage limits, per-customer limits, minimum basket, and maximum discount.

### Operations and finance
- Suppliers, purchase orders, partial/full receiving, purchase costs, and stock movement linkage.
- Cost basis and profit reporting that accounts for item cost, discount, shipping, payment fees, and refunds; do not claim profit until purchase-cost data is available.
- Sales/stock/customer reports and CSV export.
- Support ticket assignment, priorities, internal notes, response history, and an online chat channel. Start with persistent support conversations/tickets; add live chat/presence only with a reliable realtime service and moderation/retention controls.
- Admin audit log for sensitive changes and permission-aware staff management.

### SEO, discovery, reliability
- Search/filter improvements, canonical URLs, metadata, structured product data, sitemap, robots, and search console setup.
- Torob feed/export with safe scheduled price/stock refresh after integration details are confirmed.
- Rubika integration through a provider/API adapter only after its official supported API, bot/business permissions, and message rules are verified. Possible scope: order notifications, support handoff, and product links; do not store account credentials in source code.
- Multi-currency foundation with Toman as the accounting/base currency, explicit exchange-rate source and timestamp, controlled price rounding, and display in additional currencies. Foreign-currency checkout stays disabled until supported payment, settlement, tax, and legal requirements are confirmed.
- Mobile experience: make the storefront responsive and API-first now; evaluate an installable PWA before commissioning native Android/iOS apps.
- Backups, restore drills, monitoring, rate limits, privacy controls, and security review.

## Implementation phases
1. Additive database foundation for brands/specifications, suppliers/purchasing, coupons, returns, reviews, support, shipments, banners, wishlists, and audit history.
2. Backend services and APIs, in small tested groups: audit logging and catalog metadata; coupon validation; purchasing/receiving; shipping; returns/refunds; reviews/support/wishlist; reporting.
3. Customer authentication and transactional checkout, after SMS/session design is selected. No fake OTP or insecure customer identity shortcut.
4. Wholesale customer approval and pricing rules, shipping/tracking, return completion, and refund workflows.
5. Customer-facing reviews, support conversations/live chat, related-product recommendations, SEO rendering, and notification templates/queues.
6. External integrations: SMS/email provider, Rubika official API if available and authorized, Torob, and optional exchange-rate source. Each integration requires provider verification and private credentials.
7. Storefront/admin UI changes only after showing screen proposals and receiving approval.
8. PWA/mobile app evaluation, then deployment planning; live SMS, email, Rubika, payment gateway, private receipt storage, production database, and domain release require explicit provider/configuration choices and user approval.

## Current limitations
The current API has admin authentication and catalog/order/payment/customer/inventory management, but does not yet accept customer orders or run against a live database. The additive migration in `database/migrations/20261218_expand_store_features.sql` creates the supporting schema only; it does not by itself implement endpoints, UI, or activate any external service.


## Additional user-requested growth features (2026-12-19)
The user asked to include the following in the target scope:
- Customer reviews and star ratings: verified-purchase submission, moderation, anti-spam, and product rating aggregates.
- Online chat and customer support: persistent ticket/conversation history first; realtime chat only after selecting a dependable service.
- Rubika connection: verify official supported APIs and permissions before implementing; possible order alerts, support handoff, and product links.
- Related-product recommendations: begin with rule-based suggestions (same category/brand/attributes and frequently bought together when sufficient data exists); do not imply AI personalization before data and consent exist.
- Wholesale/shopkeeper sales: approval workflow, customer groups, tiered price lists, minimum order quantities, pack sizes, and wholesale order handling.
- Multi-currency: Toman remains the accounting/base currency; other currencies may be displayed using a documented exchange-rate source and timestamp. Foreign-currency checkout is not enabled until payment settlement, tax, and legal handling are confirmed.
- Mobile app later: prioritize responsive/API-first storefront and evaluate PWA before native apps.
- SEO: canonical URLs, metadata, structured data, sitemap, robots, category/product landing pages, and performance/accessibility basics.
- Automated SMS/email: event-based templates, queue/retry, delivery logs, preferences/consent, and opt-out where required. No provider is selected and no messages are sent yet.
These are roadmap requirements, not completed features. No visual changes, provider connections, production deployment, or live messaging were performed.


## Implementation progress (2026-12-19)
- Implemented first rule-based related-product API and public approved-review/rating read API.
- Implemented dynamic sitemap and robots endpoints; `PUBLIC_SITE_URL` is required for canonical sitemap URLs.
- Added schema foundation for wholesale groups/pricing, notification preferences/templates/queue, and exchange-rate snapshots.
- Customer review submission, wholesale approval/price resolution, support conversations, actual SMS/email delivery, Rubika, live FX feeds, and frontend SEO metadata remain unimplemented and are not represented as complete.


## Additional backend progress (2026-12-19)
- Added admin APIs for wholesale customer groups, membership approval/rejection/suspension, and wholesale price-list creation with minimum and pack quantities.
- Added an admin support inbox with ticket history, replies, internal notes, assignment, priority, and status updates.
- Added SMS/email template administration and read access to stored exchange-rate snapshots.
- Still pending: customer-side authenticated membership/ticket/review workflows, server-side wholesale price calculation at checkout, actual notification delivery worker/providers, verified live FX feed, and Rubika integration.


## Smart search and discovery requirements (2026-12-19)
The target storefront search experience includes product-name and technical-code lookup, brand/model/category search, typo-tolerant matching, autocomplete suggestions, related products, price/availability/brand/country filters, and sorting by price, popularity, and newest. Backend foundation now exists for catalog search and suggestions; related products have a separate rule-based API. Search UI, filter controls, and cross-page integration remain pending and must follow an approved storefront design.
