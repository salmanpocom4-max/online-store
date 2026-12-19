const qs=new URLSearchParams(location.search), productId=qs.get('id');
const statusBox=document.getElementById('pdStatus'), page=document.getElementById('productPage');
const money=n=>new Intl.NumberFormat('fa-IR').format(Number(n)||0)+' تومان';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const apiBase=localStorage.getItem('store_api_base_url')||'';
function setText(id,value){document.getElementById(id).textContent=value??'—'}
function setOptional(id,value){const el=document.getElementById(id);el.textContent=value||'';if(el.tagName==='DD')el.parentElement.hidden=!value;else el.hidden=!value}
function renderRelated(id,items){const el=document.getElementById(id);el.innerHTML=items.length?items.map(p=>'<a href="product.html?id='+encodeURIComponent(p.id)+'">'+(p.image_url?'<img src="'+esc(p.image_url)+'" alt="'+esc(p.name)+'" loading="lazy">':'')+'<b>'+esc(p.name)+'</b><small>'+money(p.price_toman)+'</small></a>').join(''):'<p>هنوز محصولی ثبت نشده است.</p>'}
function safeImageUrl(value){const url=String(value||'').trim();const local=url.startsWith('/uploads/')&&url.slice(9).split('/').every(part=>part&&part!=='.'&&part!=='..'&&/^[a-zA-Z0-9._-]+$/.test(part));return (url.startsWith('https://')||url.startsWith('http://')||local)?url:''}
let currentImages=[],currentImageIndex=0;
function showImage(index){if(!currentImages.length)return;currentImageIndex=(index+currentImages.length)%currentImages.length;const item=currentImages[currentImageIndex],main=document.getElementById('mainImage');main.src=item.url;main.alt=item.alt;document.querySelectorAll('.pd-thumbs button').forEach((button,i)=>{button.classList.toggle('active',i===currentImageIndex);button.setAttribute('aria-pressed',String(i===currentImageIndex))});}
function render(data){
 const p=data.item||{};document.title=esc(p.name)+' | فروشگاه اختصاصی';setText('crumbName',p.name);setOptional('categoryName',p.category_name);setText('productName',p.name);
 currentImages=(data.images?.length?data.images.map((x,i)=>({url:safeImageUrl(x.image_url),alt:x.alt_text||('تصویر '+(i+1))})):p.image_url?[{url:safeImageUrl(p.image_url),alt:p.name||'تصویر محصول'}]:[]).filter(x=>x.url);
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
 const rating=Number(data.rating?.average)||0,reviewCount=Number(data.rating?.count)||0;setText('ratingStars','★'.repeat(Math.round(rating))+'☆'.repeat(5-Math.round(rating)));setText('ratingText',rating+' از ۵ · '+reviewCount+' نظر');document.querySelector('.pd-rating').hidden=reviewCount===0;
 document.getElementById('specifications').innerHTML=(data.specifications||[]).map(x=>'<div class="pd-spec"><span>'+esc(x.name)+(x.unit?' ('+esc(x.unit)+')':'')+'</span><b>'+esc(x.value)+'</b></div>').join('');document.getElementById('specifications').closest('.pd-section').hidden=!(data.specifications||[]).length;
 document.getElementById('reviews').innerHTML=(data.reviews||[]).map(x=>'<article class="pd-review"><strong>'+esc(x.full_name||'خریدار')+' · '+'★'.repeat(x.rating)+'</strong><p>'+esc(x.title||'')+' '+esc(x.body)+'</p></article>').join('');document.getElementById('reviews').closest('.pd-section').hidden=!(data.reviews||[]).length;
 renderRelated('similarProducts',data.similar_products||[]);renderRelated('complementaryProducts',data.complementary_products||[]);document.getElementById('similarProducts').closest('.pd-section').hidden=!(data.similar_products||[]).length;document.getElementById('complementaryProducts').closest('.pd-section').hidden=!(data.complementary_products||[]).length;
 const stock=Number(p.stock_quantity),hasStock=Number.isFinite(stock)&&stock>0;
 const quantityControl=document.getElementById('quantityControl'),quantityInput=document.getElementById('productQuantity'),quantityHint=document.getElementById('quantityHint');
 quantityControl.hidden=!hasStock;quantityInput.max=hasStock?String(stock):'1';quantityInput.value='1';
 quantityHint.textContent=hasStock?'حداکثر '+new Intl.NumberFormat('fa-IR').format(stock)+' عدد قابل سفارش در این پیش‌نمایش.':'';
 document.getElementById('decreaseQuantity').onclick=()=>{quantityInput.value=String(Math.max(1,(Number(quantityInput.value)||1)-1))};
 document.getElementById('increaseQuantity').onclick=()=>{quantityInput.value=String(Math.min(stock||1,(Number(quantityInput.value)||1)+1))};
 quantityInput.addEventListener('change',()=>{const n=Number(quantityInput.value);quantityInput.value=String(Number.isSafeInteger(n)?Math.min(stock||1,Math.max(1,n)):1)});
 const addButton=document.getElementById('addToCart');addButton.disabled=!hasStock;addButton.textContent=hasStock?'افزودن به سبد خرید':'ناموجود';
 addButton.onclick=()=>{const quantity=Number(quantityInput.value);if(!Number.isSafeInteger(quantity)||quantity<1||quantity>stock){quantityInput.value='1';alert('تعداد انتخاب‌شده معتبر نیست.');return}
  let cart;try{cart=JSON.parse(localStorage.getItem('online_store_cart_v1')||'{}');if(!cart||typeof cart!=='object'||Array.isArray(cart))cart={}}catch(_error){cart={}}
  const key='product-'+p.id,existing=cart[key],nextQuantity=(Number(existing?.quantity)||0)+quantity;
  if(nextQuantity>stock){alert('با احتساب تعداد قبلی در سبد، موجودی کافی نیست.');return}
  cart[key]={quantity:nextQuantity,price:current,displayName:p.name||'محصول',stock,productId:Number(p.id),variantId:null};
  try{localStorage.setItem('online_store_cart_v1',JSON.stringify(cart));alert('تعداد '+new Intl.NumberFormat('fa-IR').format(quantity)+' عدد به سبد خرید آزمایشی اضافه شد. برای مشاهده سبد، به فروشگاه برگرد.')}catch(_error){alert('ذخیره سبد خرید در این مرورگر ممکن نشد.')}
 };
 page.hidden=false;statusBox.hidden=true;
}
document.getElementById('thumbs').addEventListener('click',e=>{const b=e.target.closest('button[data-image-index]');if(b)showImage(Number(b.dataset.imageIndex))});
document.getElementById('mainImage').addEventListener('error',e=>{e.currentTarget.hidden=true});
document.getElementById('mainImage').addEventListener('load',e=>{e.currentTarget.hidden=false});
document.getElementById('zoomImage').addEventListener('click',()=>{if(!currentImages.length)return;document.getElementById('lightboxImage').src=currentImages[currentImageIndex].url;document.getElementById('lightboxImage').alt=currentImages[currentImageIndex].alt;document.getElementById('imageLightbox').hidden=false;document.getElementById('closeLightbox').focus()});
document.getElementById('closeLightbox').addEventListener('click',()=>{document.getElementById('imageLightbox').hidden=true;document.getElementById('lightboxImage').removeAttribute('src')});
document.getElementById('imageLightbox').addEventListener('click',e=>{if(e.target.id==='imageLightbox')document.getElementById('closeLightbox').click()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.getElementById('imageLightbox').hidden)document.getElementById('closeLightbox').click();if(!document.getElementById('imageLightbox').hidden&&e.key==='ArrowRight')showImage(currentImageIndex-1);if(!document.getElementById('imageLightbox').hidden&&e.key==='ArrowLeft')showImage(currentImageIndex+1)});

(async()=>{if(!productId||!/^\d+$/.test(productId)){statusBox.textContent='شناسه محصول معتبر نیست.';return}if(!/^https?:\/\//i.test(apiBase)){statusBox.textContent='برای نمایش اطلاعات واقعی، نشانی API فروشگاه باید در تنظیمات اتصال ثبت شود. این صفحه آماده اتصال به اطلاعات محصول است.';return}try{const r=await fetch(apiBase.replace(/\/+$/,'')+'/api/products/'+encodeURIComponent(productId)+'/detail',{headers:{Accept:'application/json'}});const d=await r.json();if(!r.ok)throw new Error(d.error||'خطا در دریافت محصول');render(d)}catch(e){statusBox.textContent=e.message||'دریافت اطلاعات محصول ناموفق بود.'}})();