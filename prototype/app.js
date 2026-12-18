const searchInput=document.getElementById('searchInput');
const cards=[...document.querySelectorAll('.product')];
const categories=[...document.querySelectorAll('.category')];
const count=document.getElementById('resultCount');
const empty=document.getElementById('emptyState');
const cartCount=document.getElementById('cartCount');
const toast=document.getElementById('toast');
let selectedCategory='همه';
let cart=0;
function filterProducts(){
  const term=searchInput.value.trim().toLocaleLowerCase('fa');
  let visible=0;
  cards.forEach(card=>{
    const matchesCategory=selectedCategory==='همه'||card.dataset.category===selectedCategory;
    const matchesSearch=(card.dataset.name+' '+card.dataset.category).toLocaleLowerCase('fa').includes(term);
    const show=matchesCategory&&matchesSearch;
    card.hidden=!show;
    if(show) visible++;
  });
  count.textContent=new Intl.NumberFormat('fa-IR').format(visible)+' محصول';
  empty.hidden=visible!==0;
}
categories.forEach(button=>button.addEventListener('click',()=>{
  categories.forEach(item=>item.classList.remove('active'));
  button.classList.add('active');
  selectedCategory=button.dataset.category;
  filterProducts();
}));
searchInput.addEventListener('input',filterProducts);
document.querySelectorAll('.add-button').forEach(button=>button.addEventListener('click',()=>{
  cart++;
  cartCount.textContent=new Intl.NumberFormat('fa-IR').format(cart);
  toast.textContent='«'+button.dataset.product+'» به سبد آزمایشی اضافه شد.';
  toast.classList.add('show');
  window.clearTimeout(window.__toastTimer);
  window.__toastTimer=window.setTimeout(()=>toast.classList.remove('show'),2200);
}));
document.getElementById('cartButton').addEventListener('click',()=>{
  toast.textContent=cart?'تعداد کالاهای سبد آزمایشی: '+new Intl.NumberFormat('fa-IR').format(cart):'سبد خرید آزمایشی خالی است.';
  toast.classList.add('show');
  window.clearTimeout(window.__toastTimer);
  window.__toastTimer=window.setTimeout(()=>toast.classList.remove('show'),2200);
});