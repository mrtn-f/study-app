/*
 * A PDF with its workspace as one web page (components/PdfExport.tsx): opens in any browser without MyStudy, with everything
 * inside the file. Pages on the left (sharp pictures with selectable text), the workspace on the right as in the app; cards
 * lead to their passages and back, the lines follow while either side scrolls. Pure string building; what needs a browser
 * (page pictures, rendered Markdown) comes in ready-made from lib/documentExport.ts.
 */
import type { Excerpt, InkStroke, Item, LinkEnd, NoteComment, PageRect } from '../types';
import { commentBody } from './comments';
import { inkPaths } from './inkRender';
import { shade } from './pdfExport';
import { boardOf, CARD_W, endLabel, hostOf, membersOf, WS_H, WS_W } from './pdfWorkspace';
import { sourceLabel } from './pdfBoard';

export interface HtmlPage {
  doc: string;
  n: number;
  w: number;
  h: number;
  /** data: URL */
  src: string;
  words: { s: string; x: number; y: number; w: number; size: number }[];
}
export interface HtmlInput {
  home: Item;
  others: Item[];
  pages: HtmlPage[];
  workspace: boolean;
  lines: boolean;
  annotations: boolean;
  title: (id: string) => string | undefined;
  /** a stored file as a data: URL */
  data: (fileId: string) => string | undefined;
  /** Markdown → safe HTML */
  md: (s: string) => string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
const inkSvg = (strokes: InkStroke[], ratio: number) =>
  strokes.length
    ? `<svg class="ink" viewBox="0 0 1000 ${(1000 * ratio).toFixed(1)}" aria-hidden="true">${strokes
        .flatMap((s) => inkPaths(s, ratio))
        .map((p) => `<path d="${p.d}" ${p.mode === 'fill' ? `fill="${esc(p.color)}"` : `fill="none" stroke="${esc(p.color)}" stroke-width="${p.width ?? 1}" stroke-linecap="${p.cap ?? 'round'}" stroke-linejoin="round"`} opacity="${p.opacity}"${p.blend === 'multiply' ? ' style="mix-blend-mode:multiply"' : ''}/>`)
        .join('')}</svg>`
    : '';

export function workspaceHtml(o: HtmlInput): string {
  const { home } = o;
  const board = o.workspace ? boardOf(home) : { excerpts: [], groups: [], links: [] };
  const { excerpts, groups, links } = board;
  const ink = o.workspace ? (home.wsInk ?? []) : [];
  const several = o.others.length > 0;
  const box = (r: PageRect) => `left:${pct(r[0])};top:${pct(r[1])};width:${pct(r[2])};height:${pct(r[3])}`;

  /* pages */
  const pageHtml = (p: HtmlPage) => {
    const item = [home, ...o.others].find((i) => i.id === p.doc)!;
    const marks = o.annotations ? (item.marks ?? []).filter((m) => m.page === p.n) : [];
    const from = excerpts.filter((e) => e.page === p.n && (e.doc ?? home.id) === p.doc && e.rects?.length);
    const comments = o.annotations ? (item.comments ?? []).filter((c) => !c.resolved && c.page === p.n) : [];
    const note = (c: NoteComment) => `<details class="cm" style="top:${pct(Math.min(0.95, c.rects?.[0]?.[1] ?? 0.03))}"><summary title="Comment">✎</summary><div>${esc(commentBody(c)).replace(/\n/g, '<br>')}</div></details>`;
    return `<figure class="page" id="p-${esc(p.doc)}-${p.n}" data-doc="${esc(p.doc)}" data-n="${p.n}" style="aspect-ratio:${p.w}/${p.h}"><img src="${p.src}" alt="Page ${p.n}">
<svg class="words" viewBox="0 0 ${p.w} ${p.h}">${p.words.map((t) => `<text x="${t.x.toFixed(1)}" y="${t.y.toFixed(1)}" font-size="${t.size.toFixed(1)}" textLength="${t.w.toFixed(1)}" lengthAdjust="spacingAndGlyphs">${esc(t.s)}</text>`).join('')}</svg>
${marks.flatMap((m) => m.rects.map((r) => `<i class="mark" style="${box(r)};background:${esc(m.color)}"></i>`)).join('')}${from
      .flatMap((e) => e.rects!.map((r) => `<a class="from${e.fileId ? ' area' : ''}${o.annotations && e.markId ? ' quiet' : ''}" href="#x-${esc(e.id)}" data-card="${esc(e.id)}" title="Show the card" style="${box(r)};--c:${shade(e.color)}"></a>`))
      .join('')}${linkSpots(p)}${o.annotations ? inkSvg(item.ink?.[p.n] ?? [], p.h / p.w) : ''}${(o.annotations ? (item.comments ?? []) : []).filter((c) => !c.resolved).flatMap((c) => [...(c.page === p.n ? (c.rects ?? []) : []), ...(c.spots ?? []).filter((s) => s.page === p.n).flatMap((s) => s.rects)]).map((r) => `<i class="cu" style="${box(r)}"></i>`).join('')}${comments.map(note).join('')}<figcaption>${several ? `${esc(item.title.replace(/\.pdf$/i, ''))} · ` : ''}${p.n}</figcaption></figure>`;
  };

  /** both ends of every link: where it is, and which end it leads to */
  const ends = links.flatMap((l, i) => [{ at: l.a, to: 'b', i, color: l.color, label: l.label, far: l.b }, { at: l.b, to: 'a', i, color: l.color, label: l.label, far: l.a }]);
  const linkSpots = (p: HtmlPage) =>
    ends
      .flatMap((e) => ('card' in e.at || e.at.page !== p.n || (e.at.doc ?? home.id) !== p.doc ? [] : (e.at.rects ?? []).map((r) => `<a class="from" href="#" data-l="${e.i}" data-e="${e.to}" title="${esc(endLabel(e.far, excerpts, o.title))}" style="${box(r)};--c:${esc(e.color)}"></a>`)))
      .join('');

  /* cards */
  const pic = (e: Excerpt) => (e.fileId && o.data(e.fileId) ? `<img class="pic" src="${o.data(e.fileId)}" alt="${esc(e.text || 'Picture')}" style="${e.ratio ? `aspect-ratio:1/${e.ratio}` : ''}">` : '');
  const inside = (e: Excerpt) => {
    const own = e.kind === 'note' ? e.text : (e.note ?? '');
    const file = e.fileId && o.data(e.fileId);
    const body =
      e.kind === 'excerpt'
        ? `${pic(e)}${e.text ? `<blockquote>${esc(e.text)}</blockquote>` : ''}`
        : e.kind === 'image'
          ? pic(e)
          : e.kind === 'media'
            ? `<b>${esc(e.text)}</b>${file ? (e.mime?.startsWith('video/') ? `<video controls playsinline src="${file}"></video>` : `<audio controls src="${file}"></audio>`) : ''}`
            : e.kind === 'link' && e.url
              ? `<a class="web" href="${esc(e.url)}" target="_blank" rel="noreferrer noopener"><b>${esc(e.text || hostOf(e.url))}</b><small>${esc(hostOf(e.url))}</small></a>`
              : e.kind === 'link'
                ? `<b>${esc(o.title(e.itemId ?? '') ?? e.text)}</b><small>Document in MyStudy</small>`
                : '';
    return `${body}${own.trim() ? `<div class="own">${o.md(own)}</div>` : ''}${e.page ? `<a class="src" href="#p-${esc(e.doc ?? home.id)}-${e.page}" data-to="${esc(e.id)}">‹ ${esc(sourceLabel(e, o.title))}</a>` : ''}${
      o.lines
        ? ''
        : ends
            .filter((x) => 'card' in x.at && x.at.card === e.id)
            .map((x) => `<a class="src to" href="#" data-l="${x.i}" data-e="${x.to}" style="color:${esc(x.color)}">→ ${esc(x.label ? `${x.label}: ` : '')}${esc(endLabel(x.far, excerpts, o.title))}</a>`)
            .join('')
    }`;
  };
  const card = (e: Excerpt, free: boolean) => `<article class="card" id="x-${esc(e.id)}" data-x="${esc(e.id)}" style="${free ? `left:${e.x}px;top:${e.y}px;width:${e.w ?? CARD_W}px;` : ''}background:${esc(e.color)}">${inside(e)}</article>`;
  const groupHtml = groups
    .map((g) => {
      const m = membersOf(excerpts, g.id);
      return `<section class="group" style="left:${g.x}px;top:${g.y}px;width:${Math.max(CARD_W, ...m.map((e) => e.w ?? CARD_W)) + 16}px"><h3>${esc(g.title || 'Group')}</h3>${m.map((e) => card(e, false)).join('')}</section>`;
    })
    .join('');

  const end = (n: LinkEnd) => ('card' in n ? { card: n.card } : { doc: n.doc ?? home.id, page: n.page, x: n.x, y: n.y, rects: n.rects });
  const facts = {
    lines: o.lines,
    cards: excerpts.filter((e) => e.page).map((e) => ({ id: e.id, doc: e.doc ?? home.id, page: e.page, rects: e.rects, color: shade(e.color) })),
    links: links.map((l) => ({ a: end(l.a), b: end(l.b), color: l.color, label: l.label ?? '', title: `${endLabel(l.a, excerpts, o.title)} – ${endLabel(l.b, excerpts, o.title)}` })),
  };
  const has = o.workspace && (excerpts.length > 0 || ink.length > 0);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="MyStudy">
<title>${esc(home.title.replace(/\.pdf$/i, ''))}</title><style>${CSS}</style></head>
<body class="${has ? 'both' : 'alone'}">
<main><div class="pages">${o.pages.map(pageHtml).join('\n')}</div>
${has ? `<div class="ws"><div class="world"><div class="canvas">${groupHtml}${excerpts.filter((e) => !e.group).map((e) => card(e, true)).join('')}${inkSvg(ink, WS_H / WS_W)}</div></div></div>` : ''}
<svg class="lines" aria-hidden="true"></svg></main>
<script type="application/json" id="facts">${JSON.stringify(facts).replace(/</g, '\\u003c')}</script>
<script>${JS}</script></body></html>
`;
}

const CSS = `*{box-sizing:border-box}html,body{height:100%;margin:0}body{font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#2a2536;background:#dedbd3}
main{position:relative;display:flex;height:100%;overflow:hidden}.pages{flex:1;min-width:0;overflow:auto;padding:22px}.alone .pages{max-width:980px;margin:0 auto}
.page{position:relative;margin:0 auto 26px;max-width:900px;background:#fff;box-shadow:0 8px 26px -14px #0007}.page>img,.words,.page>.ink{position:absolute;inset:0;width:100%;height:100%}.words text{fill:transparent;white-space:pre}.words{user-select:text}.words ::selection{background:#4f7cff55}
.page>.ink{pointer-events:none}figcaption{position:absolute;top:100%;right:4px;font-size:11px;color:#777;line-height:22px}
.mark,.cu{position:absolute;mix-blend-mode:multiply;opacity:.6;pointer-events:none;border-radius:2px}.cu{mix-blend-mode:normal;opacity:1;border-bottom:2px solid #f0a63a}
.from{position:absolute;border-bottom:2px solid var(--c);border-radius:2px}.from:hover{background:color-mix(in srgb,var(--c) 22%,transparent)}.from.area{border:1.5px solid var(--c);border-radius:4px}.from.quiet{border-color:transparent}
.cm{position:absolute;right:6px;z-index:3}.cm summary{list-style:none;cursor:pointer;width:22px;height:22px;border-radius:7px 7px 7px 2px;background:#f7c873;text-align:center;line-height:22px;margin-left:auto}.cm summary::-webkit-details-marker{display:none}.cm div{width:240px;margin-top:4px;padding:9px 11px;border-radius:10px;background:#fff6e0;box-shadow:0 10px 26px -10px #0008}
.ws{flex:0 0 46%;min-width:0;overflow:auto;border-left:1px solid #c9c5bb;background:#f4f2ec radial-gradient(#0000001f 1px,transparent 1.3px) 0 0/24px 24px}
.world{position:relative;overflow:hidden}.canvas{position:absolute;left:0;top:0;width:${WS_W}px;height:${WS_H}px;transform-origin:0 0}.canvas>.ink{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.card{position:absolute;padding:10px 12px 8px;border-radius:10px;box-shadow:0 5px 16px -8px #0007,0 0 0 1px #0001;overflow-wrap:anywhere}.card[data-go]{cursor:pointer}
.group{position:absolute;padding:0 8px 8px;border-radius:14px;background:#2a253614;box-shadow:0 0 0 1px #2a253622}.group h3{margin:0;padding:9px 4px 7px;font-size:13px}.group .card{position:relative;margin-bottom:3px;border-radius:5px;box-shadow:none}
blockquote{margin:0;padding-left:9px;border-left:2.5px solid #2a253666}.pic{display:block;width:calc(100% + 12px);margin:-4px -6px 4px;border-radius:6px;background:#fff;object-fit:contain}
.own:not(:first-child){margin-top:8px}.own>:first-child{margin-top:0}.own>:last-child{margin-bottom:0}.own :is(p,ul,ol){margin:0 0 5px}.own :is(ul,ol){padding-left:18px}.own :is(h1,h2,h3){font-size:1.08em;margin:0 0 4px}.own img{max-width:100%}.own mark{background:#ffe14daa}
.card small{display:block;font-size:11px;opacity:.7}.card audio,.card video{display:block;width:100%;margin-top:6px}.web{display:block;color:inherit;text-decoration:none}.web:hover b{text-decoration:underline}.src{display:inline-block;margin-top:6px;font-size:11px;color:#2a2536b8;text-decoration:none}.src.to{display:block;font-weight:600}.src:hover{text-decoration:underline}
.lines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden}.lines .hit{pointer-events:stroke;stroke:transparent;stroke-width:14;fill:none;cursor:pointer}.lines .l{fill:none;stroke-width:2.2;opacity:.85;stroke-linecap:round}.lines .t{stroke-width:1.3;stroke-dasharray:4 4;opacity:.6}.lines text{font-size:12px;font-weight:600;paint-order:stroke;stroke:#fff;stroke-width:5px;stroke-linejoin:round;text-anchor:middle}
.flash{animation:f 1.5s ease-out}@keyframes f{0%,40%{box-shadow:0 0 0 4px #f5a623}100%{box-shadow:0 0 0 4px #f5a62300}}
@media (max-width:760px){main{flex-direction:column}.pages{padding:10px}.ws{flex-basis:46%;border-left:0;border-top:1px solid #c9c5bb}}
@media print{html,body,main{height:auto;overflow:visible;display:block}.pages{overflow:visible}.ws{overflow:visible;break-before:page;border:0}.lines,.cm div{display:none}.page{break-inside:avoid}}
@media (prefers-reduced-motion:reduce){.flash{animation-duration:.01s}}`;

/* plain ES5-ish JS: no build step, runs from a file on disk */
const JS = `(function(){
var F=JSON.parse(document.getElementById('facts').textContent),q=function(s){return document.querySelector(s)},main=q('main'),pages=q('.pages'),ws=q('.ws'),world=q('.world'),canvas=q('.canvas'),svg=q('.lines'),zoom=1;
function by(a,v){return Array.prototype.find.call(document.querySelectorAll('['+a+']'),function(e){return e.getAttribute(a)===v})}
function page(d,n){return Array.prototype.find.call(document.querySelectorAll('.page'),function(e){return e.dataset.doc===d&&+e.dataset.n===n})}
function fit(){if(!ws)return;var r=0,b=0;canvas.querySelectorAll('.card,.group').forEach(function(e){var g=e.parentElement===canvas?e:null;if(g){r=Math.max(r,g.offsetLeft+g.offsetWidth);b=Math.max(b,g.offsetTop+g.offsetHeight)}});
canvas.querySelectorAll(':scope>.ink path').forEach(function(p){var x=p.getBBox();r=Math.max(r,(x.x+x.width)*${WS_W / 1000});b=Math.max(b,(x.y+x.height)*${WS_W / 1000})});
zoom=Math.max(.6,Math.min(1.15,ws.clientWidth/(r+24)));canvas.style.transform='scale('+zoom+')';world.style.width=(r+24)*zoom+'px';world.style.height=(b+40)*zoom+'px'}
function rectOf(e){if(e.card){var c=by('data-x',e.card);if(!c)return null;var r=c.getBoundingClientRect();return{l:r.left,t:r.top,r:r.right,b:r.bottom,pane:ws,words:false}}
var p=page(e.doc,e.page);if(!p)return null;var g=p.getBoundingClientRect(),R=e.rects&&e.rects.length?e.rects:[[e.x||0,e.y||0,0,0]],m=Math.min,M=Math.max;
return{l:g.left+m.apply(0,R.map(function(r){return r[0]}))*g.width,t:g.top+m.apply(0,R.map(function(r){return r[1]}))*g.height,r:g.left+M.apply(0,R.map(function(r){return r[0]+r[2]}))*g.width,b:g.top+M.apply(0,R.map(function(r){return r[1]+r[3]}))*g.height,pane:pages,words:true}}
function end(a,b,both){var cx=(a.l+a.r)/2,tx=(b.l+b.r)/2,ty=(b.t+b.b)/2,x,y,nx=0,ny=0;
if(a.words&&both){x=a.r;y=a.b+1;nx=1}else if(a.r-a.l<2||tx>a.r+12||tx<a.l-12){nx=tx>=cx?1:-1;x=nx>0?a.r:a.l;y=a.words&&a.b-a.t<60?a.b+1:Math.max(a.t+Math.min(14,(a.b-a.t)/2),Math.min(a.b-Math.min(14,(a.b-a.t)/2),ty))}
else{ny=ty>=(a.t+a.b)/2?1:-1;y=ny>0?a.b:a.t;x=Math.max(a.l+14,Math.min(a.r-14,tx))}
var p=a.pane.getBoundingClientRect(),o=main.getBoundingClientRect(),X=Math.max(p.left+6,Math.min(p.right-6,x)),Y=Math.max(p.top+6,Math.min(p.bottom-6,y));return{x:X-o.left,y:Y-o.top,nx:nx,ny:ny,off:Math.abs(X-x)+Math.abs(Y-y)>1}}
function el(n,a,p){var e=document.createElementNS('http://www.w3.org/2000/svg',n);for(var k in a)e.setAttribute(k,a[k]);p.appendChild(e);return e}
function line(A,B,color,thin,label,l){if(!A||!B)return;var both=A.pane===B.pane,a=end(A,B,both),b=end(B,A,both);if(a.off&&b.off&&(both||thin)||thin&&(a.off||b.off))return;
var k=Math.max(18,Math.min(140,Math.hypot(a.x-b.x,a.y-b.y)*.42)),c=[a.x+a.nx*k,a.y+a.ny*k,b.x+b.nx*k,b.y+b.ny*k],d='M'+a.x+' '+a.y+'C'+c.join(' ')+' '+b.x+' '+b.y;
el('path',{d:d,'class':thin?'l t':'l',stroke:color},svg);if(thin)return;
[a,b].forEach(function(p){el('circle',{cx:p.x,cy:p.y,r:p.off?5:3.5,fill:color},svg)});
if(label)el('text',{x:(a.x+3*c[0]+3*c[2]+b.x)/8,y:(a.y+3*c[1]+3*c[3]+b.y)/8+4,fill:color},svg).textContent=label;
var h=el('path',{d:d,'class':'hit'},svg);el('title',{},h).textContent=l.title;h.addEventListener('click',function(ev){var o=main.getBoundingClientRect(),x=ev.clientX-o.left,y=ev.clientY-o.top;go(Math.hypot(x-a.x,y-a.y)<Math.hypot(x-b.x,y-b.y)?l.b:l.a)})}
function draw(){svg.textContent='';if(!F.lines||!ws)return;F.cards.forEach(function(c){if(c.rects)line(rectOf({card:c.id}),rectOf(c),c.color,true)});F.links.forEach(function(l){line(rectOf(l.a),rectOf(l.b),l.color,false,l.label,l)})}
var raf=0;function later(){if(!raf)raf=requestAnimationFrame(function(){raf=0;draw()})}
function flash(e){e.classList.remove('flash');void e.offsetWidth;e.classList.add('flash')}
function go(e){if(e.card){var c=by('data-x',e.card);if(!c)return;var r=c.getBoundingClientRect(),w=ws.getBoundingClientRect();ws.scrollBy({left:r.left-w.left-(w.width-r.width)/2,top:r.top-w.top-Math.max(20,(w.height-r.height)/2),behavior:'smooth'});flash(c);return}
var p=page(e.doc,e.page);if(!p)return;var g=p.getBoundingClientRect(),v=pages.getBoundingClientRect(),y=e.rects&&e.rects[0]?e.rects[0][1]:e.y||0;pages.scrollBy({top:g.top+y*g.height-v.top-v.height/3,behavior:'smooth'});
(e.rects||[]).forEach(function(r){var i=document.createElement('i');i.className='flash';i.style.cssText='position:absolute;border-radius:3px;pointer-events:none;left:'+r[0]*100+'%;top:'+r[1]*100+'%;width:'+r[2]*100+'%;height:'+r[3]*100+'%';p.appendChild(i);setTimeout(function(){i.remove()},1600)})}
function other(id){var e=F.links.filter(function(l){return l.a.card===id||l.b.card===id});return e.length===1?(e[0].a.card===id?e[0].b:e[0].a):null}
document.querySelectorAll('.card').forEach(function(c){var id=c.dataset.x,s=F.cards.find(function(k){return k.id===id}),to=s||other(id);if(!to)return;c.dataset.go='';c.addEventListener('click',function(ev){if(ev.target.closest('.web,audio,video,.own a,[data-l]')||String(getSelection()))return;ev.preventDefault();go(to)})});
document.querySelectorAll('[data-card]').forEach(function(a){a.addEventListener('click',function(ev){ev.preventDefault();go({card:a.dataset.card})})});
document.querySelectorAll('[data-l]').forEach(function(a){a.addEventListener('click',function(ev){ev.preventDefault();go(F.links[+a.dataset.l][a.dataset.e])})});
pages.addEventListener('scroll',later);if(ws)ws.addEventListener('scroll',later);addEventListener('resize',function(){fit();later()});addEventListener('load',function(){fit();later()});fit();draw()})();`;
