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
- Customer cancellation rules, return requests, review submission, support tickets/messages, and wishlist.

### Orders, payment, shipping, returns
- Transactional order creation with product row locks, stock validation/decrement, stock movement records, immutable product price/name snapshots, and safe order numbering.
- Manual card-transfer payment evidence workflow using private object storage; never accept arbitrary public receipt URLs as proof.
- Online payment gateway adapter interface; actual gateway remains disabled until provider and private credentials are supplied.
- Shipping carrier/method management, shipments, tracking codes/URLs, delivery status, and shipping cost records.
- Return/refund workflow with eligibility rules, item quantity validation, admin review, inventory restock only after receipt, and refund audit trail.

### Catalog and merchandising
- Brands, product attributes/specifications, filterable attributes, product image gallery, related products, SEO metadata, and safe bulk import/export.
- Product reviews with moderation and verified-purchase checks.
- Homepage banners/content blocks with scheduling.
- Coupon campaigns with date windows, usage limits, per-customer limits, minimum basket, and maximum discount.

### Operations and finance
- Suppliers, purchase orders, partial/full receiving, purchase costs, and stock movement linkage.
- Cost basis and profit reporting that accounts for item cost, discount, shipping, payment fees, and refunds; do not claim profit until purchase-cost data is available.
- Sales/stock/customer reports and CSV export.
- Support ticket assignment, priorities, internal notes, and response history.
- Admin audit log for sensitive changes and permission-aware staff management.

### SEO, discovery, reliability
- Search/filter improvements, canonical URLs, metadata, structured product data, sitemap, robots, and search console setup.
- Torob feed/export with safe scheduled price/stock refresh after integration details are confirmed.
- Backups, restore drills, monitoring, rate limits, privacy controls, and security review.

## Implementation phases
1. Additive database foundation for brands/specifications, suppliers/purchasing, coupons, returns, reviews, support, shipments, banners, wishlists, and audit history.
2. Backend services and APIs, in small tested groups: audit logging and catalog metadata; coupon validation; purchasing/receiving; shipping; returns/refunds; reviews/support/wishlist; reporting.
3. Customer authentication and transactional checkout, after SMS/session design is selected. No fake OTP or insecure customer identity shortcut.
4. Storefront/admin UI changes only after showing screen proposals and receiving approval.
5. Integration and deployment planning; live SMS, payment gateway, private receipt storage, production database, and domain release require explicit provider/configuration choices and user approval.

## Current limitations
The current API has admin authentication and catalog/order/payment/customer/inventory management, but does not yet accept customer orders or run against a live database. The additive migration in `database/migrations/20261218_expand_store_features.sql` creates the supporting schema only; it does not by itself implement endpoints, UI, or activate any external service.
