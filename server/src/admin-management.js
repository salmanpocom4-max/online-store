const express = require('express');
const bcrypt = require('bcryptjs');

const ROLES = ['owner', 'manager', 'catalog', 'orders', 'warehouse', 'support'];

module.exports = function createAdminManagementRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const ownerOnly = [requireAdmin, allowRoles('owner')];

  function validPhone(value) {
    return typeof value === 'string' && /^\+?[0-9]{10,15}$/.test(value.trim());
  }

  function validName(value) {
    return typeof value === 'string' && value.trim().length >= 2 && value.trim().length <= 160;
  }

  function safeAdmin(row) {
    return {
      id: row.id, full_name: row.full_name, phone: row.phone, role: row.role,
      is_active: row.is_active, created_at: row.created_at, updated_at: row.updated_at
    };
  }

  async function writeAudit(client, req, action, id, beforeData, afterData) {
    await client.query(
      'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
      [req.admin.sub, action, 'admin_account', String(id), beforeData ? JSON.stringify(beforeData) : null,
       afterData ? JSON.stringify(afterData) : null, req.ip || null,
       typeof req.get('user-agent') === 'string' ? req.get('user-agent').slice(0, 1000) : null]
    );
  }

  router.get('/api/admin/admins', ...ownerOnly, async (_req, res) => {
    try {
      const result = await pool.query(
        'SELECT id,full_name,phone,role,is_active,created_at,updated_at FROM admins ORDER BY is_active DESC,role,full_name'
      );
      res.json({ items: result.rows.map(safeAdmin), roles: ROLES });
    } catch (_error) {
      res.status(500).json({ error: 'دریافت فهرست کارکنان ناموفق بود.' });
    }
  });

  router.post('/api/admin/admins', ...ownerOnly, async (req, res) => {
    const body = req.body || {};
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = body.role;
    if (!validName(fullName)) return res.status(400).json({ error: 'نام باید بین ۲ تا ۱۶۰ نویسه باشد.' });
    if (!validPhone(phone)) return res.status(400).json({ error: 'شماره موبایل معتبر نیست.' });
    if (password.length < 12 || password.length > 200) return res.status(400).json({ error: 'رمز عبور باید حداقل ۱۲ نویسه داشته باشد.' });
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'نقش انتخاب‌شده معتبر نیست.' });

    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const passwordHash = await bcrypt.hash(password, 12);
      const inserted = await client.query(
        'INSERT INTO admins(full_name,phone,password_hash,role,is_active) VALUES($1,$2,$3,$4,TRUE) RETURNING id,full_name,phone,role,is_active,created_at,updated_at',
        [fullName, phone, passwordHash, role]
      );
      const item = inserted.rows[0];
      await writeAudit(client, req, 'admin.create', item.id, null, safeAdmin(item));
      await client.query('COMMIT');
      res.status(201).json({ item: safeAdmin(item), message: 'حساب کارمند ایجاد شد.' });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'این شماره موبایل قبلاً برای حساب مدیر ثبت شده است.' });
      if (error.code === '23514') return res.status(400).json({ error: 'نقش انتخاب‌شده در پایگاه داده مجاز نیست.' });
      res.status(500).json({ error: 'ایجاد حساب کارمند ناموفق بود.' });
    } finally { client.release(); }
  });

  router.patch('/api/admin/admins/:id', ...ownerOnly, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه حساب معتبر نیست.' });
    const body = req.body || {};
    const allowed = ['full_name', 'phone', 'role', 'is_active', 'password'];
    const keys = Object.keys(body);
    if (!keys.length || keys.some(key => !allowed.includes(key))) return res.status(400).json({ error: 'فیلدهای ارسالی معتبر نیستند.' });
    if (body.full_name !== undefined && !validName(body.full_name)) return res.status(400).json({ error: 'نام باید بین ۲ تا ۱۶۰ نویسه باشد.' });
    if (body.phone !== undefined && !validPhone(body.phone)) return res.status(400).json({ error: 'شماره موبایل معتبر نیست.' });
    if (body.role !== undefined && !ROLES.includes(body.role)) return res.status(400).json({ error: 'نقش انتخاب‌شده معتبر نیست.' });
    if (body.is_active !== undefined && typeof body.is_active !== 'boolean') return res.status(400).json({ error: 'وضعیت حساب معتبر نیست.' });
    if (body.password !== undefined && (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 200)) {
      return res.status(400).json({ error: 'رمز عبور جدید باید حداقل ۱۲ نویسه داشته باشد.' });
    }

    const targetId = String(req.params.id);
    const isSelf = targetId === String(req.admin.sub);
    if (isSelf && (body.is_active === false || (body.role !== undefined && body.role !== 'owner'))) {
      return res.status(409).json({ error: 'برای جلوگیری از قفل‌شدن پنل، نمی‌توانید حساب یا نقش مدیر اصلی خودتان را غیرفعال یا تنزل دهید.' });
    }

    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(74021901)');
      const selected = await client.query(
        'SELECT id,full_name,phone,role,is_active,created_at,updated_at FROM admins WHERE id=$1 FOR UPDATE',
        [targetId]
      );
      if (!selected.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'حساب کارمند پیدا نشد.' });
      }
      const before = safeAdmin(selected.rows[0]);
      const nextRole = body.role === undefined ? before.role : body.role;
      const nextActive = body.is_active === undefined ? before.is_active : body.is_active;
      if (before.role === 'owner' && before.is_active && (nextRole !== 'owner' || !nextActive)) {
        const owners = await client.query("SELECT COUNT(*)::integer AS count FROM admins WHERE role='owner' AND is_active=TRUE");
        if (owners.rows[0].count <= 1) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'آخرین مدیر اصلی را نمی‌توان تنزل یا غیرفعال کرد. ابتدا یک مدیر اصلی فعال دیگر تعیین کنید.' });
        }
      }

      const assignments = [];
      const values = [];
      for (const key of ['full_name', 'phone', 'role', 'is_active']) {
        if (body[key] === undefined) continue;
        values.push(key === 'full_name' || key === 'phone' ? body[key].trim() : body[key]);
        assignments.push(key + '=$' + values.length);
      }
      if (body.password !== undefined) {
        values.push(await bcrypt.hash(body.password, 12));
        assignments.push('password_hash=$' + values.length);
        assignments.push('token_version=token_version+1');
      }
      if (!assignments.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'تغییری برای ذخیره وجود ندارد.' });
      }
      assignments.push('updated_at=NOW()');
      values.push(targetId);
      const updated = await client.query(
        'UPDATE admins SET ' + assignments.join(',') + ' WHERE id=$' + values.length +
        ' RETURNING id,full_name,phone,role,is_active,created_at,updated_at',
        values
      );
      const after = safeAdmin(updated.rows[0]);
      const action = body.password !== undefined && keys.length === 1 ? 'admin.password_change' : 'admin.update';
      await writeAudit(client, req, action, targetId, before, after);
      await client.query('COMMIT');
      res.json({ item: after, message: body.password !== undefined ? 'رمز عبور تغییر کرد و نشست‌های قبلی این حساب باطل شدند؛ برای ادامه باید دوباره وارد شوید.' : 'اطلاعات حساب ذخیره شد. تغییر نقش یا غیرفعال‌سازی در درخواست بعدی اعمال می‌شود.' });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'این شماره موبایل قبلاً ثبت شده است.' });
      if (error.code === '23514') return res.status(400).json({ error: 'مقدار ارسالی با محدودیت‌های حساب سازگار نیست.' });
      res.status(500).json({ error: 'ویرایش حساب کارمند ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/admin/admin-activity', requireAdmin, allowRoles('owner', 'manager'), async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const staff = typeof req.query.staff === 'string' ? req.query.staff.trim().slice(0, 120) : '';
    const action = typeof req.query.action === 'string' ? req.query.action.trim().slice(0, 100) : '';
    const source = req.query.source === 'inventory' ? 'inventory' : 'audit';
    const validDate = value => value.length === 10 && value[4] === '-' && value[7] === '-' &&
      !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
      new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && to < from)) {
      return res.status(400).json({ error: 'بازه تاریخ معتبر نیست.' });
    }
    try {
      if (source === 'inventory') {
        const values = [];
        const where = [];
        const param = () => '$' + values.length;
        if (from) { values.push(from); where.push('created_at >= ' + param() + '::date'); }
        if (to) { values.push(to); where.push('created_at < (' + param() + '::date + INTERVAL \'1 day\')'); }
        if (staff) { values.push('%' + staff + '%'); where.push('admin_name ILIKE ' + param()); }
        if (action) { values.push(action); where.push('action=' + param()); }
        const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
        const movementSource = `WITH movements AS (
          SELECT sm.id, sm.movement_type AS action, 'product'::text AS entity_type,
                 sm.product_id::text AS entity_id, sm.quantity_change, sm.note, sm.created_at,
                 a.full_name AS admin_name, p.name AS item_name, p.sku AS item_sku,
                 NULL::jsonb AS option_values
          FROM stock_movements sm
          JOIN products p ON p.id=sm.product_id
          LEFT JOIN admins a ON a.id=sm.admin_id
          UNION ALL
          SELECT vm.id, vm.movement_type AS action, 'product_variant'::text AS entity_type,
                 pv.id::text AS entity_id, vm.quantity_change, vm.note, vm.created_at,
                 a.full_name AS admin_name, p.name AS item_name, pv.sku AS item_sku,
                 pv.option_values
          FROM variant_stock_movements vm
          JOIN product_variants pv ON pv.id=vm.variant_id
          JOIN products p ON p.id=pv.product_id
          LEFT JOIN admins a ON a.id=vm.admin_id
        ) `;
        const count = await pool.query(movementSource + 'SELECT COUNT(*)::integer AS total FROM movements' + clause, values);
        values.push(limit); const limitParam = param();
        values.push(offset); const offsetParam = param();
        const result = await pool.query(
          movementSource +
          'SELECT id,action,entity_type,entity_id,NULL::jsonb AS before_data,' +
          `jsonb_build_object('item_name',item_name,'sku',item_sku,'option_values',option_values,'movement_type',action,'quantity_change',quantity_change,'note',note) AS after_data,` +
          'NULL::text AS ip_address,created_at,admin_name FROM movements' + clause +
          ' ORDER BY created_at DESC,id DESC LIMIT ' + limitParam + ' OFFSET ' + offsetParam,
          values
        );
        return res.json({ items: result.rows, total: count.rows[0].total, limit, offset, source });
      }
      const values = [];
      const where = [];
      const param = () => '$' + values.length;
      if (from) { values.push(from); where.push('l.created_at >= ' + param() + '::date'); }
      if (to) { values.push(to); where.push('l.created_at < (' + param() + '::date + INTERVAL \'1 day\')'); }
      if (staff) { values.push('%' + staff + '%'); where.push('a.full_name ILIKE ' + param()); }
      if (action) { values.push(action); where.push('l.action=' + param()); }
      const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
      const count = await pool.query(
        'SELECT COUNT(*)::integer AS total FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id' + clause,
        values
      );
      values.push(limit); const limitParam = param();
      values.push(offset); const offsetParam = param();
      const result = await pool.query(
        'SELECT l.id,l.action,l.entity_type,l.entity_id,l.before_data,l.after_data,l.ip_address,l.created_at,a.full_name AS admin_name ' +
        'FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id' + clause +
        ' ORDER BY l.created_at DESC,l.id DESC LIMIT ' + limitParam + ' OFFSET ' + offsetParam,
        values
      );
      res.json({ items: result.rows, total: count.rows[0].total, limit, offset, source });
    } catch (_error) {
      res.status(500).json({ error: 'دریافت سوابق فعالیت مدیران ناموفق بود.' });
    }
  });

  router.get('/api/admin/inventory-summary', requireAdmin, allowRoles('owner', 'manager'), async (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const validDate = value => value.length === 10 && value[4] === '-' && value[7] === '-' &&
      !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
      new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
    if (!from || !to || !validDate(from) || !validDate(to) || to < from) {
      return res.status(400).json({ error: 'برای گزارش موجودی، تاریخ شروع و پایان معتبر و مرتب لازم است.' });
    }
    const cte = `WITH inventory_items AS (
      SELECT 'product'::text AS item_type, p.id AS item_id, p.id AS product_id,
             p.name AS product_name, p.sku, p.stock_quantity AS current_stock,
             p.is_active
      FROM products p
      WHERE NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=p.id)
      UNION ALL
      SELECT 'variant'::text AS item_type, pv.id AS item_id, pv.product_id,
             p.name AS product_name, pv.sku, pv.stock_quantity AS current_stock,
             (pv.is_active AND p.is_active) AS is_active
      FROM product_variants pv
      JOIN products p ON p.id=pv.product_id
    ), movement_rows AS (
      SELECT 'product'::text AS item_type, sm.product_id AS item_id, sm.movement_type, sm.quantity_change, sm.created_at
      FROM stock_movements sm
      WHERE NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=sm.product_id)
      UNION ALL
      SELECT 'variant'::text AS item_type, vm.variant_id AS item_id, vm.movement_type, vm.quantity_change, vm.created_at
      FROM variant_stock_movements vm
    ), movement_totals AS (
      SELECT item_type,item_id,
        COALESCE(SUM(quantity_change) FILTER (WHERE created_at >= ($2::date + INTERVAL '1 day')),0)::bigint AS net_after_period,
        COALESCE(SUM(quantity_change) FILTER (WHERE created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS net_during_period,
        COALESCE(SUM(quantity_change) FILTER (WHERE quantity_change > 0 AND created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS incoming,
        COALESCE(SUM(-quantity_change) FILTER (WHERE quantity_change < 0 AND created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS outgoing,
        COALESCE(SUM(quantity_change) FILTER (WHERE movement_type='adjustment' AND created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS adjustment_net
      FROM movement_rows
      GROUP BY item_type,item_id
    ), report AS (
      SELECT i.item_type,i.item_id,i.product_id,i.product_name,i.sku,i.is_active,
        (i.current_stock-COALESCE(m.net_after_period,0)-COALESCE(m.net_during_period,0))::bigint AS opening_stock,
        COALESCE(m.incoming,0)::bigint AS incoming,
        COALESCE(m.outgoing,0)::bigint AS outgoing,
        COALESCE(m.adjustment_net,0)::bigint AS adjustment_net,
        (i.current_stock-COALESCE(m.net_after_period,0))::bigint AS closing_stock
      FROM inventory_items i
      LEFT JOIN movement_totals m ON m.item_type=i.item_type AND m.item_id=i.item_id
    ), filtered AS (
      SELECT * FROM report
      WHERE ($3='' OR product_name ILIKE '%' || $3 || '%' OR COALESCE(sku,'') ILIKE '%' || $3 || '%')
    ) `;
    try {
      const params = [from, to, search];
      const summary = await pool.query(cte + `SELECT COUNT(*)::integer AS item_count,
        COALESCE(SUM(opening_stock),0)::bigint AS opening_stock,
        COALESCE(SUM(incoming),0)::bigint AS incoming,
        COALESCE(SUM(outgoing),0)::bigint AS outgoing,
        COALESCE(SUM(adjustment_net),0)::bigint AS adjustment_net,
        COALESCE(SUM(closing_stock),0)::bigint AS closing_stock
        FROM filtered`, params);
      const items = await pool.query(cte + `SELECT item_type,item_id,product_id,product_name,sku,is_active,
        opening_stock,incoming,outgoing,adjustment_net,closing_stock
        FROM filtered ORDER BY product_name ASC,sku ASC NULLS LAST,item_id ASC
        LIMIT $4 OFFSET $5`, [...params, limit, offset]);
      return res.json({
        from, to, summary: summary.rows[0], items: items.rows, limit, offset,
        basis: 'محاسبه بر پایه موجودی فعلی و گردش‌های ثبت‌شده در دفتر انبار است.'
      });
    } catch (_error) {
      return res.status(500).json({ error: 'محاسبه گزارش موجودی ناموفق بود.' });
    }
  });

  return router;
}; + values.length);
        assignments.push('token_version=token_version+1');
      }
      if (!assignments.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'تغییری برای ذخیره وجود ندارد.' });
      }
      assignments.push('updated_at=NOW()');
      values.push(targetId);
      const updated = await client.query(
        'UPDATE admins SET ' + assignments.join(',') + ' WHERE id=$' + values.length +
        ' RETURNING id,full_name,phone,role,is_active,created_at,updated_at',
        values
      );
      const after = safeAdmin(updated.rows[0]);
      const action = body.password !== undefined && keys.length === 1 ? 'admin.password_change' : 'admin.update';
      await writeAudit(client, req, action, targetId, before, after);
      await client.query('COMMIT');
      res.json({ item: after, message: body.password !== undefined ? 'رمز عبور تغییر کرد و نشست‌های قبلی این حساب باطل شدند؛ برای ادامه باید دوباره وارد شوید.' : 'اطلاعات حساب ذخیره شد. تغییر نقش یا غیرفعال‌سازی در درخواست بعدی اعمال می‌شود.' });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'این شماره موبایل قبلاً ثبت شده است.' });
      if (error.code === '23514') return res.status(400).json({ error: 'مقدار ارسالی با محدودیت‌های حساب سازگار نیست.' });
      res.status(500).json({ error: 'ویرایش حساب کارمند ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/admin/admin-activity', requireAdmin, allowRoles('owner', 'manager'), async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const staff = typeof req.query.staff === 'string' ? req.query.staff.trim().slice(0, 120) : '';
    const action = typeof req.query.action === 'string' ? req.query.action.trim().slice(0, 100) : '';
    const source = req.query.source === 'inventory' ? 'inventory' : 'audit';
    const validDate = value => value.length === 10 && value[4] === '-' && value[7] === '-' &&
      !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
      new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && to < from)) {
      return res.status(400).json({ error: 'بازه تاریخ معتبر نیست.' });
    }
    try {
      if (source === 'inventory') {
        const values = [];
        const where = [];
        const param = () => '$' + values.length;
        if (from) { values.push(from); where.push('created_at >= ' + param() + '::date'); }
        if (to) { values.push(to); where.push('created_at < (' + param() + '::date + INTERVAL \'1 day\')'); }
        if (staff) { values.push('%' + staff + '%'); where.push('admin_name ILIKE ' + param()); }
        if (action) { values.push(action); where.push('action=' + param()); }
        const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
        const movementSource = `WITH movements AS (
          SELECT sm.id, sm.movement_type AS action, 'product'::text AS entity_type,
                 sm.product_id::text AS entity_id, sm.quantity_change, sm.note, sm.created_at,
                 a.full_name AS admin_name, p.name AS item_name, p.sku AS item_sku,
                 NULL::jsonb AS option_values
          FROM stock_movements sm
          JOIN products p ON p.id=sm.product_id
          LEFT JOIN admins a ON a.id=sm.admin_id
          UNION ALL
          SELECT vm.id, vm.movement_type AS action, 'product_variant'::text AS entity_type,
                 pv.id::text AS entity_id, vm.quantity_change, vm.note, vm.created_at,
                 a.full_name AS admin_name, p.name AS item_name, pv.sku AS item_sku,
                 pv.option_values
          FROM variant_stock_movements vm
          JOIN product_variants pv ON pv.id=vm.variant_id
          JOIN products p ON p.id=pv.product_id
          LEFT JOIN admins a ON a.id=vm.admin_id
        ) `;
        const count = await pool.query(movementSource + 'SELECT COUNT(*)::integer AS total FROM movements' + clause, values);
        values.push(limit); const limitParam = param();
        values.push(offset); const offsetParam = param();
        const result = await pool.query(
          movementSource +
          'SELECT id,action,entity_type,entity_id,NULL::jsonb AS before_data,' +
          `jsonb_build_object('item_name',item_name,'sku',item_sku,'option_values',option_values,'movement_type',action,'quantity_change',quantity_change,'note',note) AS after_data,` +
          'NULL::text AS ip_address,created_at,admin_name FROM movements' + clause +
          ' ORDER BY created_at DESC,id DESC LIMIT ' + limitParam + ' OFFSET ' + offsetParam,
          values
        );
        return res.json({ items: result.rows, total: count.rows[0].total, limit, offset, source });
      }
      const values = [];
      const where = [];
      const param = () => '$' + values.length;
      if (from) { values.push(from); where.push('l.created_at >= ' + param() + '::date'); }
      if (to) { values.push(to); where.push('l.created_at < (' + param() + '::date + INTERVAL \'1 day\')'); }
      if (staff) { values.push('%' + staff + '%'); where.push('a.full_name ILIKE ' + param()); }
      if (action) { values.push(action); where.push('l.action=' + param()); }
      const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
      const count = await pool.query(
        'SELECT COUNT(*)::integer AS total FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id' + clause,
        values
      );
      values.push(limit); const limitParam = param();
      values.push(offset); const offsetParam = param();
      const result = await pool.query(
        'SELECT l.id,l.action,l.entity_type,l.entity_id,l.before_data,l.after_data,l.ip_address,l.created_at,a.full_name AS admin_name ' +
        'FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id' + clause +
        ' ORDER BY l.created_at DESC,l.id DESC LIMIT ' + limitParam + ' OFFSET ' + offsetParam,
        values
      );
      res.json({ items: result.rows, total: count.rows[0].total, limit, offset, source });
    } catch (_error) {
      res.status(500).json({ error: 'دریافت سوابق فعالیت مدیران ناموفق بود.' });
    }
  });

  router.get('/api/admin/inventory-summary', requireAdmin, allowRoles('owner', 'manager'), async (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const validDate = value => value.length === 10 && value[4] === '-' && value[7] === '-' &&
      !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
      new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
    if (!from || !to || !validDate(from) || !validDate(to) || to < from) {
      return res.status(400).json({ error: 'برای گزارش موجودی، تاریخ شروع و پایان معتبر و مرتب لازم است.' });
    }
    const cte = `WITH inventory_items AS (
      SELECT 'product'::text AS item_type, p.id AS item_id, p.id AS product_id,
             p.name AS product_name, p.sku, p.stock_quantity AS current_stock,
             p.is_active
      FROM products p
      WHERE NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=p.id)
      UNION ALL
      SELECT 'variant'::text AS item_type, pv.id AS item_id, pv.product_id,
             p.name AS product_name, pv.sku, pv.stock_quantity AS current_stock,
             (pv.is_active AND p.is_active) AS is_active
      FROM product_variants pv
      JOIN products p ON p.id=pv.product_id
    ), movement_rows AS (
      SELECT 'product'::text AS item_type, sm.product_id AS item_id, sm.movement_type, sm.quantity_change, sm.created_at
      FROM stock_movements sm
      WHERE NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=sm.product_id)
      UNION ALL
      SELECT 'variant'::text AS item_type, vm.variant_id AS item_id, vm.movement_type, vm.quantity_change, vm.created_at
      FROM variant_stock_movements vm
    ), movement_totals AS (
      SELECT item_type,item_id,
        COALESCE(SUM(quantity_change) FILTER (WHERE created_at >= ($2::date + INTERVAL '1 day')),0)::bigint AS net_after_period,
        COALESCE(SUM(quantity_change) FILTER (WHERE created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS net_during_period,
        COALESCE(SUM(quantity_change) FILTER (WHERE quantity_change > 0 AND created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS incoming,
        COALESCE(SUM(-quantity_change) FILTER (WHERE quantity_change < 0 AND created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS outgoing,
        COALESCE(SUM(quantity_change) FILTER (WHERE movement_type='adjustment' AND created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')),0)::bigint AS adjustment_net
      FROM movement_rows
      GROUP BY item_type,item_id
    ), report AS (
      SELECT i.item_type,i.item_id,i.product_id,i.product_name,i.sku,i.is_active,
        (i.current_stock-COALESCE(m.net_after_period,0)-COALESCE(m.net_during_period,0))::bigint AS opening_stock,
        COALESCE(m.incoming,0)::bigint AS incoming,
        COALESCE(m.outgoing,0)::bigint AS outgoing,
        COALESCE(m.adjustment_net,0)::bigint AS adjustment_net,
        (i.current_stock-COALESCE(m.net_after_period,0))::bigint AS closing_stock
      FROM inventory_items i
      LEFT JOIN movement_totals m ON m.item_type=i.item_type AND m.item_id=i.item_id
    ), filtered AS (
      SELECT * FROM report
      WHERE ($3='' OR product_name ILIKE '%' || $3 || '%' OR COALESCE(sku,'') ILIKE '%' || $3 || '%')
    ) `;
    try {
      const params = [from, to, search];
      const summary = await pool.query(cte + `SELECT COUNT(*)::integer AS item_count,
        COALESCE(SUM(opening_stock),0)::bigint AS opening_stock,
        COALESCE(SUM(incoming),0)::bigint AS incoming,
        COALESCE(SUM(outgoing),0)::bigint AS outgoing,
        COALESCE(SUM(adjustment_net),0)::bigint AS adjustment_net,
        COALESCE(SUM(closing_stock),0)::bigint AS closing_stock
        FROM filtered`, params);
      const items = await pool.query(cte + `SELECT item_type,item_id,product_id,product_name,sku,is_active,
        opening_stock,incoming,outgoing,adjustment_net,closing_stock
        FROM filtered ORDER BY product_name ASC,sku ASC NULLS LAST,item_id ASC
        LIMIT $4 OFFSET $5`, [...params, limit, offset]);
      return res.json({
        from, to, summary: summary.rows[0], items: items.rows, limit, offset,
        basis: 'محاسبه بر پایه موجودی فعلی و گردش‌های ثبت‌شده در دفتر انبار است.'
      });
    } catch (_error) {
      return res.status(500).json({ error: 'محاسبه گزارش موجودی ناموفق بود.' });
    }
  });

  return router;
};