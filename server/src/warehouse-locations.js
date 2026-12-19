const express = require('express');

module.exports = function createWarehouseLocationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const managers = [requireAdmin, allowRoles('owner', 'manager')];
  const locationEditors = [requireAdmin, allowRoles('owner', 'manager', 'catalog', 'warehouse')];
  const types = ['warehouse', 'zone', 'aisle', 'shelf', 'bin'];
  const parentType = { zone: 'warehouse', aisle: 'zone', shelf: 'aisle', bin: 'shelf' };

  function validateText(value, max, required = false) {
    if (value === undefined || value === null) return required ? null : '';
    if (typeof value !== 'string') return null;
    const v = value.trim();
    return v.length <= max && (!required || v.length > 0) ? v : null;
  }

  router.get('/api/admin/warehouse-locations', requireAdmin, allowRoles('owner','manager','catalog','warehouse'), async (req,res) => {
    try {
      const result = await pool.query(
        `SELECT l.id,l.parent_id,l.code,l.name,l.location_type,l.description,l.is_active,
          p.name AS parent_name,p.code AS parent_code
         FROM warehouse_locations l LEFT JOIN warehouse_locations p ON p.id=l.parent_id
         WHERE ($1::boolean OR l.is_active=TRUE)
         ORDER BY COALESCE(p.name,l.name),l.location_type,l.name,l.id`,
        [['owner','manager'].includes(req.admin.role)]
      );
      res.json({items:result.rows});
    } catch (_error) { res.status(503).json({error:'دریافت محل‌های انبار ناموفق بود.'}); }
  });

  router.post('/api/admin/warehouse-locations', ...managers, async (req,res) => {
    const b=req.body||{};
    const code=validateText(b.code,40,true), name=validateText(b.name,120,true);
    const description=validateText(b.description,500);
    const type=b.location_type;
    const parentId=b.parent_id===null||b.parent_id===''||b.parent_id===undefined?null:Number(b.parent_id);
    if (!code||!name||description===null||!/^[A-Za-z0-9_-]+$/.test(code)||!types.includes(type)) return res.status(400).json({error:'کد، نام یا نوع محل انبار معتبر نیست.'});
    if ((type==='warehouse'&&parentId!==null)||(type!=='warehouse'&&(!Number.isSafeInteger(parentId)||parentId<=0))) return res.status(400).json({error:'ساختار محل معتبر نیست؛ انبار اصلی والد ندارد و بخش‌های بعدی باید والد داشته باشند.'});
    try {
      if(parentId!==null){
        const parent=await pool.query('SELECT location_type,is_active FROM warehouse_locations WHERE id=$1',[parentId]);
        if(!parent.rowCount||!parent.rows[0].is_active||parent.rows[0].location_type!==parentType[type]) return res.status(400).json({error:'محل والد فعال یا از نوع مناسب نیست.'});
      }
      const result=await pool.query(
        'INSERT INTO warehouse_locations(parent_id,code,name,location_type,description,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,parent_id,code,name,location_type,description,is_active',
        [parentId,code,name,type,description||null,req.admin.sub]
      );
      res.status(201).json({item:result.rows[0]});
    } catch(error) {
      if(error.code==='23505') return res.status(409).json({error:'این کد محل قبلاً ثبت شده است.'});
      res.status(500).json({error:'ثبت محل انبار ناموفق بود.'});
    }
  });

  router.patch('/api/admin/warehouse-locations/:id', ...managers, async (req,res) => {
    if(!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه محل معتبر نیست.'});
    const b=req.body||{}, fields=[], values=[];
    for(const [key,max] of [['code',40],['name',120],['description',500]]){
      if(Object.prototype.hasOwnProperty.call(b,key)){
        const value=validateText(b[key],max,key!=='description');
        if(value===null|| (key==='code'&&!/^[A-Za-z0-9_-]+$/.test(value))) return res.status(400).json({error:'اطلاعات محل معتبر نیست.'});
        fields.push(key);values.push(value||null);
      }
    }
    if(Object.prototype.hasOwnProperty.call(b,'is_active')){
      if(typeof b.is_active!=='boolean') return res.status(400).json({error:'وضعیت محل معتبر نیست.'});
      fields.push('is_active');values.push(b.is_active);
    }
    if(Object.prototype.hasOwnProperty.call(b,'parent_id')) return res.status(400).json({error:'تغییر والد محل پس از ایجاد مجاز نیست؛ محل جدید بسازید.'});
    if(!fields.length) return res.status(400).json({error:'تغییری برای ذخیره ارسال نشده است.'});
    try{
      if (b.is_active === false) {
        const used = await pool.query(
          `SELECT
             EXISTS(SELECT 1 FROM warehouse_locations WHERE parent_id=$1 AND is_active=TRUE) AS has_children,
             EXISTS(SELECT 1 FROM products WHERE default_location_id=$1) AS has_products,
             EXISTS(SELECT 1 FROM product_variants WHERE default_location_id=$1) AS has_variants,
             EXISTS(SELECT 1 FROM inventory_count_sessions WHERE location_id=$1 AND status='draft') AS has_open_counts,
             EXISTS(SELECT 1 FROM warehouse_location_stock WHERE location_id=$1 AND quantity>0) AS has_stock,
             EXISTS(SELECT 1 FROM warehouse_transfers WHERE (source_location_id=$1 OR destination_location_id=$1) AND status='draft') AS has_open_transfers`,
          [req.params.id]
        );
        const state=used.rows[0];
        if(state.has_children||state.has_products||state.has_variants||state.has_open_counts||state.has_stock||state.has_open_transfers)
          return res.status(409).json({error:'این محل هنوز زیرمجموعه، کالا/تنوع یا برنامه شمارش باز دارد. ابتدا موارد وابسته را به محل دیگری منتقل یا برنامه را نهایی کن.'});
      }
      const set=fields.map((key,i)=>key+'=$'+(i+1)).join(',');
      values.push(req.params.id);
      const result=await pool.query('UPDATE warehouse_locations SET '+set+',updated_at=NOW() WHERE id=$'+values.length+' RETURNING id,parent_id,code,name,location_type,description,is_active',values);
      if(!result.rowCount) return res.status(404).json({error:'محل پیدا نشد.'});
      res.json({item:result.rows[0]});
    }catch(error){
      if(error.code==='23505') return res.status(409).json({error:'این کد محل قبلاً ثبت شده است.'});
      res.status(500).json({error:'ویرایش محل انبار ناموفق بود.'});
    }
  });

  router.patch('/api/admin/products/:id/warehouse-location', ...locationEditors, async (req,res) => {
    if(!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه کالا معتبر نیست.'});
    const id=req.body?.location_id===null||req.body?.location_id===''?null:Number(req.body?.location_id);
    if(id!==null&&(!Number.isSafeInteger(id)||id<=0)) return res.status(400).json({error:'محل انتخاب‌شده معتبر نیست.'});
    try{
      if(id!==null){const loc=await pool.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE',[id]);if(!loc.rowCount)return res.status(400).json({error:'محل فعال پیدا نشد.'});}
      const result=await pool.query('UPDATE products SET default_location_id=$1,updated_at=NOW() WHERE id=$2 RETURNING id,default_location_id',[id,req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'کالا پیدا نشد.'});
      res.json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'ثبت محل نگهداری کالا ناموفق بود.'});}
  });

  router.patch('/api/admin/variants/:id/warehouse-location', ...locationEditors, async (req,res) => {
    if(!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه تنوع معتبر نیست.'});
    const id=req.body?.location_id===null||req.body?.location_id===''?null:Number(req.body?.location_id);
    if(id!==null&&(!Number.isSafeInteger(id)||id<=0)) return res.status(400).json({error:'محل انتخاب‌شده معتبر نیست.'});
    try{
      if(id!==null){const loc=await pool.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE',[id]);if(!loc.rowCount)return res.status(400).json({error:'محل فعال پیدا نشد.'});}
      const result=await pool.query('UPDATE product_variants SET default_location_id=$1,updated_at=NOW() WHERE id=$2 RETURNING id,product_id,default_location_id',[id,req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'تنوع کالا پیدا نشد.'});
      res.json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'ثبت محل نگهداری تنوع ناموفق بود.'});}
  });

  return router;
};
+(i+1)).join(',');
      values.push(req.params.id);
      const result=await pool.query('UPDATE warehouse_locations SET '+set+',updated_at=NOW() WHERE id=$'+values.length+' RETURNING id,parent_id,code,name,location_type,description,is_active',values);
      if(!result.rowCount) return res.status(404).json({error:'محل پیدا نشد.'});
      res.json({item:result.rows[0]});
    }catch(error){
      if(error.code==='23505') return res.status(409).json({error:'این کد محل قبلاً ثبت شده است.'});
      res.status(500).json({error:'ویرایش محل انبار ناموفق بود.'});
    }
  });

  router.patch('/api/admin/products/:id/warehouse-location', ...locationEditors, async (req,res) => {
    if(!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه کالا معتبر نیست.'});
    const id=req.body?.location_id===null||req.body?.location_id===''?null:Number(req.body?.location_id);
    if(id!==null&&(!Number.isSafeInteger(id)||id<=0)) return res.status(400).json({error:'محل انتخاب‌شده معتبر نیست.'});
    try{
      if(id!==null){const loc=await pool.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE',[id]);if(!loc.rowCount)return res.status(400).json({error:'محل فعال پیدا نشد.'});}
      const result=await pool.query('UPDATE products SET default_location_id=$1,updated_at=NOW() WHERE id=$2 RETURNING id,default_location_id',[id,req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'کالا پیدا نشد.'});
      res.json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'ثبت محل نگهداری کالا ناموفق بود.'});}
  });

  router.patch('/api/admin/variants/:id/warehouse-location', ...locationEditors, async (req,res) => {
    if(!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه تنوع معتبر نیست.'});
    const id=req.body?.location_id===null||req.body?.location_id===''?null:Number(req.body?.location_id);
    if(id!==null&&(!Number.isSafeInteger(id)||id<=0)) return res.status(400).json({error:'محل انتخاب‌شده معتبر نیست.'});
    try{
      if(id!==null){const loc=await pool.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE',[id]);if(!loc.rowCount)return res.status(400).json({error:'محل فعال پیدا نشد.'});}
      const result=await pool.query('UPDATE product_variants SET default_location_id=$1,updated_at=NOW() WHERE id=$2 RETURNING id,product_id,default_location_id',[id,req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'تنوع کالا پیدا نشد.'});
      res.json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'ثبت محل نگهداری تنوع ناموفق بود.'});}
  });

  return router;
};
