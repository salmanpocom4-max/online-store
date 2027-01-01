const qs=new URLSearchParams(location.search), productId=qs.get('id'), demoMode=qs.get('demo')==='1';
const statusBox=document.getElementById('pdStatus'), page=document.getElementById('productPage');
const money=n=>new Intl.NumberFormat('fa-IR').format(Number(n)||0)+' تومان';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const apiBase=localStorage.getItem('store_api_base_url')||'';
function setText(id,value){document.getElementById(id).textContent=value??'—'}
function setOptional(id,value){const el=document.getElementById(id);el.textContent=value||'';if(el.tagName==='DD')el.parentElement.hidden=!value;else el.hidden=!value}
function renderRelated(id,items){const el=document.getElementById(id);el.innerHTML=items.length?items.map(p=>{const image=safeImageUrl(p.image_url);return '<a href="product.html?id='+encodeURIComponent(p.id)+'">'+(image?'<img src="'+esc(image)+'" alt="'+esc(p.name)+'" loading="lazy">':'')+'<b>'+esc(p.name)+'</b><small>'+money(p.price_toman)+'</small></a>'}).join(''):'<p>هنوز محصولی ثبت نشده است.</p>'}
function safeImageUrl(value){const url=String(value||'').trim();const local=url.startsWith('/uploads/')&&url.slice(9).split('/').every(part=>part&&part!=='.'&&part!=='..'&&/^[a-zA-Z0-9._-]+$/.test(part));return (url.startsWith('https://')||local)?url:''}
let currentImages=[],baseProductImages=[],currentImageIndex=0,lightboxReturnFocus=null;
function showImage(index){if(!currentImages.length)return;currentImageIndex=(index+currentImages.length)%currentImages.length;const item=currentImages[currentImageIndex],main=document.getElementById('mainImage');main.src=item.url;main.alt=item.alt;document.querySelectorAll('.pd-thumbs button').forEach((button,i)=>{button.classList.toggle('active',i===currentImageIndex);button.setAttribute('aria-pressed',String(i===currentImageIndex))});}
function render(data){
 const p=data.item||{};document.title=(p.name||'جزئیات محصول')+' | یاران سلام';setText('crumbName',p.name);setOptional('categoryName',p.category_name);setText('productName',p.name);
 currentImages=(data.images?.length?data.images.map((x,i)=>({url:safeImageUrl(x.image_url),alt:x.alt_text||('تصویر '+(i+1))})):p.image_url?[{url:safeImageUrl(p.image_url),alt:p.name||'تصویر محصول'}]:[]).filter(x=>x.url);baseProductImages=currentImages.slice();
 const gallery=document.querySelector('.pd-gallery'),main=document.getElementById('mainImage');
 gallery.hidden=!currentImages.length;
 if(currentImages.length){
  document.getElementById('thumbs').innerHTML=currentImages.map((item,i)=>'<button type="button" class="'+(!i?'active':'')+'" data-image-index="'+i+'" aria-label="نمایش '+esc(item.alt)+'" aria-pressed="'+(!i)+'"><img src="'+esc(item.url)+'" alt="'+esc(item.alt)+'" loading="lazy"></button>').join('');
  showImage(0);
 }else{main.removeAttribute('src');document.getElementById('thumbs').replaceChildren()}

 const original=Number(p.original_price_toman)||0,current=Number(p.price_toman)||0;
 setText('originalPrice',original>current?money(original):'');document.getElementById('originalPrice').hidden=!(original>current);setText('currentPrice',money(current));
 setText('discountPercent',original>current?Math.round((original-current)*100/original)+'٪ تخفیف':'');document.getElementById('discountPercent').hidden=!(original>current);document.querySelector('.pd-prices').hidden=!(current>0||original>0);
 setOptional('shortDescription',(p.description||'').slice(0,260));setText('fullDescription',p.description||'');document.getElementById('fullDescription').closest('.pd-section').hidden=!(p.description||'').trim();
 setOptional('brandName',p.brand_name);setOptional('technicalCode',p.technical_code||p.sku);setOptional('countryName',p.country_of_origin);setOptional('stockCount',p.stock_quantity!==null&&p.stock_quantity!==undefined?'موجودی: '+new Intl.NumberFormat('fa-IR').format(p.stock_quantity):'');document.querySelector('.pd-quick').hidden=![...document.querySelectorAll('.pd-quick>div')].some(row=>!row.hidden);
 const rawRating=Number(data.rating?.average)||0,rating=Math.max(0,Math.min(5,rawRating)),reviewCount=Math.max(0,Number(data.rating?.count)||0);setText('ratingStars','★'.repeat(Math.round(rating))+'☆'.repeat(5-Math.round(rating)));setText('ratingText',rating+' از ۵ · '+reviewCount+' نظر');document.querySelector('.pd-rating').hidden=reviewCount===0;
 document.getElementById('specifications').innerHTML=(data.specifications||[]).map(x=>'<div class="pd-spec"><span>'+esc(x.name)+(x.unit?' ('+esc(x.unit)+')':'')+'</span><b>'+esc(x.value)+'</b></div>').join('');document.getElementById('specifications').closest('.pd-section').hidden=!(data.specifications||[]).length;
 document.getElementById('reviews').innerHTML=(data.reviews||[]).map(x=>{const stars=Math.max(0,Math.min(5,Math.round(Number(x.rating)||0)));return '<article class="pd-review"><strong>'+esc(x.full_name||'خریدار')+' · '+'★'.repeat(stars)+'</strong><p>'+esc(x.title||'')+' '+esc(x.body)+'</p></article>'}).join('');document.getElementById('reviews').closest('.pd-section').hidden=!(data.reviews||[]).length;
 renderRelated('similarProducts',data.similar_products||[]);renderRelated('complementaryProducts',data.complementary_products||[]);document.getElementById('similarProducts').closest('.pd-section').hidden=!(data.similar_products||[]).length;document.getElementById('complementaryProducts').closest('.pd-section').hidden=!(data.complementary_products||[]).length;
 const quantityControl=document.getElementById('quantityControl'),quantityInput=document.getElementById('productQuantity'),quantityHint=document.getElementById('quantityHint'),variantControl=document.getElementById('variantControl'),variantSelect=document.getElementById('productVariant'),variantHint=document.getElementById('variantHint');
 let selectedVariant=null,availableStock=Number(p.stock_quantity),availablePrice=current;
 const updatePurchaseControls=()=>{
  const stock=selectedVariant?Number(selectedVariant.stock_quantity):Number(p.stock_quantity),hasStock=Number.isFinite(stock)&&stock>0;
  availableStock=stock;availablePrice=selectedVariant?Number(selectedVariant.price_toman):current;
  quantityControl.hidden=!hasStock;quantityInput.max=hasStock?String(stock):'1';quantityInput.value=String(Math.min(Number(quantityInput.value)||1,stock||1));
  quantityHint.textContent=hasStock?'حداکثر '+new Intl.NumberFormat('fa-IR').format(stock)+' عدد قابل سفارش.':'';
  const addButton=document.getElementById('addToCart');addButton.disabled=demoMode||!hasStock;addButton.textContent=demoMode?'فقط پیش‌نمایش':(hasStock?'افزودن به سبد خرید':'ناموجود');if(demoMode){quantityControl.hidden=true;variantControl.hidden=true;}
  setText('currentPrice',money(availablePrice));
  const variantImage=selectedVariant?.image_url?safeImageUrl(selectedVariant.image_url):'';currentImages=variantImage?[{url:variantImage,alt:p.name||'تصویر تنوع'}]:baseProductImages.slice();if(currentImages.length){showImage(0);document.querySelector('.pd-gallery').hidden=false}else{document.querySelector('.pd-gallery').hidden=true}
 };
 document.getElementById('decreaseQuantity').onclick=()=>{quantityInput.value=String(Math.max(1,(Number(quantityInput.value)||1)-1))};
 document.getElementById('increaseQuantity').onclick=()=>{quantityInput.value=String(Math.min(availableStock||1,(Number(quantityInput.value)||1)+1))};
 quantityInput.addEventListener('change',()=>{const n=Number(quantityInput.value);quantityInput.value=String(Number.isSafeInteger(n)?Math.min(availableStock||1,Math.max(1,n)):1)});
 variantSelect.addEventListener('change',()=>{selectedVariant=(window.__productVariants||[]).find(v=>String(v.id)===variantSelect.value)||null;updatePurchaseControls()});
 document.getElementById('addToCart').onclick=()=>{const quantity=Number(quantityInput.value),stock=availableStock,hasVariant=!!selectedVariant,purchaseStatus=document.getElementById('purchaseStatus');if(!Number.isSafeInteger(quantity)||quantity<1||quantity>stock){quantityInput.value='1';purchaseStatus.textContent='تعداد انتخاب‌شده معتبر نیست.';return}
  let cart;try{cart=JSON.parse(localStorage.getItem('online_store_cart_v1')||'{}');if(!cart||typeof cart!=='object'||Array.isArray(cart))cart={}}catch(_error){cart={}}
  const key=hasVariant?'variant-'+selectedVariant.id:'product-'+p.id,existing=cart[key],nextQuantity=(Number(existing?.quantity)||0)+quantity;
  if(nextQuantity>stock){purchaseStatus.textContent='با احتساب تعداد قبلی در سبد، موجودی کافی نیست.';return}
  const variantLabel=hasVariant?Object.entries(selectedVariant.option_values||{}).map(([k,v])=>k+': '+v).join('، '):'';
  cart[key]={quantity:nextQuantity,price:availablePrice,displayName:(p.name||'محصول')+(variantLabel?' — '+variantLabel:''),stock,productId:Number(p.id),variantId:hasVariant?Number(selectedVariant.id):null};
  try{localStorage.setItem('online_store_cart_v1',JSON.stringify(cart));purchaseStatus.textContent='تعداد '+new Intl.NumberFormat('fa-IR').format(quantity)+' عدد به سبد خرید آزمایشی اضافه شد. برای مشاهده سبد، به فروشگاه برگرد.'}catch(_error){purchaseStatus.textContent='ذخیره سبد خرید در این مرورگر ممکن نشد.'}
 };
 updatePurchaseControls();
 window.loadProductVariants=async()=>{try{const response=await fetch(apiBase.replace(/\/+$/,'')+'/api/products/'+encodeURIComponent(p.id)+'/variants',{headers:{Accept:'application/json'}});if(!response.ok)return;const data=await response.json(),items=(data.items||[]).filter(v=>v&&Number.isSafeInteger(Number(v.id))&&Number(v.id)>0&&Number.isSafeInteger(Number(v.price_toman))&&Number(v.price_toman)>=0&&Number.isSafeInteger(Number(v.stock_quantity))&&Number(v.stock_quantity)>=0);if(!items.length)return;window.__productVariants=items;variantControl.hidden=false;variantSelect.innerHTML=items.map(v=>'<option value="'+Number(v.id)+'">'+esc(Object.entries(v.option_values||{}).map(([k,val])=>k+': '+val).join('، '))+' — '+new Intl.NumberFormat('fa-IR').format(Number(v.price_toman))+' تومان'+(Number(v.stock_quantity)<=0?' (ناموجود)':'')+'</option>').join('');selectedVariant=items[0];variantSelect.value=String(selectedVariant.id);variantHint.textContent='قیمت و موجودی با انتخاب هر ویژگی به‌روزرسانی می‌شود.';updatePurchaseControls()}catch(_error){variantHint.textContent='تنوع‌ها فعلاً قابل دریافت نیستند.'}};

 page.hidden=false;statusBox.hidden=true;
}
document.getElementById('thumbs').addEventListener('click',e=>{const b=e.target.closest('button[data-image-index]');if(b)showImage(Number(b.dataset.imageIndex))});
document.getElementById('mainImage').addEventListener('error',e=>{e.currentTarget.hidden=true});
document.getElementById('mainImage').addEventListener('load',e=>{e.currentTarget.hidden=false});
const lightbox=document.getElementById('imageLightbox'),closeLightbox=document.getElementById('closeLightbox');
function hideLightbox(){lightbox.hidden=true;document.getElementById('lightboxImage').removeAttribute('src');if(lightboxReturnFocus?.isConnected)lightboxReturnFocus.focus()}
document.getElementById('zoomImage').addEventListener('click',()=>{if(!currentImages.length)return;lightboxReturnFocus=document.activeElement;document.getElementById('lightboxImage').src=currentImages[currentImageIndex].url;document.getElementById('lightboxImage').alt=currentImages[currentImageIndex].alt;lightbox.hidden=false;closeLightbox.focus()});
closeLightbox.addEventListener('click',hideLightbox);
lightbox.addEventListener('click',e=>{if(e.target===lightbox)hideLightbox()});
document.addEventListener('keydown',e=>{if(lightbox.hidden)return;if(e.key==='Escape'){e.preventDefault();hideLightbox();return}if(e.key==='ArrowRight'){e.preventDefault();showImage(currentImageIndex-1)}if(e.key==='ArrowLeft'){e.preventDefault();showImage(currentImageIndex+1)}if(e.key==='Tab'&&document.activeElement===closeLightbox){e.preventDefault();closeLightbox.focus()}});

(async()=>{if(demoMode){const name=(qs.get('name')||'محصول نمونه').slice(0,100),category=(qs.get('category')||'کالای نمونه').slice(0,60),price=Math.max(0,Math.min(999999999,Number(qs.get('price'))||0));render({item:{id:0,name,category_name:category,price_toman:price,original_price_toman:0,description:'این کالا فقط برای نمایش ظاهر فروشگاه استفاده شده است. اطلاعات، قیمت و موجودی آن نمونه هستند و امکان ثبت سفارش واقعی ندارد.',stock_quantity:0},images:[],rating:{average:0,count:0},specifications:[],reviews:[],similar_products:[],complementary_products:[]});statusBox.textContent='پیش‌نمایش نمونه: این محصول در دیتابیس واقعی ثبت نشده و قابل خرید نیست.';statusBox.hidden=false;return}if(!productId||!/^\d+$/.test(productId)){statusBox.textContent='شناسه محصول معتبر نیست.';return}if(!/^https?:\/\//i.test(apiBase)){statusBox.textContent='برای نمایش اطلاعات واقعی، نشانی API فروشگاه باید در تنظیمات اتصال ثبت شود. این صفحه آماده اتصال به اطلاعات محصول است.';return}try{const r=await fetch(apiBase.replace(/\/+$/,'')+'/api/products/'+encodeURIComponent(productId)+'/detail',{headers:{Accept:'application/json'}});const d=await r.json();if(!r.ok)throw new Error(d.error||'خطا در دریافت محصول');render(d);if(typeof window.loadProductVariants==='function')await window.loadProductVariants()}catch(e){statusBox.textContent=e.message||'دریافت اطلاعات محصول ناموفق بود.'}})();