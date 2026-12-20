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
