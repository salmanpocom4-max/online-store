const searchInput = document.getElementById('searchInput');
let cards = [...document.querySelectorAll('.product-card')];
let categoryButtons = [...document.querySelectorAll('.category-card')];
const sortSelect = document.getElementById('sortSelect');
const resultCount = document.getElementById('resultCount');
const activeCategory = document.getElementById('activeCategory');
const emptyState = document.getElementById('emptyState');
const cartCount = document.getElementById('cartCount');
const cartDrawer = document.getElementById('cartDrawer');
const cartItems = document.getElementById('cartItems');
const cartTotal = document.getElementById('cartTotal');
const overlay = document.getElementById('overlay');
const toast = document.getElementById('toast');
const money = value => new Intl.NumberFormat('fa-IR').format(value);
const escapeText=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let selectedCategory = 'همه', selectedCategoryId = '', liveCatalogMode = false, liveCatalogLoaded = false, liveFetchTimer = null, liveRequestId = 0, liveCatalogOffset = 0, liveCatalogTotal = 0, liveCatalogLoadingMore = false;
const variantCache = Object.create(null);
let customerOrdersCache = [];
const CART_STORAGE_KEY = 'online_store_cart_v1';
function loadSavedCart(){
 try {
  const saved=JSON.parse(localStorage.getItem(CART_STORAGE_KEY)||'{}');
  if(!saved||typeof saved!=='object'||Array.isArray(saved))return {};
  return Object.fromEntries(Object.entries(saved).filter(([key,item])=>key&&item&&typeof item==='object'&&Number.isSafeInteger(item.quantity)&&item.quantity>0&&Number.isSafeInteger(item.price)&&item.price>=0&&typeof item.displayName==='string').map(([key,item])=>[key,{...item,stock:Number.isSafeInteger(item.stock)?item.stock:null,productId:Number.isSafeInteger(item.productId)?item.productId:null,variantId:Number.isSafeInteger(item.variantId)?item.variantId:null}]));
 } catch(_error){return {}}
}
let cart = loadSavedCart();
let toastTimer, suggestionRequestId=0;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}
const VARIANTS_KEY='store_demo_product_variants_v1', PRODUCTS_KEY='store_demo_products_v1';
function readLocalArray(key){try{const value=JSON.parse(localStorage.getItem(key)||'null');return Array.isArray(value)?value:[]}catch{return []}}
function renderAdminProducts(){
 const grid=document.getElementById('productGrid');if(!grid)return;
 grid.querySelectorAll('.local-admin-product').forEach(card=>card.remove());
 const localProducts=readLocalArray(PRODUCTS_KEY).filter(p=>p&&p.id!==undefined&&p.name);
 localProducts.forEach(p=>{
  const card=document.createElement('article');card.className='product-card local-admin-product';
  card.dataset.productId=String(p.id);card.dataset.category=String(p.category||'سایر');card.dataset.name=String(p.name);card.dataset.price=String(Number(p.price)||0);card.dataset.stock=String(Number(p.stock)||0);
  const media=document.createElement('div');media.className='product-image';
  if(p.image){const img=document.createElement('img');img.className='product-art';img.loading='lazy';img.alt=String(p.name);img.src=String(p.image);media.appendChild(img)}
  const info=document.createElement('div');info.className='product-info';
  const category=document.createElement('small');category.textContent=String(p.category||'سایر');
  const title=document.createElement('h3');title.textContent=String(p.name);
  const link=document.createElement('a');link.className='product-detail-link';link.href='product.html?id='+encodeURIComponent(p.id);link.textContent='مشاهده جزئیات محصول ←';
  const bottom=document.createElement('div');bottom.className='product-bottom';
  const price=document.createElement('strong');price.textContent=money(Number(p.price)||0)+' تومان';
  const button=document.createElement('button');button.className='add-button';button.type='button';button.dataset.product=String(p.name);button.textContent='افزودن +';
  bottom.append(price,button);info.append(category,title,link,bottom);card.append(media,info);grid.appendChild(card);
 });
 cards=[...document.querySelectorAll('.product-card')];
 cards.forEach(card=>{if(card.dataset.localBound==='1')return;card.dataset.localBound='1';attachVariantPicker(card);const button=card.querySelector('.add-button');if(button)button.addEventListener('click',()=>addCardToCart(card,button))});
}
renderAdminProducts();
function getCardVariants(card){
 if(card.dataset.productId&&variantCache[card.dataset.productId])return variantCache[card.dataset.productId];
 const products=readLocalArray(PRODUCTS_KEY),variants=readLocalArray(VARIANTS_KEY);
 const product=products.find(item=>String(item.name||'').trim()===String(card.dataset.name||'').trim());
 if(!product)return [];
 return variants.filter(v=>String(v.productId)===String(product.id)&&v.active!==false);
}
function selectedVariant(card){
 const id=card.dataset.selectedVariantId;
 return id?getCardVariants(card).find(v=>String(v.id)===String(id))||null:null;
}
function effectivePrice(card){const v=selectedVariant(card);return v?Number(v.price):Number(card.dataset.price)||0}
async function attachVariantPicker(card){
 if(card.querySelector('.variant-picker'))return;
 let variants=getCardVariants(card);
 const apiBase=new URLSearchParams(location.search).get('preview')==='1'?'':(localStorage.getItem('store_api_base_url')||'');
 if(card.dataset.productId&&/^https?:\/\//i.test(apiBase)&&!variantCache[card.dataset.productId]){
  const addButton=card.querySelector('.add-button');if(addButton)addButton.disabled=true;
  try{const response=await fetch(apiBase.replace(/\/+$/,'')+'/api/products/'+encodeURIComponent(card.dataset.productId)+'/variants',{headers:{Accept:'application/json'}});if(response.ok){const data=await response.json();variantCache[card.dataset.productId]=(data.items||[]).map(v=>({id:v.id,options:v.option_values||{},price:Number(v.price_toman),stock:Number(v.stock_quantity),sku:v.sku||''}));variants=variantCache[card.dataset.productId]}}catch{}
  if(addButton)addButton.disabled=false;
 }
 if(card.querySelector('.variant-picker'))return;
 if(!variants.length)return;
 const info=card.querySelector('.product-info'),bottom=card.querySelector('.product-bottom');if(!info||!bottom)return;
 const wrap=document.createElement('label');wrap.className='variant-picker';wrap.innerHTML='<span>انتخاب ویژگی محصول</span><select aria-label="انتخاب تنوع محصول"></select><small class="variant-stock"></small>';
 const select=wrap.querySelector('select');
 variants.forEach(v=>{const option=document.createElement('option');option.value=String(v.id);option.textContent=Object.entries(v.options||{}).map(([k,val])=>k+': '+val).join('، ')+' — '+money(v.price)+' تومان'+(Number(v.stock)<=0?' (ناموجود)':'');select.appendChild(option)});
 info.insertBefore(wrap,bottom);
 const apply=()=>{const v=variants.find(item=>String(item.id)===select.value)||variants[0];card.dataset.selectedVariantId=String(v.id);const price=bottom.querySelector('strong');if(price)price.innerHTML=money(v.price)+' <small>تومان</small>';const stock=wrap.querySelector('.variant-stock');if(stock)stock.textContent=Number(v.stock)>0?'موجودی: '+money(v.stock):'فعلاً ناموجود';const button=card.querySelector('.add-button');if(button){button.disabled=Number(v.stock)<=0;button.textContent=Number(v.stock)>0?'افزودن +':'ناموجود'}};select.addEventListener('change',apply);apply();
}
function addCardToCart(card,button){
 const name=card.dataset.name||button.dataset.product||'محصول';
 const variant=selectedVariant(card),key=variant?'variant-'+variant.id:'product-'+name;
 const stock=variant?Number(variant.stock):(card.dataset.stock!==undefined?Number(card.dataset.stock):null);
 if(stock!==null&&stock<=0){showToast('این کالا یا ترکیب فعلاً موجود نیست.');return}
 if(!cart[key])cart[key]={quantity:0,price:variant?Number(variant.price):Number(card.dataset.price),displayName:name+(variant?' — '+Object.entries(variant.options||{}).map(([k,v])=>k+': '+v).join('، '):''),stock,productId:Number(card.dataset.productId)||null,variantId:variant?.id||null};
 if(stock!==null&&cart[key].quantity>=stock){showToast('تعداد انتخابی از موجودی این تنوع بیشتر است.');return}
 cart[key].quantity++;updateCart();showToast('«'+cart[key].displayName+'» به سبد آزمایشی اضافه شد.');
}
function normalizeSearch(value) {
  return String(value || '').toLocaleLowerCase('fa').replace(/[يى]/g,'ی').replace(/ك/g,'ک')
    .replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[ًٌٍَُِّْٰ]/g,'').trim();
}
function editDistance(a,b) {
  if (a.length > 48 || b.length > 48) return 99;
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const next=[i];
    for(let j=1;j<=b.length;j++) next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));
    row=next;
  }
  return row[b.length];
}
function matchesSearch(card,term) {
  if(!term)return true;
  const haystack=normalizeSearch([card.dataset.name,card.dataset.category,card.dataset.sku,card.dataset.brand,card.dataset.model,card.dataset.country].join(' '));
  if(haystack.includes(term))return true;
  return term.split(/\s+/).some(word=>{
    if(word.length<3)return false;
    return haystack.split(/\s+/).some(part=>part.length>=3&&editDistance(word,part)<=Math.max(1,Math.floor(word.length*0.25)));
  });
}
function updateSearchSuggestions(term) {
  const list=document.getElementById('searchSuggestions');
  if(!list)return;
  const normalized=normalizeSearch(term);
  const local=cards.map(card=>({name:card.dataset.name,haystack:normalizeSearch([card.dataset.name,card.dataset.category,card.dataset.sku,card.dataset.brand,card.dataset.model,card.dataset.country].join(' '))}))
    .filter(item=>!normalized||item.haystack.includes(normalized)||item.name.toLocaleLowerCase('fa').includes(term.toLocaleLowerCase('fa')))
    .slice(0,7);
  const paint=items=>list.replaceChildren(...items.slice(0,10).map(item=>{const option=document.createElement('option');option.value=item.name;return option}));
  paint(local);
  const apiBase=new URLSearchParams(location.search).get('preview')==='1'?'':(localStorage.getItem('store_api_base_url')||'');
  if(normalized.length<2||!/^https?:\/\//i.test(apiBase))return;
  const requestId=++suggestionRequestId;
  fetch(apiBase.replace(/\/+$/,'')+'/api/search/suggestions?q='+encodeURIComponent(term),{headers:{Accept:'application/json'}})
    .then(response=>response.ok?response.json():null).then(data=>{
      if(requestId!==suggestionRequestId||!data)return;
      const remote=(data.products||[]).map(item=>({name:item.name})).filter(item=>item.name);
      const merged=[...remote,...local].filter((item,index,all)=>all.findIndex(other=>other.name===item.name)===index);
      paint(merged);
    }).catch(()=>{});
}
function filterProducts() {
  if(liveCatalogMode){clearTimeout(liveFetchTimer);liveCatalogOffset=0;liveCatalogLoadingMore=false;liveFetchTimer=setTimeout(fetchLiveCatalog,260);return}
  const term=normalizeSearch(searchInput.value),brand=normalizeSearch(document.getElementById('filterBrand')?.value),model=normalizeSearch(document.getElementById('filterModel')?.value),country=normalizeSearch(document.getElementById('filterCountry')?.value);
  const min=Number(document.getElementById('minPrice')?.value)||0,max=Number(document.getElementById('maxPrice')?.value)||Infinity,stockMode=document.getElementById('stockFilter')?.value||'all';
  updateSearchSuggestions(searchInput.value.trim());let visible=0;
  cards.forEach(card=>{
    const categoryMatch=selectedCategory==='همه'||card.dataset.category===selectedCategory;
    const metadata=normalizeSearch([card.dataset.brand,card.dataset.model,card.dataset.country,card.dataset.sku].join(' '));
    const brandMatch=!brand||normalizeSearch(card.dataset.brand).includes(brand),modelMatch=!model||normalizeSearch(card.dataset.model).includes(model),countryMatch=!country||normalizeSearch(card.dataset.country).includes(country);
    const price=effectivePrice(card),priceMatch=price>=min&&price<=max;
    const stock=Number(card.dataset.stock),stockMatch=stockMode==='all'||(stockMode==='available'?(Number.isFinite(stock)&&stock>0):stockMode==='unavailable'?(Number.isFinite(stock)&&stock<=0):true);
    card.hidden=!(categoryMatch&&matchesSearch(card,term)&&brandMatch&&modelMatch&&countryMatch&&priceMatch&&stockMatch);
    if(!card.hidden)visible++;
  });
  resultCount.textContent=money(visible)+' محصول';activeCategory.textContent=selectedCategory==='همه'?'همه کالاها':selectedCategory;emptyState.hidden=visible!==0;
}
function wireCategoryButtons(){
 categoryButtons=[...document.querySelectorAll('.category-card')];
 categoryButtons.forEach(button=>button.addEventListener('click',()=>{
  categoryButtons.forEach(item=>item.classList.remove('active'));button.classList.add('active');
  selectedCategory=button.dataset.category;selectedCategoryId=button.dataset.categoryId||'';filterProducts();
 }));
}
wireCategoryButtons();
searchInput.addEventListener('input', filterProducts);
const loadMoreButton=document.getElementById('loadMoreProducts');
if(loadMoreButton)loadMoreButton.addEventListener('click',()=>{
 if(!liveCatalogMode||liveCatalogLoadingMore)return;
 liveCatalogLoadingMore=true;loadMoreButton.disabled=true;loadMoreButton.textContent='در حال دریافت...';
 fetchLiveCatalog().finally(()=>{liveCatalogLoadingMore=false;loadMoreButton.disabled=false;loadMoreButton.textContent='نمایش محصولات بیشتر'});
});
sortSelect.addEventListener('change', () => {
  if(liveCatalogMode){filterProducts();return}
  const grid = document.getElementById('productGrid');
  const sorted = [...cards].sort((a, b) => {
    if (sortSelect.value === 'low') return Number(a.dataset.price) - Number(b.dataset.price);
    if (sortSelect.value === 'high') return Number(b.dataset.price) - Number(a.dataset.price);
    if (sortSelect.value === 'name') return a.dataset.name.localeCompare(b.dataset.name, 'fa');
    return cards.indexOf(a) - cards.indexOf(b);
  });
  sorted.forEach(card => grid.appendChild(card));
});
cards.forEach(card=>{if(card.dataset.localBound==='1')return;card.dataset.localBound='1';attachVariantPicker(card);const button=card.querySelector('.add-button');if(button)button.addEventListener('click',()=>addCardToCart(card,button))});
['filterBrand','filterModel','filterCountry','minPrice','maxPrice','stockFilter'].forEach(id=>document.getElementById(id)?.addEventListener('input',filterProducts));
function updateCart() {
  for(const [key,item] of Object.entries(cart))if(!item||!Number.isSafeInteger(item.quantity)||item.quantity<=0)delete cart[key];
  try{localStorage.setItem(CART_STORAGE_KEY,JSON.stringify(cart));}catch(_error){showToast('ذخیره سبد خرید در این مرورگر ممکن نشد.');}
  const entries = Object.entries(cart).filter(([, item]) => item.quantity > 0);
  const totalQuantity = entries.reduce((sum, [, item]) => sum + item.quantity, 0);
  const totalPrice = entries.reduce((sum, [, item]) => sum + item.quantity * item.price, 0);
  cartCount.textContent = money(totalQuantity);
  cartTotal.textContent = money(totalPrice) + ' تومان';
  if (!entries.length) {
    cartItems.innerHTML = '<div class="cart-empty"><span>▱</span><strong>سبد خرید خالی است</strong><small>از بین محصولات، کالایی انتخاب کن.</small></div>';
    return;
  }
  cartItems.innerHTML = entries.map(([name, item]) => {
    const stockKnown=Number.isSafeInteger(item.stock)&&item.stock>=0;
    const overStock=stockKnown&&item.quantity>item.stock;
    const stockNote=stockKnown?'<small class="cart-stock-note">'+(overStock?'موجودی تغییر کرده؛ تعداد را اصلاح کن.':'موجودی: '+money(item.stock))+'</small>':'';
    return '<div class="cart-row"><div><strong>' + escapeText(item.displayName) + '</strong><small>' + money(item.price) + ' تومان</small>'+stockNote+'</div><div class="quantity"><button type="button" data-action="plus" data-name="' + escapeText(name) + '" aria-label="افزایش تعداد"'+(stockKnown&&item.quantity>=item.stock?' disabled':'')+'>+</button><span>' + money(item.quantity) + '</span><button type="button" data-action="minus" data-name="' + escapeText(name) + '" aria-label="کاهش تعداد">−</button></div></div>';
  }).join('');
}
cartItems.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const name = button.dataset.name;
  if (!cart[name]) return;
  if(button.dataset.action==='plus'&&cart[name].stock!==null&&cart[name].quantity>=cart[name].stock){showToast('موجودی این تنوع کافی نیست.');return}
  cart[name].quantity += button.dataset.action === 'plus' ? 1 : -1;
  if (cart[name].quantity <= 0) delete cart[name];
  updateCart();
});
function openCart() {
  cartDrawer.classList.add('open');
  overlay.classList.add('open');
  cartDrawer.setAttribute('aria-hidden', 'false');
}
function closeCart() {
  cartDrawer.classList.remove('open');
  overlay.classList.remove('open');
  cartDrawer.setAttribute('aria-hidden', 'true');
}
document.getElementById('cartButton').addEventListener('click', openCart);
document.getElementById('closeCart').addEventListener('click', closeCart);
overlay.addEventListener('click', closeCart);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeCart(); });
const customerApiBase=()=>new URLSearchParams(location.search).get('preview')==='1'?'':(localStorage.getItem('store_api_base_url')||'').replace(/\/+$/,'');
let customerToken=sessionStorage.getItem('store_customer_token')||'';
let customerAfterLogin='';
let pendingWishlistProductId=0;
let wishlistIds=new Set();
let compareProductIds=new Set();
let customerModal;
function customerRequest(path,options={}) {
 const base=customerApiBase();
 if(!/^https?:\/\//i.test(base)) throw new Error('نشانی API فروشگاه تنظیم نشده است.');
 const headers={Accept:'application/json','Content-Type':'application/json',...(options.headers||{})};
 if(customerToken)headers.Authorization='Bearer '+customerToken;
 return fetch(base+path,{...options,headers}).then(async response=>{
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'ارتباط با فروشگاه ناموفق بود.');
  return data;
 });
}
function ensureCustomerModal(){
 if(customerModal)return customerModal;
 customerModal=document.createElement('div');customerModal.className='customer-modal-shell';customerModal.hidden=true;
 customerModal.innerHTML='<div class="customer-modal-backdrop" data-customer-close></div><section class="customer-modal" role="dialog" aria-modal="true" aria-labelledby="customerModalTitle"><button class="customer-modal-close" type="button" data-customer-close aria-label="بستن">×</button><h2 id="customerModalTitle">ورود به حساب مشتری</h2><p class="customer-modal-note">برای ثبت سفارش، شماره موبایل خود را تأیید کن.</p><div class="customer-modal-body"></div><p class="customer-modal-error" role="alert"></p></section>';
 document.body.appendChild(customerModal);
 customerModal.addEventListener('click',async event=>{if(event.target.closest('[data-customer-close]'))closeCustomerModal()});
 customerModal.addEventListener('submit',async event=>{
  const form=event.target.closest('form[data-customer-form]');if(!form)return;event.preventDefault();
  const error=customerModal.querySelector('.customer-modal-error');error.textContent='';
  const submit=form.querySelector('button[type="submit"]');if(submit)submit.disabled=true;
  try{
   if(form.dataset.customerForm==='request-otp'){
    const phone=form.elements.phone.value.trim().replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    await customerRequest('/api/customer/otp/request',{method:'POST',body:JSON.stringify({phone})});
    customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="verify-otp"><label>شماره موبایل<input name="phone" value="'+escapeText(phone)+'" readonly></label><label>کد شش‌رقمی پیامک‌شده<input name="code" inputmode="numeric" pattern="[0-9۰-۹]{6}" maxlength="6" required autocomplete="one-time-code"></label><button type="submit">تأیید و ورود</button><button type="button" class="customer-secondary" data-customer-back>تغییر شماره</button></form>';
   }else if(form.dataset.customerForm==='verify-otp'){
    const phone=form.elements.phone.value,code=form.elements.code.value.replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const data=await customerRequest('/api/customer/otp/verify',{method:'POST',body:JSON.stringify({phone,code})});
    customerToken=data.token;sessionStorage.setItem('store_customer_token',customerToken);
    await refreshWishlist();
    if(pendingWishlistProductId){const pending=pendingWishlistProductId;pendingWishlistProductId=0;await customerRequest('/api/customer/wishlist',{method:'POST',body:JSON.stringify({product_id:pending})});wishlistIds.add(pending);showToast('محصول به علاقه‌مندی‌های حساب شما اضافه شد.');}
    customerModal.querySelector('.customer-modal-note').textContent='ورود با موفقیت انجام شد.';
    customerModal.querySelector('.customer-modal-body').innerHTML='<p class="customer-success">شماره موبایل تأیید شد.</p><button type="button" data-customer-checkout>ادامه ثبت سفارش</button><button type="button" class="customer-secondary" data-customer-profile>پروفایل من</button><button type="button" class="customer-secondary" data-customer-addresses>مدیریت نشانی‌ها</button><button type="button" class="customer-secondary" data-customer-wishlist>علاقه‌مندی‌های من</button><button type="button" class="customer-secondary" data-customer-orders>سفارش‌های من</button><button type="button" class="customer-secondary" data-customer-support>پشتیبانی</button><button type="button" class="customer-secondary" data-customer-wholesale>درخواست همکاری عمده</button>';
    showToast('ورود مشتری با موفقیت انجام شد.');
    if(customerAfterLogin==='checkout')startCustomerCheckout();
   }else if(form.dataset.customerForm==='profile-update'){
    const data=await customerRequest('/api/customer/me',{method:'PATCH',body:JSON.stringify({full_name:form.elements.full_name.value})});
    showToast(data.message||'پروفایل ذخیره شد.');showCustomerProfile();
   }else if(form.dataset.customerForm==='save-address'){
    const payload=Object.fromEntries(new FormData(form).entries());
    const address=await customerRequest('/api/customer/addresses',{method:'POST',body:JSON.stringify(payload)});
    showToast('نشانی ثبت شد.');
    if(form.dataset.forCheckout==='true')placeCustomerOrder(address.item.id,form.elements.payment_method?.value||'card_transfer');
    else showCustomerAddresses();
   }else if(form.dataset.customerForm==='place-order'){
    placeCustomerOrder(form.elements.address_id.value,form.elements.payment_method.value);
   }else if(form.dataset.customerForm==='guest-checkout'){
    await placeGuestOrder(form);
   }else if(form.dataset.customerForm==='support-ticket'){
    await customerRequest('/api/customer/support/tickets',{method:'POST',body:JSON.stringify({subject:form.elements.subject.value,message:form.elements.message.value})});
    showToast('درخواست پشتیبانی ثبت شد.');showCustomerSupport();
   }else if(form.dataset.customerForm==='review-submit'){
    await customerRequest('/api/customer/reviews',{method:'POST',body:JSON.stringify({order_item_id:form.elements.order_item_id.value,rating:Number(form.elements.rating.value),title:form.elements.title.value,body:form.elements.body.value})});
    showToast('نظر برای بررسی ارسال شد.');showCustomerOrders();
   }else if(form.dataset.customerForm==='return-submit'){
    const items=[...form.querySelectorAll('[data-return-item]')].map(input=>({order_item_id:input.dataset.orderItemId,quantity:Number(input.value)})).filter(item=>item.quantity>0);
    if(!items.length)throw new Error('تعداد حداقل یک کالا را برای مرجوعی وارد کن.');
    await customerRequest('/api/customer/returns',{method:'POST',body:JSON.stringify({order_id:form.elements.order_id.value,reason:form.elements.reason.value,items})});
    showToast('درخواست مرجوعی ثبت شد.');showCustomerOrders();
   }else if(form.dataset.customerForm==='wholesale-apply'){
    await customerRequest('/api/customer/wholesale-memberships',{method:'POST',body:JSON.stringify({group_id:form.elements.group_id.value,business_name:form.elements.business_name.value,business_registration:form.elements.business_registration.value})});
    showToast('درخواست همکاری ارسال شد.');customerModal.querySelector('.customer-modal-body').innerHTML='<p class="customer-success">درخواست همکاری برای بررسی مدیر فروشگاه ارسال شد.</p>';
   }else if(form.dataset.customerForm==='support-reply'){
    await customerRequest('/api/customer/support/tickets/'+Number(form.elements.ticket_id.value)+'/reply',{method:'POST',body:JSON.stringify({message:form.elements.message.value})});
    showToast('پیام ارسال شد.');showCustomerSupportMessages(form.elements.ticket_id.value);
   }
  }catch(err){error.textContent=err.message||'عملیات انجام نشد.';}
  finally{if(submit)submit.disabled=false;}
 });
 customerModal.addEventListener('click',async event=>{
  if(event.target.closest('[data-customer-back]'))showCustomerLogin();
  if(event.target.closest('[data-customer-checkout]'))startCustomerCheckout();
  if(event.target.closest('[data-guest-checkout]'))showGuestCheckoutForm();
  if(event.target.closest('[data-account-checkout]')){customerAfterLogin='checkout';showCustomerLogin();}
  if(event.target.closest('[data-customer-addresses]'))showCustomerAddresses();
  if(event.target.closest('[data-customer-profile]'))showCustomerProfile();
  const newAddressButton=event.target.closest('[data-customer-new-address]');if(newAddressButton)showCustomerAddressForm(newAddressButton.dataset.customerNewAddress==='checkout');
  if(event.target.closest('[data-customer-logout]')){customerToken='';sessionStorage.removeItem('store_customer_token');showCustomerLogin();}
  if(event.target.closest('[data-customer-orders]'))showCustomerOrders();
  const invoiceButton=event.target.closest('[data-customer-invoice]');if(invoiceButton)printCustomerInvoice(invoiceButton.dataset.customerInvoice);
  if(event.target.closest('[data-customer-wishlist]'))showCustomerWishlist();
  const wishlistRemove=event.target.closest('[data-wishlist-remove]');if(wishlistRemove){try{await customerRequest('/api/customer/wishlist/'+Number(wishlistRemove.dataset.wishlistRemove),{method:'DELETE'});wishlistIds.delete(Number(wishlistRemove.dataset.wishlistRemove));showCustomerWishlist();showToast('محصول از علاقه‌مندی‌ها حذف شد.')}catch(error){customerModal.querySelector('.customer-modal-error').textContent=error.message}}
  if(event.target.closest('[data-customer-support]'))showCustomerSupport();
  if(event.target.closest('[data-customer-wholesale]'))showWholesaleApplication();
  const ticketButton=event.target.closest('[data-customer-ticket]');if(ticketButton)showCustomerSupportMessages(ticketButton.dataset.customerTicket);
  const reviewButton=event.target.closest('[data-customer-review]');if(reviewButton)showCustomerReviewForm(reviewButton.dataset.customerReview);
  const returnButton=event.target.closest('[data-customer-return]');if(returnButton)showCustomerReturnForm(returnButton.dataset.customerReturn);
  const quoteButton=event.target.closest('[data-customer-quote]');if(quoteButton)respondToShippingQuote(quoteButton.dataset.orderId,quoteButton.dataset.customerQuote);
  const cancelOrderButton=event.target.closest('[data-customer-cancel]');if(cancelOrderButton)cancelCustomerOrder(cancelOrderButton.dataset.customerCancel);
 });
 return customerModal;
}
function openCustomerModal(){ensureCustomerModal();customerModal.hidden=false;document.body.classList.add('customer-modal-open')}
function closeCustomerModal(){if(customerModal)customerModal.hidden=true;document.body.classList.remove('customer-modal-open')}
function showCustomerLogin(){
 openCustomerModal();
 customerModal.querySelector('#customerModalTitle').textContent='ورود / ثبت‌نام مشتری';
 customerModal.querySelector('.customer-modal-note').textContent='شماره موبایل ایران را وارد کن تا کد یک‌بارمصرف برایت ارسال شود.';
 customerModal.querySelector('.customer-modal-error').textContent='';
 customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="request-otp"><label>شماره موبایل<input name="phone" type="tel" inputmode="tel" placeholder="۰۹۱۲۱۲۳۴۵۶۷" required autocomplete="tel"></label><button type="submit">ارسال کد تأیید</button></form>';
}
async function showCustomerProfile(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='پروفایل من';
 customerModal.querySelector('.customer-modal-error').textContent='';
 try{
  const data=await customerRequest('/api/customer/me'),customer=data.customer||{};
  customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="profile-update"><label>نام و نام خانوادگی<input name="full_name" maxlength="120" value="'+escapeText(customer.full_name||'')+'" placeholder="نام شما"></label><label>شماره موبایل تأییدشده<input value="'+escapeText(customer.phone||'')+'" readonly></label><button type="submit">ذخیره پروفایل</button></form>';
 }catch(error){customerModal.querySelector('.customer-modal-error').textContent=error.message}
}
async function showCustomerWishlist(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='علاقه‌مندی‌های من';
 customerModal.querySelector('.customer-modal-error').textContent='';
 try{
  const data=await customerRequest('/api/customer/wishlist'),items=data.items||[];
  customerModal.querySelector('.customer-modal-body').innerHTML=items.length?items.map(item=>'<article class="customer-wishlist-item"><div><strong>'+escapeText(item.name)+'</strong><p>'+money(item.price_toman)+' تومان · '+(Number(item.stock_quantity)>0?'موجود':'ناموجود')+'</p><a href="product.html?id='+Number(item.id)+'">مشاهده محصول</a></div><button type="button" class="customer-secondary" data-wishlist-remove="'+Number(item.id)+'">حذف</button></article>').join(''):'<p>هنوز محصولی به علاقه‌مندی‌ها اضافه نکرده‌ای.</p>';
 }catch(error){customerModal.querySelector('.customer-modal-error').textContent=error.message}
}
async function showCustomerAddresses(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='نشانی‌های من';
 customerModal.querySelector('.customer-modal-error').textContent='';
 try{
  const data=await customerRequest('/api/customer/addresses');
  const items=data.items||[];
  customerModal.querySelector('.customer-modal-body').innerHTML=items.map(a=>'<div class="customer-address"><strong>'+escapeText(a.title||a.city)+'</strong><p>'+escapeText(a.recipient_name)+'، '+escapeText(a.province)+'، '+escapeText(a.city)+'، '+escapeText(a.address)+'</p></div>').join('')+'<button type="button" data-customer-new-address>افزودن نشانی جدید</button>';
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
function showCustomerAddressForm(forCheckout=false,paymentMethod='card_transfer'){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='ثبت نشانی تحویل';
 customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="save-address" data-for-checkout="'+(forCheckout?'true':'false')+'"><label>عنوان نشانی<input name="title" placeholder="خانه / محل کار"></label><label>نام گیرنده<input name="recipient_name" required></label><label>موبایل گیرنده<input name="recipient_phone" type="tel" required></label><label>استان<input name="province" required></label><label>شهر<input name="city" required></label><label>کد پستی<input name="postal_code"></label><label>نشانی کامل<textarea name="address" required rows="3"></textarea></label>'+(forCheckout?'<label>روش پرداخت<select name="payment_method"><option value="card_transfer">کارت‌به‌کارت</option><option value="cash_on_delivery">پرداخت هنگام تحویل</option></select></label>':'')+'<button type="submit">ذخیره نشانی</button></form>';
}

async function showCustomerOrders(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='سفارش‌های من';
 try{
  const data=await customerRequest('/api/customer/orders');
  customerOrdersCache=Array.isArray(data.items)?data.items:[];
  customerModal.querySelector('.customer-modal-body').innerHTML=customerOrdersCache.map(order=>{
   const quoteStatus=order.shipping_quote_status||'awaiting_store_quote';
   const quoteText={awaiting_store_quote:'در انتظار تعیین هزینه ارسال فروشگاه',pending_customer:'هزینه ارسال در انتظار تأیید شما',accepted:'هزینه ارسال تأیید شده',rejected:'هزینه ارسال رد شده'}[quoteStatus]||quoteStatus;
   const historyLabels={pending_review:'در انتظار بررسی',awaiting_payment:'در انتظار پرداخت',paid:'پرداخت‌شده',preparing:'در حال آماده‌سازی',shipped:'ارسال‌شده',delivered:'تحویل‌شده',cancelled:'لغوشده',returned:'مرجوع‌شده'};
   const historyHtml=(order.status_history||[]).length?'<details class="customer-order-history"><summary>تاریخچه وضعیت سفارش</summary><ol>'+order.status_history.map(h=>'<li><strong>'+escapeText(historyLabels[h.to_status]||h.to_status)+'</strong><small>'+escapeText(new Date(h.created_at).toLocaleString('fa-IR'))+'</small>'+(h.note?'<p>'+escapeText(h.note)+'</p>':'')+'</li>').join('')+'</ol></details>':'';
   const shipmentInfo=order.shipping_carrier||order.tracking_number||order.tracking_url?'<div class="customer-shipment"><strong>اطلاعات مرسوله</strong>'+(order.shipping_carrier?'<p>شرکت حمل‌ونقل: '+escapeText(order.shipping_carrier)+'</p>':'')+(order.tracking_number?'<p>کد رهگیری: <b>'+escapeText(order.tracking_number)+'</b></p>':'')+(order.tracking_url?'<p><a href="'+escapeText(order.tracking_url)+'" target="_blank" rel="noopener noreferrer">پیگیری مرسوله</a></p>':'')+(order.shipped_at?'<p>تاریخ ثبت ارسال: '+escapeText(new Date(order.shipped_at).toLocaleString('fa-IR'))+'</p>':'')+'</div>':'';
   const quoteActions=quoteStatus==='pending_customer'?'<div class="customer-quote-actions"><button type="button" data-customer-quote="accepted" data-order-id="'+Number(order.id)+'">تأیید هزینه ارسال</button><button type="button" class="customer-secondary" data-customer-quote="rejected" data-order-id="'+Number(order.id)+'">رد هزینه ارسال</button></div>':'';
   const cancelAction=['pending_review','awaiting_payment'].includes(order.status)&&order.payment_status==='unpaid'?'<button type="button" class="customer-secondary" data-customer-cancel="'+Number(order.id)+'">لغو سفارش</button>':'';
   const statusLabels={pending_review:'در انتظار بررسی فروشگاه',awaiting_payment:'در انتظار پرداخت',paid:'پرداخت‌شده',preparing:'در حال آماده‌سازی',shipped:'ارسال‌شده',delivered:'تحویل‌شده',cancelled:'لغوشده',returned:'مرجوع‌شده'};
   const statusText=statusLabels[order.status]||'در حال پیگیری';
   const quotePending=quoteStatus==='awaiting_store_quote';
    const quoteAwaitingApproval=quoteStatus==='pending_customer';
    const shippingDisplay=quotePending?'هنوز تعیین نشده':money(Number(order.shipping_fee_toman)||0)+' تومان';
    const quoteRejected=quoteStatus==='rejected';
    const totalLabel=quotePending?'جمع فعلی کالاها (موقت)':quoteAwaitingApproval?'مبلغ پس از تأیید هزینه ارسال':quoteRejected?'مبلغ سفارش؛ هزینه ارسال رد شده':'مبلغ سفارش';
    const totalNotice=quotePending?'<p class="customer-quote-status">مبلغ نهایی پس از تعیین هزینه ارسال مشخص می‌شود.</p>':quoteRejected?'<p class="customer-quote-status">هزینه ارسال رد شده است؛ این مبلغ نهایی قابل پرداخت نیست.</p>':'';
    return '<article class="customer-order"><strong>'+escapeText(order.order_number)+'</strong><span>'+escapeText(statusText)+'</span><p>مبلغ کالاها: '+money(Number(order.subtotal_toman)||0)+' تومان</p><p>هزینه ارسال: '+shippingDisplay+'</p><p>'+totalLabel+': <b>'+money(Number(order.total_toman)||0)+' تومان</b></p>'+totalNotice+'<p class="customer-quote-status">'+escapeText(quoteText)+'</p>'+shipmentInfo+historyHtml+(order.shipping_quote_note?'<p>'+escapeText(order.shipping_quote_note)+'</p>':'')+quoteActions+cancelAction+'<div>'+((order.items||[]).map(item=>'<div class="customer-order-line">'+escapeText(item.product_name)+' × '+money(item.quantity)+(item.variant?' — '+escapeText(item.variant):'')+(order.status==='delivered'?'<div><button type="button" class="customer-secondary" data-customer-review="'+Number(item.id)+'">ثبت نظر</button></div>':'')+'</div>').join(''))+'</div>'+(order.status==='delivered'?'<button type="button" class="customer-secondary" data-customer-return="'+Number(order.id)+'">درخواست مرجوعی</button>':'')+'<button type="button" class="customer-secondary" data-customer-invoice="'+Number(order.id)+'">مشاهده / چاپ فاکتور</button></article>';
  }).join('')||'<p>هنوز سفارشی ثبت نکرده‌ای.</p>';
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
function printCustomerInvoice(orderId){
 const order=customerOrdersCache.find(item=>Number(item.id)===Number(orderId));
 if(!order){showToast('اطلاعات سفارش پیدا نشد؛ فهرست را دوباره باز کن.');return}
 const printWindow=window.open('','_blank');
 if(!printWindow){showToast('مرورگر بازشدن پنجره فاکتور را مسدود کرد؛ اجازه بازشدن پنجره را فعال کن.');return}
 const quoteStatus=order.shipping_quote_status||'awaiting_store_quote';
 const quotePending=quoteStatus==='awaiting_store_quote';
 const quoteAwaitingApproval=quoteStatus==='pending_customer';
 const quoteRejected=quoteStatus==='rejected';
 const shippingText=quotePending?'هنوز توسط فروشگاه تعیین نشده':money(Number(order.shipping_fee_toman)||0)+' تومان';
 const totalCaption=quotePending?'جمع فعلی کالاها (موقت)':quoteAwaitingApproval?'مبلغ پس از تأیید هزینه ارسال':quoteRejected?'مبلغ سفارش؛ هزینه ارسال رد شده':'مبلغ سفارش';
 const invoiceNotice=quotePending?'هزینه ارسال هنوز اعلام نشده است؛ مبلغ زیر نهایی نیست.':quoteAwaitingApproval?'هزینه ارسال اعلام شده اما هنوز توسط مشتری تأیید نشده است.':quoteRejected?'هزینه ارسال رد شده است؛ این برگه مبلغ قابل پرداخت نهایی نیست.':'این برگه خلاصه سفارش ثبت‌شده است و رسید پرداخت بانکی محسوب نمی‌شود.';
 const rows=(order.items||[]).map(item=>'<tr><td>'+escapeText(item.product_name)+'</td><td>'+escapeText(item.sku||'—')+'</td><td>'+money(Number(item.quantity)||0)+'</td><td>'+money(Number(item.unit_price_toman)||0)+'</td><td>'+money(Number(item.line_total_toman)||0)+'</td></tr>').join('');
 const html='<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فاکتور '+escapeText(order.order_number)+'</title><style>body{font-family:Tahoma,Arial,sans-serif;color:#222;margin:28px;line-height:1.8}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{border:1px solid #ccc;padding:8px;text-align:right}th{background:#f3f4f6}.total{font-size:18px;font-weight:bold}.muted{color:#555}.notice{padding:10px;background:#fff7e6;border:1px solid #e8d5a5;border-radius:6px}@media print{button{display:none}body{margin:0}}</style><h1>فاکتور سفارش اینترنتی</h1><p>شماره سفارش: '+escapeText(order.order_number)+'</p><p>تاریخ ثبت: '+escapeText(new Date(order.created_at).toLocaleString('fa-IR'))+'</p><p>وضعیت: '+escapeText(order.status)+'</p><table><thead><tr><th>کالا</th><th>کد کالا</th><th>تعداد</th><th>قیمت واحد (تومان)</th><th>جمع (تومان)</th></tr></thead><tbody>'+rows+'</tbody></table><p>جمع کالاها: '+money(Number(order.subtotal_toman)||0)+' تومان</p><p>هزینه ارسال: '+shippingText+'</p><p>تخفیف: '+money(Number(order.discount_toman)||0)+' تومان</p><p class="total">'+totalCaption+': '+money(Number(order.total_toman)||0)+' تومان</p><p class="notice">'+invoiceNotice+'</p><button onclick="window.print()">چاپ / ذخیره PDF</button></html>';
 printWindow.document.open();printWindow.document.write(html);printWindow.document.close();
}
async function respondToShippingQuote(orderId,decision){
 try{await customerRequest('/api/customer/orders/'+Number(orderId)+'/shipping-quote',{method:'POST',body:JSON.stringify({decision})});showToast(decision==='accepted'?'هزینه ارسال را تأیید کردی.':'هزینه ارسال را رد کردی.');showCustomerOrders()}
 catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
async function cancelCustomerOrder(orderId){
 if(!confirm('سفارش لغو شود؟ موجودی رزروشده به انبار برمی‌گردد.'))return;
 try{await customerRequest('/api/customer/orders/'+Number(orderId)+'/cancel',{method:'POST',body:'{}'});showToast('سفارش لغو شد و موجودی آزاد شد.');showCustomerOrders()}
 catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
function showCustomerReviewForm(itemId){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='ثبت نظر درباره خرید';
 customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="review-submit"><input type="hidden" name="order_item_id" value="'+Number(itemId)+'"><label>امتیاز<select name="rating"><option value="5">۵ - عالی</option><option value="4">۴ - خوب</option><option value="3">۳ - متوسط</option><option value="2">۲ - ضعیف</option><option value="1">۱ - خیلی ضعیف</option></select></label><label>عنوان<input name="title" maxlength="180"></label><label>متن نظر<textarea name="body" rows="4" required maxlength="5000"></textarea></label><button type="submit">ارسال برای بررسی</button></form>';
}
async function showCustomerReturnForm(orderId){
 try{
  const data=await customerRequest('/api/customer/orders');
  const order=(data.items||[]).find(item=>Number(item.id)===Number(orderId));
  if(!order||order.status!=='delivered')throw new Error('سفارش تحویل‌شده پیدا نشد.');
  openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='درخواست مرجوعی';
  customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="return-submit"><input type="hidden" name="order_id" value="'+Number(order.id)+'"><label>دلیل مرجوعی<textarea name="reason" rows="3" required maxlength="2000"></textarea></label><p>برای هر کالا تعداد موردنظر را وارد کن؛ صفر یعنی درخواست مرجوعی ندارد.</p>'+order.items.map(item=>'<label class="return-line">'+escapeText(item.product_name)+' (خرید: '+money(item.quantity)+')<input data-return-item type="number" min="0" max="'+Number(item.quantity)+'" value="0" data-order-item-id="'+Number(item.id)+'"></label>').join('')+'<button type="submit">ثبت درخواست مرجوعی</button></form>';
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
async function showCustomerSupport(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='پشتیبانی مشتریان';
 try{
  const data=await customerRequest('/api/customer/support/tickets');
  customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="support-ticket"><label>موضوع<input name="subject" required maxlength="200"></label><label>شرح درخواست<textarea name="message" rows="4" required maxlength="5000"></textarea></label><button type="submit">ثبت درخواست جدید</button></form><h3>درخواست‌های قبلی</h3>'+(data.items||[]).map(t=>'<div class="customer-address"><strong>'+escapeText(t.ticket_number)+' — '+escapeText(t.subject)+'</strong><p>وضعیت: '+escapeText(t.status)+'</p><button type="button" class="customer-secondary" data-customer-ticket="'+Number(t.id)+'">مشاهده گفتگو</button></div>').join('');
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}

async function showCustomerSupportMessages(ticketId){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='گفتگوی پشتیبانی';
 try{
  const data=await customerRequest('/api/customer/support/tickets/'+Number(ticketId)+'/messages');
  customerModal.querySelector('.customer-modal-body').innerHTML=(data.items||[]).map(m=>'<div class="customer-address"><strong>'+(m.sender==='support'?'پشتیبانی':'شما')+'</strong><p>'+escapeText(m.message)+'</p></div>').join('')+'<form data-customer-form="support-reply"><input type="hidden" name="ticket_id" value="'+Number(ticketId)+'"><label>پیام جدید<textarea name="message" rows="3" required maxlength="5000"></textarea></label><button type="submit">ارسال پیام</button></form>';
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}

async function showWholesaleApplication(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='درخواست همکاری عمده';
 try{
  const data=await customerRequest('/api/customer-groups');
  const groups=data.items||[];
  customerModal.querySelector('.customer-modal-body').innerHTML=groups.length?'<form data-customer-form="wholesale-apply"><label>نوع همکاری<select name="group_id">'+groups.map(g=>'<option value="'+Number(g.id)+'">'+escapeText(g.name)+'</option>').join('')+'</select></label><label>نام فروشگاه/کسب‌وکار<input name="business_name" maxlength="180"></label><label>شناسه یا شماره ثبت (اختیاری)<input name="business_registration" maxlength="100"></label><button type="submit">ارسال درخواست</button></form>':'<p>فعلاً گروه همکاری فعالی تعریف نشده است.</p>';
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}

function getCartStockIssues(){
 return Object.values(cart).filter(item=>Number.isSafeInteger(item.stock)&&item.stock>=0&&item.quantity>item.stock);
}
function blockCheckoutForKnownStockIssues(){
 const issues=getCartStockIssues();
 if(!issues.length)return false;
 showToast('موجودی «'+issues[0].displayName+'» تغییر کرده؛ تعداد سبد را اصلاح کن.');
 openCart();
 return true;
}
async function refreshCartPricesAndStock(){
 const base=customerApiBase();
 if(!liveCatalogMode||!base||Object.values(cart).some(item=>!item.productId))throw new Error('برای بررسی قیمت و موجودی، اتصال کاتالوگ زنده لازم است.');
 const api=base.replace(/\/+$/,'');
 let changed=false;
 const entries=Object.entries(cart);
 const results=await Promise.all(entries.map(async ([key,item])=>{
  const [detailResponse,variantsResponse]=await Promise.all([
   fetch(api+'/api/products/'+encodeURIComponent(item.productId)+'/detail',{headers:{Accept:'application/json'}}),
   fetch(api+'/api/products/'+encodeURIComponent(item.productId)+'/variants',{headers:{Accept:'application/json'}})
  ]);
  if(!detailResponse.ok||!variantsResponse.ok)throw new Error('بررسی تازه قیمت و موجودی «'+item.displayName+'» ممکن نشد؛ اتصال را بررسی کن.');
  const detail=await detailResponse.json(),variantData=await variantsResponse.json();
  const product=detail.item,variants=variantData.items||[];
  if(!product||product.id===undefined)throw new Error('اطلاعات تازه یکی از کالاها دریافت نشد.');
  let price=Number(product.price_toman),stock=Number(product.stock_quantity);
  if(item.variantId){
   const variant=variants.find(v=>Number(v.id)===Number(item.variantId));
   if(!variant){stock=0}
   else{price=Number(variant.price_toman);stock=Number(variant.stock_quantity)}
  }else if(variants.length){
   stock=0;
  }
  if(!Number.isSafeInteger(price)||price<0||!Number.isSafeInteger(stock)||stock<0)throw new Error('قیمت یا موجودی دریافتی معتبر نیست.');
  if(price!==item.price||stock!==item.stock)changed=true;
  return {key,price,stock};
 }));
 for(const result of results){
  if(!cart[result.key])continue;
  cart[result.key].price=result.price;
  cart[result.key].stock=result.stock;
 }
 if(changed)updateCart();
 return changed;
}
async function startCustomerCheckout(){
 if(blockCheckoutForKnownStockIssues())return;
 try{
  const changed=await refreshCartPricesAndStock();
  if(changed){showToast('قیمت یا موجودی کالا تغییر کرده؛ سبد خرید را دوباره بررسی کن.');openCart();return}
 }catch(error){showToast(error.message||'بررسی قیمت و موجودی انجام نشد.');return}
 if(!customerToken){openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='روش ثبت سفارش';customerModal.querySelector('.customer-modal-note').textContent='می‌توانی بدون ساخت حساب خرید کنی یا با حساب مشتری ادامه بدهی.';customerModal.querySelector('.customer-modal-body').innerHTML='<button type="button" data-guest-checkout>خرید بدون ثبت‌نام</button><button type="button" class="customer-secondary" data-account-checkout>ورود / ثبت‌نام با موبایل</button>';return}
 if(!liveCatalogMode||!customerApiBase()||Object.values(cart).some(item=>!item.productId)){
  showToast('برای خرید واقعی باید ویترین به کاتالوگ زنده متصل باشد؛ محصولات نمونه قابل سفارش نیستند.');return;
 }
 try{
  const data=await customerRequest('/api/customer/addresses');
  openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='تکمیل سفارش';
  const options=(data.items||[]).map(a=>'<option value="'+Number(a.id)+'">'+escapeText(a.title||a.city)+' — '+escapeText(a.address)+'</option>').join('');
  customerModal.querySelector('.customer-modal-body').innerHTML=(options?'<form data-customer-form="place-order"><label>نشانی تحویل<select name="address_id" required>'+options+'</select></label><label>روش پرداخت<select name="payment_method"><option value="card_transfer">کارت‌به‌کارت (پس از اعلام فروشگاه)</option><option value="cash_on_delivery">پرداخت هنگام تحویل</option></select></label><button type="submit">ثبت سفارش</button></form>':'<p>هنوز نشانی ثبت نکرده‌ای.</p>')+'<button type="button" class="customer-secondary" data-customer-new-address="checkout">ثبت نشانی جدید</button>';
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
function showGuestCheckoutForm(){
 openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='خرید بدون ثبت‌نام';customerModal.querySelector('.customer-modal-note').textContent='برای ارسال سفارش، اطلاعات تماس و نشانی را وارد کن؛ ساخت حساب و کد پیامکی لازم نیست.';customerModal.querySelector('.customer-modal-error').textContent='';
 customerModal.querySelector('.customer-modal-body').innerHTML='<form data-customer-form="guest-checkout"><label>نام و نام خانوادگی<input name="full_name" required maxlength="160" autocomplete="name"></label><label>شماره موبایل<input name="phone" type="tel" inputmode="tel" placeholder="۰۹۱۲۱۲۳۴۵۶۷" required autocomplete="tel"></label><label>استان<input name="province" required maxlength="100"></label><label>شهر<input name="city" required maxlength="100"></label><label>کد پستی<input name="postal_code" maxlength="20" inputmode="numeric" autocomplete="postal-code"></label><label>نشانی کامل<textarea name="address" rows="3" required maxlength="2000" autocomplete="street-address"></textarea></label><label>روش پرداخت<select name="payment_method"><option value="card_transfer">کارت‌به‌کارت (پس از اعلام فروشگاه)</option><option value="cash_on_delivery">پرداخت هنگام تحویل</option></select></label><button type="submit">ثبت سفارش</button><button type="button" class="customer-secondary" data-customer-close>انصراف</button></form>';
}
function checkoutIdempotencyKey(payload){
 const serialized=JSON.stringify(payload);
 let hash=2166136261;
 for(let i=0;i<serialized.length;i++){hash^=serialized.charCodeAt(i);hash=Math.imul(hash,16777619)}
 const storageKey='ys_checkout_request_'+(hash>>>0).toString(36);
 let key='';
 try{key=sessionStorage.getItem(storageKey)||''}catch(_error){}
 if(!/^[A-Za-z0-9._:-]{12,100}$/.test(key)){
  key=window.crypto&&crypto.randomUUID?crypto.randomUUID():'ys-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  try{sessionStorage.setItem(storageKey,key)}catch(_error){}
 }
 return {key,storageKey};
}
function clearCheckoutIdempotencyKey(storageKey){
 try{sessionStorage.removeItem(storageKey)}catch(_error){}
}
async function placeGuestOrder(form){
 if(blockCheckoutForKnownStockIssues())throw new Error('تعداد بعضی کالاها از موجودی ثبت‌شده بیشتر است.');
 if(!liveCatalogMode||!customerApiBase()||Object.values(cart).some(item=>!item.productId))throw new Error('برای ثبت سفارش، ویترین باید به کاتالوگ زنده متصل باشد.');
 const formData=Object.fromEntries(new FormData(form).entries());
 const items=Object.values(cart).map(item=>({product_id:item.productId,quantity:item.quantity,...(item.variantId?{variant_id:item.variantId}:{})}));
 const payload={...formData,items};
 const requestKey=checkoutIdempotencyKey(payload);
 const base=customerApiBase().replace(/\/+$/,'');
 const response=await fetch(base+'/api/guest/orders',{method:'POST',headers:{'Accept':'application/json','Content-Type':'application/json','Idempotency-Key':requestKey.key},body:JSON.stringify(payload)});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'ثبت سفارش ناموفق بود.');
 clearCheckoutIdempotencyKey(requestKey.storageKey);
 cart={};updateCart();closeCustomerModal();closeCart();showToast('سفارش '+data.order.order_number+' ثبت شد و برای بررسی فروشگاه ارسال گردید.');
}
async function placeCustomerOrder(addressId,paymentMethod){
 if(blockCheckoutForKnownStockIssues())return;
 const items=Object.values(cart).map(item=>({product_id:item.productId,quantity:item.quantity,...(item.variantId?{variant_id:item.variantId}:{})}));
 const payload={address_id:addressId,payment_method:paymentMethod,items};
 const requestKey=checkoutIdempotencyKey(payload);
 try{
  const data=await customerRequest('/api/customer/orders',{method:'POST',headers:{'Idempotency-Key':requestKey.key},body:JSON.stringify(payload)});
  clearCheckoutIdempotencyKey(requestKey.storageKey);
  cart={};updateCart();closeCustomerModal();closeCart();
  showToast('سفارش '+data.order.order_number+' ثبت شد و برای بررسی فروشگاه ارسال گردید.');
 }catch(err){customerModal.querySelector('.customer-modal-error').textContent=err.message}
}
document.getElementById('checkoutButton').addEventListener('click',startCustomerCheckout);
document.getElementById('accountButton').addEventListener('click',()=>{
 if(!customerToken){customerAfterLogin='';showCustomerLogin();return}
 customerRequest('/api/customer/me').then(data=>{
  openCustomerModal();customerModal.querySelector('#customerModalTitle').textContent='حساب مشتری';
  customerModal.querySelector('.customer-modal-body').innerHTML='<p>شماره موبایل تأییدشده: <strong>'+escapeText(data.customer.phone)+'</strong></p><button type="button" data-customer-checkout>ادامه ثبت سفارش</button><button type="button" class="customer-secondary" data-customer-addresses>نشانی‌های من</button><button type="button" class="customer-secondary" data-customer-orders>سفارش‌های من</button><button type="button" class="customer-secondary" data-customer-support>پشتیبانی</button><button type="button" class="customer-secondary" data-customer-wholesale>درخواست همکاری عمده</button><button type="button" class="customer-secondary" data-customer-logout>خروج از حساب</button>';
 }).catch(()=>{customerToken='';sessionStorage.removeItem('store_customer_token');showCustomerLogin()});
});

async function refreshWishlist(){
 if(!customerToken)return;
 try{
  const data=await customerRequest('/api/customer/wishlist');
  wishlistIds=new Set((data.items||[]).map(item=>Number(item.id)));
  document.querySelectorAll('.favorite[data-product-id]').forEach(button=>{
   const liked=wishlistIds.has(Number(button.dataset.productId));
   button.classList.toggle('liked',liked);button.textContent=liked?'♥':'♡';
  });
 }catch(error){if(/نشست|ورود|حساب/.test(error.message)){customerToken='';sessionStorage.removeItem('store_customer_token')}}
}
async function toggleWishlist(button){
 const id=Number(button.dataset.productId||button.closest('[data-product-id]')?.dataset.productId||0);
 if(!id){button.classList.toggle('liked');button.textContent=button.classList.contains('liked')?'♥':'♡';showToast('این علاقه‌مندی فقط نمایشی است.');return}
 if(!customerToken){pendingWishlistProductId=id;showCustomerLogin();return}
 try{
  if(wishlistIds.has(id)){await customerRequest('/api/customer/wishlist/'+id,{method:'DELETE'});wishlistIds.delete(id);showToast('از علاقه‌مندی‌ها حذف شد.')}
  else{await customerRequest('/api/customer/wishlist',{method:'POST',body:JSON.stringify({product_id:id})});wishlistIds.add(id);showToast('به علاقه‌مندی‌های حساب شما اضافه شد.')}
  button.classList.toggle('liked',wishlistIds.has(id));button.textContent=wishlistIds.has(id)?'♥':'♡';
 }catch(error){showToast(error.message)}
}
document.addEventListener('click',event=>{
 const fav=event.target.closest('.favorite');if(fav){event.preventDefault();toggleWishlist(fav)}
 const compare=event.target.closest('[data-compare-product]');if(compare){event.preventDefault();toggleCompare(compare)}
});
function toggleCompare(button){
 const card=button.closest('.product-card'),id=Number(card?.dataset.productId||0);if(!id)return;
 if(compareProductIds.has(id)){compareProductIds.delete(id);button.textContent='مقایسه';button.classList.remove('selected')}
 else if(compareProductIds.size>=3){showToast('حداکثر ۳ محصول را می‌توان مقایسه کرد.');return}
 else{compareProductIds.add(id);button.textContent='انتخاب شد';button.classList.add('selected')}
 renderCompareTray();
}
function renderCompareTray(){
 const tray=document.getElementById('compareTray'),list=document.getElementById('compareTrayItems'),count=document.getElementById('compareCount');
 if(!tray||!list||!count)return;
 const items=[...compareProductIds].map(id=>document.querySelector('.product-card[data-product-id="'+id+'"]')).filter(Boolean);
 tray.hidden=!items.length;count.textContent=String(items.length);
 list.innerHTML=items.map(card=>'<span>'+escapeText(card.dataset.name||'محصول')+'</span>').join('، ');
}
document.getElementById('clearCompare')?.addEventListener('click',()=>{
 compareProductIds.clear();document.querySelectorAll('[data-compare-product]').forEach(button=>{button.textContent='مقایسه';button.classList.remove('selected')});renderCompareTray();
});
document.getElementById('showCompare')?.addEventListener('click',()=>{
 const items=[...compareProductIds].map(id=>document.querySelector('.product-card[data-product-id="'+id+'"]')).filter(Boolean);
 if(items.length<2){showToast('برای مقایسه، دست‌کم دو محصول انتخاب کن.');return}
 const modal=document.getElementById('compareModal');if(!modal)return;
 const fields=[['نام کالا',c=>c.dataset.name||'—'],['کد کالا',c=>c.dataset.sku||'—'],['برند',c=>c.dataset.brand||'—'],['قیمت',c=>money(c.dataset.price)+' تومان'],['موجودی',c=>Number(c.dataset.stock)>0?'موجود':'ناموجود']];
 modal.innerHTML='<div class="compare-modal-card"><button type="button" id="closeCompare" aria-label="بستن">×</button><h2>مقایسه محصولات</h2><div class="compare-table-wrap"><table><thead><tr><th>مشخصات</th>'+items.map(x=>'<th>'+escapeText(x.dataset.name||'محصول')+'</th>').join('')+'</tr></thead><tbody>'+fields.map(([label,get])=>'<tr><th>'+label+'</th>'+items.map(x=>'<td>'+escapeText(get(x))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></div>';
 modal.hidden=false;modal.querySelector('#closeCompare').addEventListener('click',()=>{modal.hidden=true});
 modal.addEventListener('click',e=>{if(e.target===modal)modal.hidden=true},{once:true});
});
filterProducts();
updateCart();

function renderLiveProduct(p){
 const name=escapeText(p.name||'محصول'),category=escapeText(p.category_name||'سایر'),price=Number(p.effective_price_toman??p.price_toman)||0;
 const image=typeof p.image_url==='string'&&/^https:\/\//i.test(p.image_url)?'<img src="'+escapeText(p.image_url)+'" alt="'+name+'" loading="lazy">':'<span class="product-art">▦</span>';
 const stock=Number(p.stock_quantity)||0;
 return '<article class="product-card" data-product-id="'+Number(p.id)+'" data-category="'+category+'" data-category-id="'+Number(p.category_id||0)+'" data-name="'+name+'" data-sku="'+escapeText(p.sku||'')+'" data-brand="'+escapeText(p.brand_name||'')+'" data-brand-id="'+Number(p.brand_id||0)+'" data-model="" data-country="'+escapeText(p.country_of_origin||'')+'" data-price="'+price+'" data-stock="'+stock+'"><div class="product-image">'+image+'<button class="favorite" data-product-id="'+Number(p.id)+'" aria-label="علاقه‌مندی" type="button">♡</button></div><div class="product-info"><small>'+category+(p.brand_name?' · '+escapeText(p.brand_name):'')+'</small><h3>'+name+'</h3><a class="product-detail-link" href="product.html?id='+Number(p.id)+'">مشاهده جزئیات محصول ←</a><div class="rating">— <span>بدون امتیاز</span></div><div class="product-bottom"><strong>'+money(price)+' <small>تومان</small></strong><button class="add-button" data-product="'+name+'" type="button">افزودن +</button><button class="compare-product-button" data-compare-product type="button">مقایسه</button></div></div></article>';
}
async function fetchLiveCatalog(){
 const apiBase=new URLSearchParams(location.search).get('preview')==='1'?'':(localStorage.getItem('store_api_base_url')||'');
 if(!/^https?:\/\//i.test(apiBase))return;
 const requestId=++liveRequestId,params=new URLSearchParams(),term=searchInput.value.trim();
 if(term)params.set('q',term);if(selectedCategoryId)params.set('category',selectedCategoryId);
 const brandId=document.getElementById('filterBrand')?.value;if(brandId)params.set('brand_id',brandId);
 const min=document.getElementById('minPrice')?.value,max=document.getElementById('maxPrice')?.value;
 if(min!=='')params.set('min_price',min);if(max!=='')params.set('max_price',max);
 const country=document.getElementById('filterCountry')?.value.trim(),model=document.getElementById('filterModel')?.value.trim();
 if(country)params.set('country',country);if(model)params.set('model',model);
 const stock=document.getElementById('stockFilter')?.value;if(stock==='available')params.set('in_stock','true');if(stock==='unavailable')params.set('in_stock','false');
 const sort=sortSelect.value;params.set('sort',sort==='low'?'price_asc':sort==='high'?'price_desc':sort==='popular'?'popular':sort==='name'?'name_asc':'newest');params.set('limit','100');params.set('offset',String(liveCatalogOffset));
 try{
  const response=await fetch(apiBase.replace(/\/+$/,'')+'/api/products?'+params.toString(),{headers:{Accept:'application/json'}});
  if(!response.ok)throw new Error('HTTP '+response.status);
  const data=await response.json();if(requestId!==liveRequestId)return;
  const items=[...(data.items||[])],grid=document.getElementById('productGrid');
  const html=items.map(renderLiveProduct).join('');
  if(liveCatalogOffset===0)grid.innerHTML=html;else grid.insertAdjacentHTML('beforeend',html);
  const previousCount=liveCatalogOffset===0?0:grid.querySelectorAll('.product-card').length-items.length;
  cards=[...grid.querySelectorAll('.product-card')];liveCatalogLoaded=true;
  liveCatalogTotal=Number(data.total||0);liveCatalogOffset=Number(data.offset||0)+items.length;
  const moreButton=document.getElementById('loadMoreProducts'),paginationStatus=document.getElementById('paginationStatus');
  if(moreButton){moreButton.hidden=liveCatalogOffset>=liveCatalogTotal||items.length===0;moreButton.disabled=false}
  if(paginationStatus)paginationStatus.textContent='نمایش '+money(cards.length)+' از '+money(liveCatalogTotal)+' محصول';
  cards.slice(previousCount).forEach(card=>{
   attachVariantPicker(card);
   const add=card.querySelector('.add-button');if(add)add.addEventListener('click',()=>addCardToCart(card,add));
   const fav=card.querySelector('.favorite');if(fav&&wishlistIds.has(Number(card.dataset.productId))){fav.classList.add('liked');fav.textContent='♥'}
  });
  document.querySelectorAll('.showcase-section').forEach(section=>{if(!section.classList.contains('related-section'))section.hidden=true});
  resultCount.textContent=money(data.total??cards.length)+' محصول';
  activeCategory.textContent=selectedCategory==='همه'?'همه کالاها':selectedCategory;
  emptyState.hidden=cards.length!==0;
 }catch(error){if(requestId===liveRequestId){
  if(!liveCatalogLoaded){
   liveCatalogMode=false;selectedCategory='همه';selectedCategoryId='';
   const categoryGrid=document.querySelector('.category-grid'),names=[...new Set(cards.map(card=>card.dataset.category).filter(Boolean))];
   if(categoryGrid){categoryGrid.innerHTML='<button class="category-card active" data-category="همه"><span>▦</span><strong>همه کالاها</strong><small>مشاهده همه محصولات</small></button>'+names.map(name=>'<button class="category-card" data-category="'+escapeText(name)+'"><span>◇</span><strong>'+escapeText(name)+'</strong><small>مشاهده محصولات</small></button>').join('');wireCategoryButtons()}
   const brandSelect=document.getElementById('filterBrand');if(brandSelect)brandSelect.innerHTML='<option value="">همه برندها</option>';
  }
  showToast('دریافت محصولات زنده ممکن نشد؛ اتصال API یا مهاجرت‌های پایگاه داده را بررسی کن.')
}}
}
async function activateLiveCatalog(){
 const apiBase=new URLSearchParams(location.search).get('preview')==='1'?'':(localStorage.getItem('store_api_base_url')||'');
 if(!/^https?:\/\//i.test(apiBase))return;
 try{
  const [categoryResponse,brandResponse]=await Promise.all([
   fetch(apiBase.replace(/\/+$/,'')+'/api/categories',{headers:{Accept:'application/json'}}),
   fetch(apiBase.replace(/\/+$/,'')+'/api/brands',{headers:{Accept:'application/json'}})
  ]);
  if(!categoryResponse.ok||!brandResponse.ok)throw new Error('Catalog metadata unavailable');
  const categories=(await categoryResponse.json()).items||[],brands=(await brandResponse.json()).items||[];
  const categoryGrid=document.querySelector('.category-grid');
  if(categoryGrid){categoryGrid.innerHTML='<button class="category-card active" data-category="همه"><span>▦</span><strong>همه کالاها</strong><small>مشاهده همه محصولات</small></button>'+categories.map(c=>'<button class="category-card" data-category="'+escapeText(c.name)+'" data-category-id="'+Number(c.id)+'"><span>◇</span><strong>'+escapeText(c.name)+'</strong><small>مشاهده محصولات</small></button>').join('');wireCategoryButtons()}
  const brandSelect=document.getElementById('filterBrand');
  if(brandSelect)brandSelect.innerHTML='<option value="">همه برندها</option>'+brands.map(b=>'<option value="'+Number(b.id)+'">'+escapeText(b.name)+'</option>').join('');
  liveCatalogMode=true;liveCatalogOffset=0;await fetchLiveCatalog();if(customerToken)await refreshWishlist();
 }catch(error){liveCatalogMode=false;showToast('اتصال کاتالوگ زنده برقرار نشد؛ پیش‌نمایش نمونه نمایش داده می‌شود.')}
}

(() => {const slides=[...document.querySelectorAll('.promo-slide')];if(slides.length){let active=0;const dots=document.getElementById('slideDots');const paint=()=>{slides.forEach((s,i)=>s.classList.toggle('active',i===active));if(dots)dots.textContent=slides.map((_,i)=>i===active?'●':'○').join(' ')};document.getElementById('slideNext')?.addEventListener('click',()=>{active=(active+1)%slides.length;paint()});document.getElementById('slidePrev')?.addEventListener('click',()=>{active=(active+slides.length-1)%slides.length;paint()});paint()}document.addEventListener('keydown',e=>{if(e.key==='/'&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)){e.preventDefault();document.getElementById('searchInput')?.focus()}})})();
(() => {
 try {
  const settings=JSON.parse(localStorage.getItem('store_demo_appearance_v1')||'null');
  if(!settings)return;
  if(settings.color){document.documentElement.style.setProperty('--green',settings.color);document.documentElement.style.setProperty('--accent',settings.color);}
  const slides=[...document.querySelectorAll('.promo-slide')];
  slides.forEach((slide,index)=>{const image=settings['image'+(index+1)];if(image)slide.style.backgroundImage='linear-gradient(90deg,rgba(35,42,51,.88),rgba(35,42,51,.50)),url("'+image+'")';slide.style.backgroundSize='cover';slide.style.backgroundPosition='center'});
  const titles=[settings.title1,settings.title2,settings.title3];
  slides.forEach((slide,index)=>{
   const heading=slide.querySelector('h2'),paragraph=slide.querySelector('p');
   if(heading&&titles[index])heading.textContent=titles[index];
   if(index===0&&paragraph&&settings.text1)paragraph.textContent=settings.text1;
  });
  const slider=document.querySelector('.promo-slider');
  if(slider&&settings.enabled===false)slider.hidden=true;
 } catch {}
})();

(() => {
 const source=[...document.querySelectorAll('#productGrid .product-card')];
 const ranked=[...source].sort((a,b)=>(b.querySelector('.rating')?.textContent.match(/★/g)||[]).length-(a.querySelector('.rating')?.textContent.match(/★/g)||[]).length);
 const best=ranked.slice(0,2), newest=source.slice(-2).reverse(), featured=source.filter(x=>!best.includes(x)&&!newest.includes(x));
 const bindCard=clone=>{
  attachVariantPicker(clone);
  const add=clone.querySelector('.add-button');
  if(add)add.addEventListener('click',()=>addCardToCart(clone,add));
  const fav=clone.querySelector('.favorite');
  if(fav)fav.addEventListener('click',()=>{fav.classList.toggle('liked');fav.textContent=fav.classList.contains('liked')?'♥':'♡';showToast(fav.classList.contains('liked')?'به علاقه‌مندی‌ها اضافه شد.':'از علاقه‌مندی‌ها حذف شد.')});
 };
 [['bestsellerProducts',best,'پرفروش'],['newProductCards',newest,'جدید'],['featuredProductCards',featured,'منتخب']].forEach(([id,items,label])=>{
  const target=document.getElementById(id);if(!target)return;
  const section=target.closest('.showcase-section');target.replaceChildren();
  if(!items.length){if(section)section.hidden=true;return}
  if(section)section.hidden=false;
  items.forEach(item=>{const clone=item.cloneNode(true);let tag=clone.querySelector('.tag');if(!tag){tag=document.createElement('span');tag.className='tag';clone.querySelector('.product-image')?.appendChild(tag)}if(tag)tag.textContent=label;bindCard(clone);target.appendChild(clone)});
 });
 const dailySection=document.querySelector('.daily-deals-section'),dailyTarget=document.getElementById('dailyDealCards');
 try{
  const deal=JSON.parse(localStorage.getItem('store_demo_daily_deal_v1')||'null');
  const percent=Number(deal?.percent),match=deal&&Number.isInteger(percent)&&percent>=1&&percent<=90?source.find(x=>x.dataset.name===deal.name):null;
  if(match&&dailyTarget&&dailySection){const original=Number(match.dataset.price),discounted=Math.round(original*(100-percent)/100),clone=match.cloneNode(true);clone.dataset.price=String(discounted);const price=clone.querySelector('.product-bottom strong');if(price)price.innerHTML=money(discounted)+' <small>تومان</small> <del>'+money(original)+'</del>';let tag=clone.querySelector('.tag');if(!tag){tag=document.createElement('span');tag.className='tag';clone.querySelector('.product-image')?.appendChild(tag)}if(tag)tag.textContent=percent+'٪ تخفیف';bindCard(clone);dailyTarget.replaceChildren(clone);dailySection.hidden=false}
 }catch{}
})();;

window.addEventListener('storage',event=>{if([VARIANTS_KEY,PRODUCTS_KEY].includes(event.key)){if(event.key===PRODUCTS_KEY)renderAdminProducts();cards.forEach(card=>{const picker=card.querySelector('.variant-picker');if(picker)picker.remove();delete card.dataset.selectedVariantId;attachVariantPicker(card)});filterProducts()}});

['filterBrand','filterModel','filterCountry','minPrice','maxPrice','stockFilter'].forEach(id=>document.getElementById(id)?.addEventListener('change',filterProducts));
document.getElementById('mobileSearchButton')?.addEventListener('click',()=>{document.getElementById('searchInput')?.focus();document.getElementById('searchInput')?.scrollIntoView({behavior:'smooth',block:'center'});});
document.getElementById('mobileCartButton')?.addEventListener('click',()=>document.getElementById('cartButton')?.click());
activateLiveCatalog();


// Open product details when the customer taps the card body (not its action buttons).
document.addEventListener('click',event=>{const card=event.target.closest('.product-card');if(!card||event.target.closest('button,a,input,select,label'))return;const id=Number(card.dataset.productId||0);if(id>0){location.href='product.html?id='+id;return}const demos={'هدفون بی‌سیم':'headphone','چراغ رومیزی':'desk-lamp','کوله‌پشتی روزمره':'backpack','جعبه ابزار':'toolbox','ست مراقبت شخصی':'care-set','پایه نگهدارنده موبایل':'phone-holder'};const slug=demos[card.dataset.name||card.querySelector('h3')?.textContent?.trim()||''];if(slug)location.href='product.html?demo='+slug});
