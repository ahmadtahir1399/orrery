/**
 * Arms landing scroll motion before the first paint.
 *
 * Previously <InView> armed itself after React hydrated, so the server HTML
 * painted fully visible, then hid and replayed its entrance once the bundle
 * loaded ("whole page, then it animates again"). This inline script runs while
 * the HTML is still being parsed: a MutationObserver arms every
 * `[data-lp-observe]` element as the parser inserts it, so each element's
 * first painted frame is already its pre-entrance state and the entrance plays
 * exactly once. It also exposes `window.__lpArm` so <InView> can arm nodes
 * mounted later on the client.
 *
 * Without JavaScript or IntersectionObserver nothing is armed and the CSS keeps
 * every element visible.
 */
const SCRIPT = `(function(){
try{
if(!('IntersectionObserver' in window))return;
function arm(n){
if(!n||n.__lpArmed)return;n.__lpArmed=1;
var live=n.hasAttribute('data-lp-live'),activate=n.hasAttribute('data-lp-activate');
var th=parseFloat(n.getAttribute('data-lp-threshold')||'0.2');
n.setAttribute('data-armed','true');
var io=new IntersectionObserver(function(es){var e=es[0];if(!e)return;
if(e.isIntersecting){n.setAttribute('data-inview','true');n.setAttribute('data-seen','true');if(!live)io.disconnect();}
else if(live){n.setAttribute('data-inview','false');}},{threshold:th,rootMargin:'0px 0px -8% 0px'});
io.observe(n);var obs=[io];
if(activate&&window.matchMedia('(hover: none)').matches){
var ao=new IntersectionObserver(function(es){var e=es[0];if(e)n.setAttribute('data-active',e.isIntersecting?'true':'false');},{threshold:0.5});
ao.observe(n);obs.push(ao);}
n.__lpDisarm=function(){obs.forEach(function(o){o.disconnect();});n.__lpArmed=0;};
}
function scan(root){
if(root.nodeType!==1)return;
if(root.hasAttribute('data-lp-observe'))arm(root);
var list=root.querySelectorAll('[data-lp-observe]');for(var i=0;i<list.length;i++)arm(list[i]);
}
window.__lpArm=arm;
var mo=new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var a=ms[i].addedNodes;for(var j=0;j<a.length;j++)scan(a[j]);}});
mo.observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('DOMContentLoaded',function(){scan(document.documentElement);mo.disconnect();},{once:true});
}catch(e){}
})();`;

export function LandingMotionScript() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}
