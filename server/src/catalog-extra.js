const express = require('express');

module.exports = function createCatalogExtraRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();

  async function audit(req, action, entityType, entityId, afterData) {
    try {
      await pool.query(
        'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)',
        [req.admin.sub, action, entityType, String(entityId), afterData ? JSON.stringify(afterData) : null,
          req.ip || null, typeof req.get('user-agent') === 'string' ? req.get('user-agent').slice(0,1000) : null]
      );
    } catch (error) {
      console.error('Admin audit write failed:', error.message);
    }
  }

  function validateBrand(body, partial = false) {
    if (!partial && (typeof body.name !== 'string' || !body.name.trim() || typeof body.slug !== 'string' || !body.slug.trim())) return 'نام و شناسه نشانی برند الزامی است.';
    if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 160)) return 'نام برند معتبر نیست.';
    if (body.slug !== undefined && (typeof body.slug !== 'string' || !/^[a-zA-Z0-9\u0600-\u06FF_-]{1,180}$/.test(body.slug))) return 'شناسه نشانی برند معتبر نیست.';
    if (body.description !== undefined && body.description !== null && typeof body.description !== 'string') return 'توضیحات برند معتبر نیست.';
    if (body.logo_url !== undefined && body.logo_url !== null && (typeof body.logo_url !== 'string' || body.logo_url.length > 2000 || !/^https:\/\//i.test(body.logo_url))) return 'نشانی لوگو باید با https شروع شود.';
    if (body.is_active !== undefined && typeof body.is_active !== 'boolean') return 'وضعیت فعال بودن معتبر نیست.';
    return null;
  }

  router.get('/api/brands', async (_req, res) => {
    try {
      const result = await pool.query('SELECT id,name,slug,description,logo_url FROM brands WHERE is_active=TRUE ORDER BY name');
      res.json({ items: result.rows });
    } catch (_error) {
      res.status(500).json({ error: 'دریافت برندها ناموفق بود. مهاجرت امکانات فروشگاه را بررسی کنید.' });
    }
  });

  router.get('/api/admin/brands', requireAdmin, allowRoles('owner','manager','catalog'), async (_req,res) => {
    try {
      const result = await pool.query('SELECT id,name,slug,description,logo_url,is_active,created_at FROM brands ORDER BY name');
      res.json({items:result.rows});
    } catch (_error) { res.status(500).json({error:'دریافت برندها ناموفق بود.'}); }
  });

  router.post('/api/admin/brands', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    const error=validateBrand(req.body);
    if(error)return res.status(400).json({error});
    try {
      const b=req.body;
      const result=await pool.query('INSERT INTO brands (name,slug,description,logo_url) VALUES ($1,$2,$3,$4) RETURNING id,name,slug,description,logo_url,is_active',[b.name.trim(),b.slug.trim(),b.description||null,b.logo_url||null]);
      await audit(req,'brand.create','brand',result.rows[0].id,result.rows[0]);
      res.status(201).json({item:result.rows[0]});
    } catch(error) {
      if(error.code==='23505')return res.status(409).json({error:'نام یا شناسه نشانی برند تکراری است.'});
      res.status(500).json({error:'ثبت برند ناموفق بود.'});
    }
  });

  router.patch('/api/admin/brands/:id', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه برند معتبر نیست.'});
    const error=validateBrand(req.body,true);
    if(error)return res.status(400).json({error});
    const keys=['name','slug','description','logo_url','is_active'].filter(k=>Object.prototype.hasOwnProperty.call(req.body,k));
    if(!keys.length)return res.status(400).json({error:'موردی برای ویرایش ارسال نشده است.'});
    try {
      const values=keys.map(k=>typeof req.body[k]==='string'&&['name','slug'].includes(k)?req.body[k].trim():req.body[k]);
      const sets=keys.map((k,i)=>k+'=$'+(i+1));
      sets.push('updated_at=NOW()');
      values.push(req.params.id);
      const result=await pool.query('UPDATE brands SET '+sets.join(',')+' WHERE id=$'+values.length+' RETURNING id,name,slug,description,logo_url,is_active',values);
      if(!result.rowCount)return res.status(404).json({error:'برند پیدا نشد.'});
      await audit(req,'brand.update','brand',req.params.id,result.rows[0]);
      res.json({item:result.rows[0]});
    } catch(error) {
      if(error.code==='23505')return res.status(409).json({error:'نام یا شناسه نشانی برند تکراری است.'});
      res.status(500).json({error:'ویرایش برند ناموفق بود.'});
    }
  });

  router.delete('/api/admin/brands/:id', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه برند معتبر نیست.'});
    try {
      const result=await pool.query('UPDATE brands SET is_active=FALSE,updated_at=NOW() WHERE id=$1 AND is_active=TRUE RETURNING id',[req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'برند فعال پیدا نشد.'});
      await audit(req,'brand.deactivate','brand',req.params.id,{is_active:false});
      res.json({ok:true,message:'برند غیرفعال شد؛ محصولات و سوابق آن حذف نشدند.'});
    } catch(_error) { res.status(500).json({error:'غیرفعال‌سازی برند ناموفق بود.'}); }
  });

  router.get('/api/admin/product-attributes', requireAdmin, allowRoles('owner','manager','catalog'), async (_req,res) => {
    try {
      const result=await pool.query('SELECT id,name,unit,is_filterable,sort_order,is_active FROM product_attributes ORDER BY sort_order,name');
      res.json({items:result.rows});
    } catch(_error) { res.status(500).json({error:'دریافت ویژگی‌های محصول ناموفق بود.'}); }
  });

  router.post('/api/admin/product-attributes', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    const name=typeof req.body.name==='string'?req.body.name.trim():'';
    const unit=req.body.unit===undefined||req.body.unit===null?null:req.body.unit;
    const filterable=req.body.is_filterable===undefined?true:req.body.is_filterable;
    const sort=req.body.sort_order===undefined?0:req.body.sort_order;
    if(!name||name.length>120||(unit!==null&&(typeof unit!=='string'||unit.length>40))||typeof filterable!=='boolean'||!Number.isInteger(sort)||sort<0||sort>100000)
      return res.status(400).json({error:'نام، واحد، وضعیت فیلتر و ترتیب ویژگی معتبر نیست.'});
    try {
      const result=await pool.query('INSERT INTO product_attributes (name,unit,is_filterable,sort_order) VALUES ($1,$2,$3,$4) RETURNING id,name,unit,is_filterable,sort_order,is_active',[name,unit,filterable,sort]);
      await audit(req,'product_attribute.create','product_attribute',result.rows[0].id,result.rows[0]);
      res.status(201).json({item:result.rows[0]});
    } catch(error) {
      if(error.code==='23505')return res.status(409).json({error:'این ویژگی قبلاً ثبت شده است.'});
      res.status(500).json({error:'ثبت ویژگی ناموفق بود.'});
    }
  });

  router.put('/api/admin/products/:id/attributes', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
    if(!Array.isArray(req.body.attributes)||req.body.attributes.length>100)return res.status(400).json({error:'فهرست ویژگی‌ها معتبر نیست.'});
    const seen=new Set();
    for(const item of req.body.attributes) {
      if(!item||!validPositiveId(item.attribute_id)||typeof item.value!=='string'||!item.value.trim()||item.value.trim().length>240||seen.has(String(item.attribute_id)))
        return res.status(400).json({error:'شناسه یا مقدار ویژگی نامعتبر یا تکراری است.'});
      seen.add(String(item.attribute_id));
    }
    let client;
    try { client=await pool.connect(); }
    catch(_error) { return res.status(503).json({error:'اتصال به پایگاه داده موقتاً در دسترس نیست.'}); }
    try {
      await client.query('BEGIN');
      const product=await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE',[req.params.id]);
      if(!product.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({error:'محصول پیدا نشد.'}); }
      for(const item of req.body.attributes) {
        const valid=await client.query('SELECT id FROM product_attributes WHERE id=$1 AND is_active=TRUE',[item.attribute_id]);
        if(!valid.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({error:'یکی از ویژگی‌ها فعال یا معتبر نیست.'}); }
      }
      for(const item of req.body.attributes) {
        await client.query('INSERT INTO product_attribute_values (product_id,attribute_id,value) VALUES ($1,$2,$3) ON CONFLICT (product_id,attribute_id) DO UPDATE SET value=EXCLUDED.value',[req.params.id,item.attribute_id,item.value.trim()]);
      }
      const result=await client.query('SELECT pav.attribute_id,pa.name,pa.unit,pav.value FROM product_attribute_values pav JOIN product_attributes pa ON pa.id=pav.attribute_id WHERE pav.product_id=$1 ORDER BY pa.sort_order,pa.name',[req.params.id]);
      await client.query('COMMIT');
      await audit(req,'product.specifications.update','product',req.params.id,{attributes:result.rows});
      res.json({items:result.rows});
    } catch(_error) {
      await client.query('ROLLBACK');
      res.status(500).json({error:'ذخیره ویژگی‌های محصول ناموفق بود.'});
    } finally { client.release(); }
  });

  router.get('/api/products/:id/attributes', async (req,res) => {
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
    try {
      const result=await pool.query('SELECT pa.name,pa.unit,pav.value FROM product_attribute_values pav JOIN product_attributes pa ON pa.id=pav.attribute_id JOIN products p ON p.id=pav.product_id WHERE p.id=$1 AND p.is_active=TRUE AND pa.is_active=TRUE ORDER BY pa.sort_order,pa.name',[req.params.id]);
      res.json({items:result.rows});
    } catch(_error) { res.status(500).json({error:'دریافت مشخصات محصول ناموفق بود.'}); }
  });

  router.get('/api/admin/audit-logs', requireAdmin, allowRoles('owner','manager'), async (req,res) => {
    const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||50,1),100);
    const offset=Math.max(Number.parseInt(req.query.offset,10)||0,0);
    const entity=typeof req.query.entity_type==='string'?req.query.entity_type.trim().slice(0,80):'';
    try {
      const result=await pool.query('SELECT l.id,l.action,l.entity_type,l.entity_id,l.after_data,l.ip_address,l.created_at,a.full_name AS admin_name FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id WHERE ($1::text IS NULL OR l.entity_type=$1) ORDER BY l.created_at DESC,l.id DESC LIMIT $2 OFFSET $3',[entity || null,limit,offset]);
      res.json({items:result.rows,limit,offset});
    } catch(_error) { res.status(500).json({error:'دریافت سوابق فعالیت مدیران ناموفق بود.'}); }
  });

  return router;
};
