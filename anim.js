/* mobile menu (three-line button) */
(function(){
try{
var h=document.querySelector('header'),w=h&&h.querySelector('.wrap'),n=h&&h.querySelector('nav');
if(!h||!w||!n)return;
var links=[].slice.call(n.querySelectorAll('a:not(.nav-cta)'));
if(!links.length)return;
var b=document.createElement('button');
b.type='button';b.className='menu-btn';b.setAttribute('aria-label','Open menu');b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls','mobile-menu');
b.innerHTML='<span></span><span></span><span></span>';
var p=document.createElement('div');p.className='mobile-menu';p.id='mobile-menu';
links.forEach(function(a){var c=document.createElement('a');c.href=a.getAttribute('href');c.textContent=a.textContent;p.appendChild(c);});
w.appendChild(b);h.appendChild(p);
function set(o){h.classList.toggle('menu-open',o);b.setAttribute('aria-expanded',o?'true':'false');b.setAttribute('aria-label',o?'Close menu':'Open menu');}
b.addEventListener('click',function(e){e.stopPropagation();set(!h.classList.contains('menu-open'));});
p.addEventListener('click',function(e){if(e.target.tagName==='A')set(false);});
document.addEventListener('click',function(e){if(!h.contains(e.target))set(false);});
document.addEventListener('keydown',function(e){if(e.key==='Escape')set(false);});
window.addEventListener('resize',function(){if(window.innerWidth>820)set(false);});
}catch(e){}
})();
(function(){
var root=document.documentElement;
if(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)return;
root.classList.add('js-anim');

/* scroll reveal with a small stagger inside grids */
var sel='section h2,section .sub,.eyebrow,.card,.stat,.frow,.flow li,details,.price,.banner,.chips,.page-head .cta';
var els=[].slice.call(document.querySelectorAll(sel)).filter(function(e){return !e.closest('.call')&&!e.closest('header')});
els.forEach(function(e){
  e.classList.add('reveal');
  var p=e.parentElement,i=p?[].indexOf.call(p.children,e):0;
  e.style.transitionDelay=Math.min(i,5)*70+'ms';
});
if('IntersectionObserver' in window){
  var io=new IntersectionObserver(function(en){
    en.forEach(function(x){if(x.isIntersecting){var t=x.target;t.classList.add('in');io.unobserve(t);setTimeout(function(){t.classList.remove('reveal','in');t.style.transitionDelay='';},1200);}});
  },{threshold:.12,rootMargin:'0px 0px -40px 0px'});
  els.forEach(function(e){io.observe(e);});
}else{els.forEach(function(e){e.classList.add('in');});}

/* hero call chat: messages appear one after another */
var msgs=[].slice.call(document.querySelectorAll('.hero .call .msg'));
msgs.forEach(function(m,i){setTimeout(function(){m.classList.add('shown');},500+i*900);});
})();
