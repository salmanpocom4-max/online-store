const searchInput = document.getElementById('searchInput');
const cards = [...document.querySelectorAll('.product-card')];
const categoryButtons = [...document.querySelectorAll('.category-card')];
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
let selectedCategory = 'همه';
let cart = {};
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}
function filterProducts() {
  const term = searchInput.value.trim().toLocaleLowerCase('fa');
  let visible = 0;
  cards.forEach(card => {
    const categoryMatch = selectedCategory === 'همه' || card.dataset.category === selectedCategory;
    const searchMatch = (card.dataset.name + ' ' + card.dataset.category).toLocaleLowerCase('fa').includes(term);
    card.hidden = !(categoryMatch && searchMatch);
    if (!card.hidden) visible++;
  });
  resultCount.textContent = money(visible) + ' محصول';
  activeCategory.textContent = selectedCategory === 'همه' ? 'همه کالاها' : selectedCategory;
  emptyState.hidden = visible !== 0;
}
categoryButtons.forEach(button => button.addEventListener('click', () => {
  categoryButtons.forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  selectedCategory = button.dataset.category;
  filterProducts();
}));
searchInput.addEventListener('input', filterProducts);
sortSelect.addEventListener('change', () => {
  const grid = document.getElementById('productGrid');
  const sorted = [...cards].sort((a, b) => {
    if (sortSelect.value === 'low') return Number(a.dataset.price) - Number(b.dataset.price);
    if (sortSelect.value === 'high') return Number(b.dataset.price) - Number(a.dataset.price);
    if (sortSelect.value === 'name') return a.dataset.name.localeCompare(b.dataset.name, 'fa');
    return cards.indexOf(a) - cards.indexOf(b);
  });
  sorted.forEach(card => grid.appendChild(card));
});
document.querySelectorAll('.add-button').forEach(button => button.addEventListener('click', () => {
  const name = button.dataset.product;
  const card = button.closest('.product-card');
  if (!cart[name]) cart[name] = {quantity: 0, price: Number(card.dataset.price)};
  cart[name].quantity++;
  updateCart();
  showToast('«' + name + '» به سبد آزمایشی اضافه شد.');
}));
function updateCart() {
  const entries = Object.entries(cart).filter(([, item]) => item.quantity > 0);
  const totalQuantity = entries.reduce((sum, [, item]) => sum + item.quantity, 0);
  const totalPrice = entries.reduce((sum, [, item]) => sum + item.quantity * item.price, 0);
  cartCount.textContent = money(totalQuantity);
  cartTotal.textContent = money(totalPrice) + ' تومان';
  if (!entries.length) {
    cartItems.innerHTML = '<div class="cart-empty"><span>▱</span><strong>سبد خرید خالی است</strong><small>از بین محصولات، کالایی انتخاب کن.</small></div>';
    return;
  }
  cartItems.innerHTML = entries.map(([name, item]) =>
    '<div class="cart-row"><div><strong>' + name + '</strong><small>' + money(item.price) + ' تومان</small></div><div class="quantity"><button type="button" data-action="plus" data-name="' + name + '" aria-label="افزایش تعداد">+</button><span>' + money(item.quantity) + '</span><button type="button" data-action="minus" data-name="' + name + '" aria-label="کاهش تعداد">−</button></div></div>'
  ).join('');
}
cartItems.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const name = button.dataset.name;
  if (!cart[name]) return;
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
document.getElementById('checkoutButton').addEventListener('click', () => showToast('این پیش‌نمایش آزمایشی است؛ ثبت سفارش هنوز فعال نشده.'));
document.getElementById('accountButton').addEventListener('click', () => showToast('ورود مشتری در مرحله بعدی برنامه‌نویسی می‌شود.'));
document.querySelectorAll('.favorite').forEach(button => button.addEventListener('click', () => {
  button.classList.toggle('liked');
  button.textContent = button.classList.contains('liked') ? '♥' : '♡';
  showToast(button.classList.contains('liked') ? 'به علاقه‌مندی‌ها اضافه شد.' : 'از علاقه‌مندی‌ها حذف شد.');
}));
filterProducts();
updateCart();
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
  const add=clone.querySelector('.add-button');
  if(add)add.addEventListener('click',()=>{const name=add.dataset.product,card=add.closest('.product-card');if(!cart[name])cart[name]={quantity:0,price:Number(card.dataset.price)};cart[name].quantity++;updateCart();showToast('«'+name+'» به سبد آزمایشی اضافه شد.')});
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
