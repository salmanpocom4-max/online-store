'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
async function main() {
  const secret = 'test-secret-for-basalam-draft-resume-only-0123456789';
  process.env.JWT_SECRET = secret;
  const routes = new Map();
  const fakeRouter = { get(path,...handlers){routes.set('GET '+path,handlers);}, post(path,...handlers){routes.set('POST '+path,handlers);}, delete(path,...handlers){routes.set('DELETE '+path,handlers);} };
  const originalLoad = Module._load;
  Module._load = function(request,parent,isMain){if(request==='express')return {Router:()=>fakeRouter};return originalLoad.call(this,request,parent,isMain);};
  let createRouter;
  try { createRouter=require('../src/product-imports'); } finally { Module._load=originalLoad; }
  const item={name:'آزمایش محصول',sku:null,slug:'آزمایش-محصول-1',price_toman:12000,stock_quantity:0,description:null,image_url:null,variants:[]};
  const timestamp=Date.now();
  const signature=crypto.createHmac('sha256',secret).update(String(timestamp)+'.'+JSON.stringify([item])).digest('hex');
  const metadata={booth_url:'https://basalam.com/testbooth',offset:500,next_offset:1000,booth_product_count:2181};
  let insertedMetadata=null;
  const draft={id:41,source:'basalam',items:[item],draft_items:[item],selected_rows:[1],source_metadata:metadata,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+86400000).toISOString()};
  const pool={async query(sql,values){
    if(sql.includes('INSERT INTO product_import_drafts')){insertedMetadata=JSON.parse(values[5]);return {rows:[{id:41,source:'basalam',created_at:draft.created_at,expires_at:draft.expires_at}]};}
    if(sql.includes('SELECT id,source,items,draft_items,selected_rows,source_metadata'))return {rowCount:1,rows:[draft]};
    if(sql.includes('SELECT name,sku,slug,image_url FROM products'))return {rows:[]};
    throw new Error('Unexpected query: '+sql);
  }};
  createRouter({pool,requireAdmin:(_req,_res,next)=>next(),allowRoles:()=> (_req,_res,next)=>next()});
  async function invoke(method,path,req){
    const handlers=routes.get(method+' '+path);assert(handlers&&handlers.length,'route registered: '+method+' '+path);
    let statusCode=200,payload;const res={status(code){statusCode=code;return this;},json(value){payload=value;return this;}};
    await handlers[handlers.length-1](req,res);return {statusCode,payload};
  }
  const saved=await invoke('POST','/api/admin/product-imports/drafts',{body:{source:'basalam',items:[item],selected_rows:[1],import_token:timestamp+'.'+signature,source_metadata:metadata},admin:{sub:7}});
  assert.equal(saved.statusCode,201);assert.deepEqual(insertedMetadata,metadata);
  const restored=await invoke('GET','/api/admin/product-imports/drafts/:id',{params:{id:'41'},admin:{sub:7}});
  assert.equal(restored.statusCode,200);assert.deepEqual(restored.payload.source_metadata,metadata);assert.equal(restored.payload.selected_rows[0],1);
  const invalid=await invoke('POST','/api/admin/product-imports/drafts',{body:{source:'basalam',items:[item],selected_rows:[1],import_token:timestamp+'.'+signature,source_metadata:{...metadata,next_offset:400}},admin:{sub:7}});
  assert.equal(invalid.statusCode,400);
  console.log('Basalam draft-resume checks passed: metadata save/restore and invalid cursor rejection.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
