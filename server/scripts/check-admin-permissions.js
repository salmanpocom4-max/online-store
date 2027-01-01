const fs = require('node:fs');
const assert = require('node:assert/strict');

const index = fs.readFileSync('server/src/index.js', 'utf8');
const variants = fs.readFileSync('server/src/variants.js', 'utf8');
const adminUi = fs.readFileSync('prototype/admin-live.html', 'utf8');
const operations = fs.readFileSync('server/src/operations-extra.js', 'utf8');
const customerCommerce = fs.readFileSync('server/src/customer-commerce.js', 'utf8');
const storefrontScript = fs.readFileSync('prototype/app.js', 'utf8');
const analyticsAdmin = fs.readFileSync('server/src/analytics-admin.js', 'utf8');
const customerTicketRoute = customerCommerce.slice(
  customerCommerce.indexOf("router.post('/api/customer/support/tickets'"),
  customerCommerce.indexOf("router.get('/api/customer/orders'")
);
assert.ok(customerTicketRoute.includes('SELECT id FROM orders WHERE id=$1 AND customer_id=$2'));
assert.ok(customerTicketRoute.includes('!/^[1-9]\\d*$/'));
assert.ok(customerTicketRoute.indexOf('SELECT id FROM orders') < customerTicketRoute.indexOf('INSERT INTO support_tickets'));
const customerOrdersRoute = customerCommerce.slice(
  customerCommerce.indexOf("router.get('/api/customer/orders'"),
  customerCommerce.indexOf("router.post('/api/customer/orders/:id/shipping-quote'")
);
assert.ok(customerOrdersRoute.includes("'actor_type',h.actor_type,'created_at',h.created_at"));
assert.ok(!customerOrdersRoute.includes("'note',h.note"));

assert.doesNotMatch(customerOrdersRoute, /cost_price_toman|cost_unit_price_snapshot_toman|known_cost_toman|profit_toman/,
  'Customer order API must never expose purchase cost or profit fields');
const customerInvoice = storefrontScript.slice(
  storefrontScript.indexOf('function printCustomerInvoice('),
  storefrontScript.indexOf('async function respondToShippingQuote(', storefrontScript.indexOf('function printCustomerInvoice('))
);
assert.ok(customerInvoice.length > 0, 'Customer invoice renderer must exist');
assert.doesNotMatch(customerInvoice, /cost_price_toman|cost_unit_price_snapshot_toman|known_cost_toman|profit_toman/,
  'Customer invoice must never render purchase cost or profit');
assert.match(customerInvoice, /shipping_quote_status/,
  'Customer invoice must distinguish shipping quote states');
assert.match(analyticsAdmin, /router\.get\('\/api\/admin\/reports\/profit', requireAdmin, managers/,
  'Profit report must be restricted to owner and manager roles');
assert.match(analyticsAdmin, /router\.patch\('\/api\/admin\/orders\/:id\/financial-costs', requireAdmin, managers/,
  'Internal order costs must be restricted to owner and manager roles');




assert.match(index, /req\.admin\.role === 'warehouse'[\s\S]{0,180}price_toman/);
assert.match(index, /دلیل تغییر را وارد کن/);
assert.match(index, /product\.update','product'/);
assert.match(index, /product\.create','product'/);
assert.match(index, /product\.deactivate','product'/);
assert.match(index, /order\.status_change','order'/);
assert.match(index, /inventory\.adjustment','product'/);
assert.match(adminUi, /order\.status_change/);
assert.match(adminUi, /order\.shipment_update/);
assert.match(adminUi, /variant\.stock_adjustment/);
assert.match(adminUi, /variant\.initial_stock/);
assert.match(adminUi, /return\.receive/);
assert.match(adminUi, /inventory\.adjustment/);
assert.match(operations, /return\.receive/);
const shipping = fs.readFileSync('server/src/shipping-quotes.js', 'utf8');
assert.match(shipping, /order\.shipment_update/);
assert.match(shipping, /before_data,after_data/);
assert.match(shipping, /const shipmentEvent = await client\.query/);
assert.match(shipping, /RETURNING id/);
assert.match(shipping, /Number\(shipmentEvent\.rows\[0\]\.id\)/);
assert.match(index, /stock_change_note/);
assert.match(variants, /variant\.update','product_variant'/);
assert.match(variants, /variant\.stock_adjustment/);
assert.match(variants, /variant\.initial_stock/);
assert.match(variants, /stock_change_note|stockMovement\.note/);
assert.match(variants, /variant\.deactivate','product_variant'/);
assert.match(variants, /req\.admin\.role === 'warehouse'[\s\S]{0,180}stock_quantity/);
assert.match(variants, /برای تغییر موجودی تنوع، دلیل تغییر را وارد کن/);
assert.match(variants, /\/api\/admin\/variants\/:variantId\/history/);
assert.match(adminUi, /function applyRoleNavigation\(role\)/);
assert.doesNotMatch(adminUi, /\$\('productTools'\)\.classList\.remove\('hidden'\)/);
assert.match(adminUi, /currentAdmin\?\.role==='support'\)actions='فقط مشاهده'/);
assert.match(adminUi, /warehouse:\['inventory','counting','purchases','returns'\]/);
assert.match(adminUi, /currentAdmin\?\.role==='warehouse'\)actions=item\.status==='approved'/);
assert.match(operations, /\/api\/admin\/returns\/:id\/review',requireAdmin,allowRoles\('owner','manager','orders'\)/);
assert.match(operations, /\/api\/admin\/returns\/:id\/refund',requireAdmin,allowRoles\('owner','manager','orders'\)/);
const returnReviewRoute = operations.slice(
  operations.indexOf("router.patch('/api/admin/returns/:id/review'"),
  operations.indexOf("router.patch('/api/admin/returns/:id/receive'")
);
assert.match(returnReviewRoute, /ORDER BY order_item_id/);
assert.match(returnReviewRoute, /FROM order_items WHERE id=\$1 AND order_id=\$2 FOR UPDATE/);

const adminManagement = fs.readFileSync('server/src/admin-management.js', 'utf8');
assert.match(adminManagement, /\/api\/admin\/admin-activity/);
assert.match(adminManagement, /req\.query\.from/);
assert.match(adminManagement, /req\.query\.to/);
assert.match(adminManagement, /req\.query\.staff/);
assert.match(adminManagement, /req\.query\.action/);
assert.match(adminManagement, /source === 'inventory'/);
assert.match(adminManagement, /FROM stock_movements sm/);
assert.match(adminManagement, /FROM variant_stock_movements vm/);
assert.match(adminManagement, /jsonb_build_object\('item_name'/);
assert.match(adminUi, /activitySource/);
assert.match(adminUi, /گردش واقعی موجودی انبار/);
assert.match(adminManagement, /\/api\/admin\/inventory-summary/);
assert.match(adminManagement, /allowRoles\('owner', 'manager'\)/);
assert.match(adminManagement, /net_after_period/);
assert.match(adminManagement, /net_during_period/);
assert.match(adminManagement, /GROUP BY item_type,item_id/);
assert.match(adminManagement, /m.item_type=i.item_type AND m.item_id=i.item_id/);
assert.match(adminUi, /inventorySummaryFrom/);
assert.match(adminUi, /inventorySummaryTo/);
assert.match(adminUi, /موجودی پایان دوره/);
const inventorySummaryRoute = adminManagement.slice(adminManagement.indexOf("router.get('/api/admin/inventory-summary'"));
assert.doesNotMatch(inventorySummaryRoute, /cost_price_toman|cost_unit_price|profit/);
assert.match(adminManagement, /allowRoles\('owner', 'manager'\)/);
assert.match(adminUi, /activityFrom/);
assert.match(adminUi, /activityTo/);
assert.match(adminUi, /activityStaff/);
assert.match(adminUi, /activityAction/);
assert.match(adminUi, /nextAdminActivityButton/);


const inventoryCounts = fs.readFileSync('server/src/inventory-counts.js', 'utf8');
const inventoryCountMigration = fs.readFileSync('database/migrations/20270102_physical_inventory_counts.sql', 'utf8');
assert.match(index, /createInventoryCountsRouter/);
assert.match(index, /app\.use\(createInventoryCountsRouter/);
assert.match(inventoryCounts, /allowRoles\('owner', 'manager'\)/);
assert.match(inventoryCounts, /\/api\/admin\/inventory-counts/);
assert.match(inventoryCounts, /counted_quantity/);
assert.match(inventoryCounts, /status !== 'draft'/);
assert.match(inventoryCounts, /inventory\.count_finalize/);
assert.match(inventoryCounts, /stock_movements/);
assert.match(inventoryCounts, /variant_stock_movements/);
assert.match(inventoryCounts, /موجودی یکی از کالاها بعد از شروع شمارش تغییر کرده است/);
assert.doesNotMatch(inventoryCounts, /cost_price_toman|cost_unit_price|profit/);
assert.match(inventoryCountMigration, /CREATE TABLE IF NOT EXISTS inventory_count_sessions/);
assert.match(inventoryCountMigration, /CREATE TABLE IF NOT EXISTS inventory_count_items/);
assert.match(adminUi, /physicalInventoryCountPanel/);
assert.match(adminUi, /createPhysicalCountButton/);
assert.match(adminUi, /finalizePhysicalCountButton/);
assert.match(adminUi, /تأیید نهایی و اعمال اختلاف‌ها/);

console.log('Admin role, stock safeguards and physical count assertions passed.');

const supplierSyncSource = fs.readFileSync('server/src/supplier-sync.js', 'utf8');
const supplierSyncMigration = fs.readFileSync('database/migrations/20270110_supplier_sync.sql', 'utf8');
assert.match(index, /createSupplierSyncRouter/);
assert.match(index, /startSupplierSyncWorker/);
assert.match(supplierSyncSource, /sellingPrice/);
assert.match(supplierSyncSource, /100 \+ markup/);
assert.match(supplierSyncSource, /pg_try_advisory_lock/);
assert.match(supplierSyncSource, /pg_advisory_xact_lock/);
assert.match(supplierSyncSource, /products SET price_toman/);
assert.match(supplierSyncSource, /interval_minutes/);
assert.match(supplierSyncMigration, /CREATE TABLE IF NOT EXISTS supplier_sync_connections/);
assert.match(supplierSyncMigration, /CREATE TABLE IF NOT EXISTS supplier_sync_products/);
assert.match(supplierSyncMigration, /ON DELETE RESTRICT/);
const supplierSyncCursorMigration = fs.readFileSync('database/migrations/20270111_supplier_sync_pagination_cursor.sql', 'utf8');
assert.match(supplierSyncCursorMigration, /ADD COLUMN IF NOT EXISTS next_offset INTEGER NOT NULL DEFAULT 0/);
assert.match(supplierSyncCursorMigration, /CHECK \(next_offset >= 0\)/);
assert.match(supplierSyncSource, /connection\.next_offset/);
assert.match(supplierSyncSource, /next_offset=\$4/);
assert.match(supplierSyncSource, /INTERVAL '1 minute'/);
assert.match(supplierSyncSource, /MAX_PRODUCTS_PER_SYNC = 5000/);
assert.match(adminUi, /محدودیت دائمی برای تعداد کل محصولات وجود ندارد/);
assert.doesNotMatch(adminUi, /سقف ۵۰۰ محصول/);
assert.match(supplierSyncSource, /محصولات ثبت‌شده و موجودی فروشگاه حذف یا تغییر نکردند/);
assert.doesNotMatch(supplierSyncSource, /DELETE FROM products|UPDATE products SET stock_quantity/);
assert.match(adminUi, /supplierSyncPanel/);
assert.match(adminUi, /supplierSyncMarkup/);
assert.match(adminUi, /درصد افزایش قیمت/);
console.log('Supplier synchronization and price markup assertions passed.');


const inventoryCountsSource = fs.readFileSync('server/src/inventory-counts.js', 'utf8');
assert.match(inventoryCountsSource, /export\.csv/);
assert.match(inventoryCountsSource, /import\.csv/);
assert.match(inventoryCountsSource, /csvUpload\.single\('file'\)/);
assert.match(inventoryCountsSource, /2 \* 1024 \* 1024/);
assert.match(inventoryCountsSource, /BEGIN/);
assert.match(inventoryCountsSource, /ROLLBACK/);
assert.match(inventoryCountsSource, /item_id/);
assert.match(inventoryCountsSource, /counted_quantity/);
assert.match(inventoryCountsSource, /برگه نهایی‌شده قابل ورود اطلاعات نیست/);
assert.doesNotMatch(inventoryCountsSource, /cost_price_toman|cost_unit_price|profit/);
assert.match(adminUi, /exportPhysicalCountCsvButton/);
assert.match(adminUi, /importPhysicalCountCsvButton/);
assert.match(adminUi, /accept="\.csv,text\/csv"/);

const countPlanMigration = fs.readFileSync('database/migrations/20270103_inventory_count_planning.sql', 'utf8');
assert.match(inventoryCountsSource, /scope_category_id/);
assert.match(inventoryCountsSource, /scope_brand_id/);
assert.match(inventoryCountsSource, /assigned_to/);
assert.match(inventoryCountsSource, /location_label/);
assert.match(inventoryCountsSource, /assignable-staff/);
assert.match(inventoryCountsSource, /assignable-brands/);
assert.match(inventoryCountsSource, /pg_advisory_xact_lock/);
assert.match(inventoryCountsSource, /این برگه شمارش به حساب شما اختصاص داده نشده است/);
assert.match(inventoryCountsSource, /role='warehouse'/);
assert.ok(inventoryCountsSource.includes('$2::bigint'));
assert.doesNotMatch(inventoryCountsSource, /cost_price_toman|cost_unit_price|profit/);
assert.match(countPlanMigration, /scope_category_id/);
assert.match(countPlanMigration, /scope_brand_id/);
assert.match(countPlanMigration, /assigned_to/);
assert.match(countPlanMigration, /location_label/);
assert.match(adminUi, /data-kind="counting"/);
assert.match(adminUi, /physicalCountCategory/);
assert.match(adminUi, /physicalCountBrand/);
assert.match(adminUi, /physicalCountAssignee/);
assert.match(adminUi, /physicalCountLocation/);
assert.match(adminUi, /شمارش و برنامه‌ریزی انبار/);

const warehouseLocationsSource = fs.readFileSync('server/src/warehouse-locations.js', 'utf8');
const warehouseMigration = fs.readFileSync('database/migrations/20270104_warehouse_locations.sql', 'utf8');
const productDetailAdminSource = fs.readFileSync('server/src/product-detail-admin.js', 'utf8');
const productAdminUi = fs.readFileSync('prototype/product-detail-admin.html', 'utf8');
assert.match(index, /createWarehouseLocationsRouter/);
assert.match(warehouseLocationsSource, /warehouse_locations/);
assert.ok(warehouseLocationsSource.includes("const managers = [requireAdmin, allowRoles('owner', 'manager')];"));
assert.match(warehouseLocationsSource, /warehouse-location/);
assert.match(warehouseLocationsSource, /location_type/);
assert.match(warehouseMigration, /CREATE TABLE IF NOT EXISTS warehouse_locations/);
assert.match(warehouseMigration, /default_location_id/);
assert.match(warehouseMigration, /location_id BIGINT REFERENCES warehouse_locations/);
assert.match(inventoryCountsSource, /warehouse_locations/);
assert.match(inventoryCountsSource, /pv\.default_location_id/);
assert.match(inventoryCountsSource, /p\.default_location_id/);
assert.match(adminUi, /warehouseLocationManager/);
assert.match(adminUi, /physicalCountLocationId/);
assert.match(adminUi, /createWarehouseLocationButton/);
assert.match(productDetailAdminSource, /default_location_id/);
assert.match(productAdminUi, /productWarehouseLocation/);
assert.match(productAdminUi, /variantWarehouseLocations/);
assert.doesNotMatch(warehouseLocationsSource, /cost_price_toman|cost_unit_price|profit/);
assert.doesNotMatch(productDetailAdminSource, /cost_price_toman|cost_unit_price|profit/);

const warehouseTransfersSource = fs.readFileSync('server/src/warehouse-transfers.js', 'utf8');
const transferMigration = fs.readFileSync('database/migrations/20270105_warehouse_transfers.sql', 'utf8');
assert.match(index, /createWarehouseTransfersRouter/);
assert.match(warehouseTransfersSource, /warehouse_location_stock/);
assert.match(warehouseTransfersSource, /FOR UPDATE/);
assert.match(warehouseTransfersSource, /warehouse\.transfer_complete/);
assert.match(warehouseTransfersSource, /transfer_out/);
assert.match(warehouseTransfersSource, /transfer_in/);
assert.match(warehouseTransfersSource, /status='completed'/);
assert.match(warehouseTransfersSource, /balanceTotal !== Number\(current\.stock_quantity\)/);
assert.match(warehouseTransfersSource, /req\.admin\.sub/);
assert.match(transferMigration, /CREATE TABLE IF NOT EXISTS warehouse_transfers/);
assert.match(transferMigration, /CREATE TABLE IF NOT EXISTS warehouse_transfer_items/);
assert.match(transferMigration, /CREATE TABLE IF NOT EXISTS warehouse_location_stock/);
assert.match(transferMigration, /trg_sync_product_location_stock/);
assert.match(transferMigration, /trg_sync_variant_location_stock/);
assert.match(transferMigration, /transfer_id BIGINT REFERENCES warehouse_transfers/);
assert.match(inventoryCountsSource, /warehouse_location_stock/);
assert.match(inventoryCountsSource, /app\.skip_location_stock_sync/);
assert.match(adminUi, /warehouseTransferPanel/);
assert.match(adminUi, /createWarehouseTransferButton/);
assert.match(adminUi, /complete.*انتقال واقعی موجودی/);
assert.doesNotMatch(warehouseTransfersSource, /cost_price_toman|cost_unit_price|profit/);


const purchaseOperations = fs.readFileSync('server/src/operations-extra.js', 'utf8');
const purchaseReceiptMigration = fs.readFileSync('database/migrations/20270106_purchase_receipts.sql', 'utf8');
assert.match(purchaseOperations, /const canManage = allowRoles\('owner','manager'\)/);
assert.match(purchaseOperations, /const canReceivePurchases = allowRoles\('owner','manager','warehouse'\)/);
assert.match(purchaseOperations, /router\.get\('\/api\/admin\/purchase-orders',requireAdmin,canReceivePurchases/);
assert.match(purchaseOperations, /CASE WHEN \$1 THEN poi\.unit_cost_toman ELSE NULL END/);
assert.match(purchaseOperations, /CASE WHEN \$1 THEN po\.subtotal_toman ELSE NULL END/);
assert.match(purchaseOperations, /CASE WHEN \$1 THEN po\.notes ELSE NULL END/);
assert.match(purchaseOperations, /router\.post\('\/api\/admin\/purchase-orders',requireAdmin,canManage/);
assert.match(purchaseOperations, /router\.post\('\/api\/admin\/purchase-orders\/:id\/receive',requireAdmin,canReceivePurchases/);
assert.match(purchaseOperations, /purchase_order_receipts/);
assert.match(purchaseOperations, /purchase_order_receipt_items/);
assert.match(purchaseOperations, /warehouse_location_stock/);
assert.match(purchaseOperations, /app\.skip_location_stock_sync/);
assert.match(purchaseOperations, /جمع موجودی محل‌های انبار با موجودی کل کالا برابر نیست/);
assert.match(purchaseOperations, /INSERT INTO admin_audit_logs/);
assert.match(purchaseReceiptMigration, /CREATE TABLE IF NOT EXISTS purchase_order_receipts/);
assert.match(purchaseReceiptMigration, /CREATE TABLE IF NOT EXISTS purchase_order_receipt_items/);
assert.match(purchaseReceiptMigration, /ON DELETE RESTRICT/);
assert.doesNotMatch(purchaseOperations.slice(purchaseOperations.indexOf("router.post('/api/admin/purchase-orders/:id/receive'"), purchaseOperations.indexOf("router.post('/api/admin/purchase-orders/:id/payments'")), /unit_cost_toman|subtotal_toman|cost_price_toman|profit/);
const purchaseAdminUi = fs.readFileSync('prototype/admin-live.html', 'utf8');
assert.match(purchaseAdminUi, /data-kind="purchases"/);
assert.match(purchaseAdminUi, /purchaseManagerFields/);
assert.match(purchaseAdminUi, /purchaseReceiveLocation/);
assert.match(purchaseAdminUi, /data-receive-line/);
assert.match(purchaseAdminUi, /data-receive-order/);
assert.match(purchaseOperations, /ORDER BY COALESCE\(product_id,variant_id\),id FOR UPDATE/);

const purchaseVariantMigration = fs.readFileSync('database/migrations/20270107_purchase_variants_payments.sql', 'utf8');
assert.ok(purchaseOperations.includes('validPositiveId(item.variant_id)'));
assert.ok(purchaseOperations.includes('purchase_order_items (purchase_order_id,product_id,variant_id,quantity_ordered,unit_cost_toman)'));
assert.ok(purchaseOperations.includes('variant_stock_movements'));
assert.ok(purchaseOperations.includes('purchase_order_payments'));
assert.ok(purchaseOperations.includes('/api/admin/purchase-orders/:id/payments'));
assert.ok(purchaseOperations.includes('/api/admin/supplier-payables'));
assert.ok(purchaseOperations.includes('ORDER BY COALESCE(product_id,variant_id),id FOR UPDATE'));
assert.ok(purchaseVariantMigration.includes('ALTER COLUMN product_id DROP NOT NULL'));
assert.ok(purchaseVariantMigration.includes('variant_id BIGINT REFERENCES product_variants'));
assert.ok(purchaseVariantMigration.includes('purchase_order_items_product_or_variant_check'));
assert.ok(purchaseVariantMigration.includes('CREATE TABLE IF NOT EXISTS purchase_order_payments'));
assert.ok(purchaseAdminUi.includes('addPurchaseOrderLineButton'));
assert.ok(purchaseAdminUi.includes('purchase-line-variant'));
assert.ok(purchaseAdminUi.includes('supplierPayablesPanel'));
assert.ok(purchaseAdminUi.includes('data-pay-order'));
console.log('Purchase access, receipt ledger and cost confidentiality assertions passed.');


const notificationQueueSource = fs.readFileSync('server/src/notification-queue.js', 'utf8');
assert.match(notificationQueueSource, /occurrenceId/);
assert.match(notificationQueueSource, /Number\(occurrenceId\)/);
assert.match(notificationQueueSource, /persisted positive event occurrence ID/);
assert.match(notificationQueueSource, /\[orderId,eventKey,Number\(occurrenceId\),values\]/);
assert.match(index, /const historyEvent = await client\.query/);
assert.match(index, /RETURNING id/);
assert.match(index, /Number\(historyEvent\.rows\[0\]\.id\)/);
console.log('Notification event-occurrence deduplication assertions passed.');

const cancellationStockMigration = fs.readFileSync('database/migrations/20270108_release_consumed_stock_on_cancel.sql', 'utf8');
assert.ok(index.includes("preparing: ['shipped', 'cancelled']"));
assert.ok(cancellationStockMigration.includes("status IN ('reserved','consumed')"));
assert.ok(cancellationStockMigration.includes("SET status='released'"));
assert.ok(cancellationStockMigration.includes("movement_type,quantity_change,note"));
assert.ok(cancellationStockMigration.includes("'release'"));
console.log('Prepared-order cancellation stock-release assertions passed.');

const warehouseVariantPatch = variants.slice(variants.indexOf("router.patch('/api/admin/variants/:variantId'"), variants.indexOf("router.get('/api/admin/variants/:variantId/history'"));
assert.match(warehouseVariantPatch, /req\.admin\.role === 'warehouse'[\s\S]{0,180}price_toman[\s\S]{0,180}warehouseSafe/);
assert.match(warehouseVariantPatch, /res\.json\(\{ item: responseItem \}\)/);
console.log('Warehouse variant update response privacy assertions passed.');

const productImports = fs.readFileSync('server/src/product-imports.js', 'utf8');
const productNameMatching = fs.readFileSync('server/src/product-name-matching.js', 'utf8');
const importDraftMigration = fs.readFileSync('database/migrations/20270109_bulk_product_import_drafts.sql', 'utf8');
const serverIndex = fs.readFileSync('server/src/index.js', 'utf8');

const productImportMatching = require('../src/product-name-matching');
assert.equal(productImportMatching.normalizeComparableName('كالا يى'), 'کالا یی');
assert.equal(productImportMatching.compareProductNames('لنت ترمز پراید', 'لنت پراید'), 0.8);
const similarNamePreview = productImportMatching.buildImportPreview(
  [{ name: 'لنت ترمز پراید جلو', sku: 'NEW-SKU', slug: 'new-brake-pad' }],
  [{ name: 'لنت ترمز پراید', sku: 'OLD-SKU', slug: 'old-brake-pad' }]
);
assert.equal(similarNamePreview[0].duplicate, false);
assert.equal(similarNamePreview[0].possible_duplicate, true);
assert.equal(similarNamePreview[0].possible_duplicates[0].similarity, 86);
const exactDuplicatePreview = productImportMatching.buildImportPreview(
  [{ name: 'روغن موتور', sku: 'SAME-SKU', slug: 'new-oil' }],
  [{ name: 'فیلتر هوا', sku: 'SAME-SKU', slug: 'old-filter' }]
);
assert.equal(exactDuplicatePreview[0].duplicate, true);
assert.equal(exactDuplicatePreview[0].possible_duplicate, false);

assert.match(index, /createProductImportsRouter/);
assert.match(index, /app\.use\(createProductImportsRouter/);
assert.match(productImports, /\/api\/admin\/product-imports\/preview/);
assert.match(productImports, /\/api\/admin\/product-imports\/commit/);
assert.match(productImports, /\/api\/admin\/product-imports\/drafts/);
assert.match(productImports, /expires_at>NOW\(\)/);
assert.match(productImports, /WHERE id=\$1 AND admin_id=\$2 AND expires_at>NOW\(\)/);
assert.match(productImports, /draft_items: draftItems/);
assert.match(serverIndex, /product-imports\/drafts', express\.json\(\{ limit: '5mb' \}\)/);
assert.match(importDraftMigration, /CREATE TABLE IF NOT EXISTS product_import_drafts/);
assert.match(importDraftMigration, /ON DELETE RESTRICT/);
assert.match(importDraftMigration, /INTERVAL '14 days'/);
assert.match(productImports, /allowRoles\('owner', 'manager', 'catalog'\)/);
assert.match(productImports, /MAX_ITEMS = 500/);
assert.match(productImports, /duplicate_count/);
assert.match(productImports, /BEGIN/);
assert.match(productImports, /ROLLBACK/);
assert.match(productImports, /catch \(_error\) \{ return res\.status\(503\)\.json\(\{ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست؛ دوباره تلاش کنید\.' \}\); \}/);
assert.equal((productImports.match(/client = await pool\.connect\(\)/g) || []).length, 2);
assert.equal((productImports.match(/اتصال به پایگاه داده موقتاً در دسترس نیست/g) || []).length, 2);
assert.match(productImports, /admin_audit_logs/);
assert.equal((productImports.match(/const importedRows = \[\], skippedRows = \[\]/g) || []).length, 2);
assert.equal((productImports.match(/report: \{ selected_count: itemsToImport\.length, imported: importedRows, skipped: skippedRows \}/g) || []).length, 2);
assert.equal((productImports.match(/const selectedRows = req\.body\?\.selected_rows/g) || []).length, 3);
assert.equal((productImports.match(/for \(const \{ item, row \} of selectedEntries\)/g) || []).length, 2);
assert.match(productImports, /selectedRows\.map\(row => \(\{ item: finalItems\[row - 1\], row \}\)\)/);
assert.match(productImports, /function applyEditedItems\(items, rawEdits\)/);
assert.equal((productImports.match(/const edited = applyEditedItems\(items, req\.body\?\.edited_items\)/g) || []).length, 3);
assert.match(productImports, /edits\.has\(edit\.row\)/);
assert.match(productImports, /new Set\(selectedRows\)\.size !== selectedRows\.length/);
assert.match(productNameMatching, /function normalizeComparableName\(value\)/);
assert.match(productNameMatching, /function compareProductNames\(left, right\)/);
assert.match(productNameMatching, /similarity >= 0\.72/);
assert.equal((productImports.match(/review_required_count:/g) || []).length, 3);
assert.match(productNameMatching, /possible_duplicate: needsReview/);
assert.match(productNameMatching, /image_matches: imageMatches/);
assert.match(productNameMatching, /function canonicalImageKey\(value\)/);
assert.match(adminUi, /function renderBulkImportPreview/);
assert.match(adminUi, /saveBulkImportDraftButton/);
assert.match(adminUi, /loadBulkImportDraftButton/);
assert.match(adminUi, /deleteBulkImportDraftButton/);
assert.match(adminUi, /loadBulkImportDraftList/);
assert.match(adminUi, /draft_items/);
assert.match(adminUi, /function renderBulkImportResultReport\(result\)/);
assert.match(adminUi, /id="bulkImportReport"/);
assert.match(adminUi, /renderBulkImportResultReport\(result\)/);
assert.match(adminUi, /bulk-import-row-select/);
assert.match(adminUi, /انتخاب همه محصولات آماده/);
assert.match(adminUi, /لغو انتخاب همه/);
assert.match(adminUi, /selected_rows:selectedRows/);
assert.match(adminUi, /data-bulk-edit="name"/);
assert.match(adminUi, /data-bulk-edit="price_toman"/);
assert.match(adminUi, /data-bulk-edit="image_url"/);
assert.match(adminUi, /data-bulk-variant-edit="price_toman"/);
assert.match(adminUi, /data-bulk-variant-option="1"/);
assert.match(adminUi, /موجودی این تنوع هنگام ورود صفر خواهد بود/);
assert.match(adminUi, /stockDisabled=.*basalam/);
assert.match(adminUi, /edited_items:bulkImportDraftItems/);
assert.match(adminUi, /مشابه محصول موجود؛ نیازمند بررسی/);
assert.match(adminUi, /reviewCount/);
assert.match(adminUi, /!x\.duplicate&&!x\.possible_duplicate/);
assert.match(adminUi, /input\.checked=bulkImportSelectedRows\.has\(Number\(input\.dataset\.row\)\)/);
assert.match(adminUi, /draft\.image_url/);
assert.match(adminUi, /Array\.isArray\(draft\.variants\)&&draft\.variants\.length/);
assert.match(adminUi, /updateBulkImportSelectionUI/);
assert.match(adminUi, /bulkImportSelectedRows\.clear\(\)/);
assert.match(adminUi, /bulkProductImport/);
assert.match(adminUi, /basalam/);
assert.match(adminUi, /digikala/);
assert.match(adminUi, /telegram/);
assert.match(adminUi, /rubika/);
assert.match(adminUi, /snappshop/);
assert.match(adminUi, /previewBulkImportButton/);
assert.match(adminUi, /commitBulkImportButton/);
console.log('Multi-source product import access, preview, duplicate and transaction assertions passed.');


const basalamPublicImport = fs.readFileSync('server/src/basalam-public-import.js', 'utf8');
const productImportsSource = fs.readFileSync('server/src/product-imports.js', 'utf8');
assert.match(basalamPublicImport, /core\.basalam\.com/);
assert.match(basalamPublicImport, /services\.basalam\.com/);
assert.match(basalamPublicImport, /filters\.vendorIdentifier/);
assert.match(basalamPublicImport, /MAX_PRODUCTS = 500/);
assert.match(basalamPublicImport, /redirect: 'error'/);
assert.match(basalamPublicImport, /stock_quantity: 0/);
assert.match(productImportsSource, /product-imports\/basalam\/preview/);
assert.match(productImportsSource, /product-imports\/basalam\/commit/);
assert.match(productImportsSource, /crypto\.timingSafeEqual/);
assert.match(productImportsSource, /30 \* 60 \* 1000/);
assert.match(adminUi, /basalamBoothUrl/);
assert.match(adminUi, /fetchBasalamBoothButton/);
console.log('Basalam public booth extraction, signed preview and zero-stock safeguards assertions passed.');

const { parseBoothUrl } = require('../src/basalam-public-import');
assert.equal(parseBoothUrl('https://basalam.com/motortaybad'), 'motortaybad');
assert.equal(parseBoothUrl('https://www.basalam.com/motortaybad'), 'motortaybad');
assert.throws(() => parseBoothUrl('http://basalam.com/motortaybad'));
assert.throws(() => parseBoothUrl('https://basalam.com.evil.example/motortaybad'));
assert.throws(() => parseBoothUrl('https://basalam.com/motortaybad/product/1'));
assert.throws(() => parseBoothUrl('https://basalam.com/motortaybad?next=https://evil.example'));
console.log('Basalam booth URL allowlist and SSRF guard assertions passed.');


const basalamImporter = fs.readFileSync('server/src/basalam-public-import.js', 'utf8');
const productImporter = fs.readFileSync('server/src/product-imports.js', 'utf8');
assert.match(basalamImporter, /variant\?\.properties/);
assert.match(basalamImporter, /variantPrice/);
assert.match(productImporter, /INSERT INTO product_variants/);
assert.match(productImporter, /option_signature/);
assert.match(productImporter, /stock_quantity: 0/);
console.log('Basalam product variants are normalized and inserted with zero stock.');
