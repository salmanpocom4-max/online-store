'use strict';
const assert=require('node:assert/strict');
const Module=require('node:module');
async function main(){
 process.env.JWT_SECRET='test-secret-basalam-history-check-0123456789';
 const routes=new Map(),router={get(p,...h){routes.set('GET '+p,h)},post(p,...h){routes.set('POST '+p,h)},delete(p,...h){routes.set('DELETE '+p,h)}};
 const original=Module._load;Module._load=function(r,p,m){if(r==='express')return {Router:()=>router};return original.call(this,r,p,m)};
 let create;try{create=require('../src/product-imports')}finally{Module._load=original}
 const pool={async query(sql){if(sql.includes('INSERT INTO basalam_import_runs'))return {rows:[{id:12,status:'running'}],rowCount:1};
  if(sql.includes('FROM basalam_import_runs WHERE admin_id'))return {rows:[{id:12,booth_product_count:1000,scanned_count:500,imported_count:8}],rowCount:1};
  if(sql.includes('FROM basalam_import_runs WHERE id=$1 AND admin_id=$2'))return {rows:[{id:12,booth_product_count:1000}],rowCount:1};
  if(sql.includes('FROM basalam_import_run_pages'))return {rows:[{page_offset:0,scanned_count:500,imported_count:8}],rowCount:1};
  if(sql.includes('FROM basalam_product_links'))return {rows:[{source_product_id:'100',source_name:'چراغ قدیمی',source_price_toman:10000,source_description:'شرح قبلی',source_image_url:'https://img.example/old.jpg',product_id:55,store_name:'چراغ فروشگاه'}],rowCount:1};
  throw new Error('Unexpected query: '+sql)}};
 const fetchBooth=async()=>({vendor:{name:'غرفه آزمایشی'},booth_product_count:1,scanned_count:1,items:[{source_product_id:100,name:'چراغ جدید',price_toman:12000,description:'شرح جدید',image_url:'https://img.example/new.jpg'}]});
 create({pool,requireAdmin:(_q,_s,n)=>n(),allowRoles:()=> (_q,_s,n)=>n(),fetchBooth});
 async function invoke(method,path,req){const h=routes.get(method+' '+path);assert(h&&h.length,'route '+method+' '+path);let status=200,payload;const res={status(n){status=n;return this},json(x){payload=x;return this}};await h[h.length-1](req,res);return {status,payload}}
 const made=await invoke('POST','/api/admin/product-imports/basalam/runs',{body:{booth_url:'https://basalam.com/testbooth',booth_product_count:1000},admin:{sub:7}});assert.equal(made.status,201);assert.equal(made.payload.run.id,12);
 const list=await invoke('GET','/api/admin/product-imports/basalam/runs',{query:{},admin:{sub:7}});assert.equal(list.payload.items[0].imported_count,8);
 const detail=await invoke('GET','/api/admin/product-imports/basalam/runs/:id',{params:{id:'12'},admin:{sub:7}});assert.equal(detail.payload.pages.length,1);
 const changes=await invoke('POST','/api/admin/product-imports/basalam/changes',{body:{booth_url:'https://basalam.com/testbooth',offset:0},admin:{sub:7}});assert.equal(changes.payload.changed_count,1);assert.equal(changes.payload.changes[0].fields.length,4);assert.deepEqual(changes.payload.changes[0].fields.map(x=>x.field),['price','image','description','name']);
 console.log('Basalam history and change-detection checks passed.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
