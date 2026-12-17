/** Standalone viewer for an explicitly exported normalized snapshot. No remote resources. */
import { indexSnapshot } from '../capabilities/snapshot-index.js'

/** @param data - Validated capture, not raw MCP replies.
 * @param capturedAt - Optional ISO capture timestamp.
 * @returns Self-contained UTF-8 HTML. The caller controls local storage and access.
 */
export function renderSnapshot(data, capturedAt = '') {
  const query = indexSnapshot(data)
  const { designName, units, placementBounds } = query({ operation: 'summary' })
  const payload = JSON.stringify({ designName, units, placementBounds, capturedAt, loops: data.loops,
    components: data.components.map(({ name, position, bbox, footprint, side, rotation }) => ({ name, position, bbox, footprint, side, rotation })),
    pins: data.pins.map(({ refdes, net, bbox }) => ({ refdes, net, bbox })), nets: data.nets,
    shapes: data.shapes.map(({ subclass, bbox, net }) => ({ subclass, bbox, net })) }).replaceAll('<', '\\u003c')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>RedAgent · PCB 快照</title><style>
*{box-sizing:border-box}body{margin:0;background:#0b1824;color:#dce8ee;font:14px/1.6 'Microsoft YaHei',sans-serif}header,nav,footer{display:flex;flex-wrap:wrap;align-items:center;gap:14px;padding:12px 22px}header{background:#12283a;justify-content:space-between}b,h2{color:#65e2c3}b{letter-spacing:2px}h2{margin:8px 0}main{display:grid;grid-template-columns:minmax(0,1fr) 315px;border-block:1px solid #304659}aside{background:#122333;padding:18px;overflow:auto;max-height:72vh}svg{width:100%;height:72vh;background:radial-gradient(#1e3748 1px,transparent 1px) 0 0/18px 18px;touch-action:none;cursor:grab}input,select,button{font:inherit;color:inherit;background:#1b3448;border:1px solid #3e6073;border-radius:5px;padding:5px 8px;max-width:100%}button,select,label{cursor:pointer}button:hover{border-color:#65e2c3}input[type=checkbox]{accent-color:#65e2c3}p,footer,small{color:#9eb9cc}aside p{overflow-wrap:anywhere}#refs button{margin:2px}#search,select{width:100%}#tip{color:#ffca77}#region{color:#9eb9cc}footer{font-size:13px}svg *{vector-effect:non-scaling-stroke}circle{cursor:pointer}@media(max-width:750px){main{grid-template-columns:1fr}svg{height:51vh}aside{max-height:none}}
</style><header><div><b>REDAGENT</b>　/　PCB 只读快照</div><span id="stats"></span></header>
<nav><button id="fit">全图</button><button id="focus">聚焦器件</button><button id="plus">＋</button><button id="minus">−</button><label><input id="pins" type="checkbox" checked>引脚框</label><label><input id="boxes" type="checkbox">器件框</label><label><input id="keep" type="checkbox">布线 / 过孔禁区框</label><label><input id="copper" type="checkbox" checked>铜皮框</label><span id="region"></span></nav>
<main><svg id="view" aria-label="PCB 工程俯视图"></svg><aside><small>位号 · 输入后回车</small><form id="form"><input id="search" list="parts" autocomplete="off" placeholder="例如 U1"><datalist id="parts"></datalist></form><h2 id="part"></h2><p id="info"></p><small>网络 · 选择后高亮同网引脚</small><select id="net"></select><p id="detail"></p><div id="refs"></div><p id="tip"></p></aside></main>
<footer>青线：设计板边　·　蓝点：器件原点　·　黄色：选中对象　·　紫色：禁区框　·　橙色虚线：铜皮框<br>滚轮缩放，拖动平移。包围盒不是实际实体，未绘制独立钻孔及真实铜皮边界。只读历史数据，不作 DRC 判定。<span id="time"></span></footer>
<script>const data=${payload};(${viewer.toString()})(data)</script></html>`
}

function viewer(d) {
  const el = id => document.getElementById(id)
  const svg = el('view'), parts = new Map(d.components.map(c => [c.name, c]))
  let active = parts.get('U1') ?? d.components[0], frame, drag
  const draw = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    svg.append(node)
    return node
  }
  function rect([[a,b],[x,y]], stroke, fill = 'none', dash = '') {
    return draw('rect', { x:a, y:-y, width:x-a, height:y-b, stroke, fill, 'stroke-dasharray':dash })
  }
  function fit() {
    const points = [...(d.placementBounds ?? []), ...d.components.flatMap(c => c.bbox ?? []),
      ...d.components.flatMap(c => c.position ? [c.position] : []), ...d.shapes.flatMap(s => s.bbox ?? []),
      ...(d.loops ?? []).flatMap(loop => loop.flatMap(([a,b,x,y,r,h,k]) => {
        if (!r) return [[a,b],[x,y]]
        const radius = Math.hypot(x-h,y-k)
        return [[h-radius,k-radius],[h+radius,k+radius]]
      }))]
    if (!points.length) points.push([0,0],[1,1])
    const xx = points.map(p => p[0]), yy = points.map(p => -p[1])
    const x = Math.min(...xx), y = Math.min(...yy), w = Math.max(...xx)-x, h = Math.max(...yy)-y
    const gap = Math.max(w,h,1)*0.05
    frame = [x-gap,y-gap,w+gap*2,h+gap*2]
    render()
  }
  function render() {
    svg.setAttribute('viewBox',frame.join(' '))
    svg.replaceChildren()
    const unit = Math.max(frame[2]/Math.max(1,svg.clientWidth),frame[3]/Math.max(1,svg.clientHeight))
    for (const loop of d.loops ?? []) {
      for (const [a,b,x,y,angle,cx,cy] of loop) {
        const r = Math.hypot(x-cx,y-cy), style = { stroke:'#65e2c3','stroke-width':2,fill:'none' }
        if (angle===360) draw('circle',{ cx,cy:-cy,r,...style })
        else draw('path',{d:'M '+a+' '+(-b)+(angle ? ' A '+r+' '+r+' 0 '+Number(Math.abs(angle)>180)+' '+Number(angle<0) : ' L')+' '+x+' '+(-y), ...style})
      }
    }
    if (!d.loops && d.placementBounds) rect(d.placementBounds,'#96a8be','none','8 5')
    for (const s of d.shapes) {
      if (!s.bbox) continue
      if (el('keep').checked && s.subclass.includes('KEEPOUT')) rect(s.bbox,'#bc93ff','#bc93ff22')
      if (el('copper').checked && s.subclass.startsWith('ETCH/')) rect(s.bbox,'#ffb450','#ffb4500c','6 4')
    }
    const net = el('net').value
    if (el('boxes').checked) for (const c of d.components) if (c.bbox) rect(c.bbox,'#6d9cb34d')
    for (const pin of d.pins) {
      const hit = net ? pin.net===net : pin.refdes===active?.name
      if (pin.bbox && (hit || el('pins').checked)) rect(pin.bbox,hit?'#ffe399':'#4b7187',hit?'#f5bd5c':'none')
    }
    for (const c of d.components) {
      if (!c.position) continue
      const [x,y] = c.position
      const dot = draw('circle',{cx:x,cy:-y,r:unit*(c===active?6:3),fill:c===active?'#ffcd63':'#69bdf3'})
      dot.onclick=()=>choose(c)
      dot.onmouseenter=()=>{el('region').textContent=c.name+'  '+c.position.join(', ')+' '+d.units}
    }
    if (active?.bbox) rect(active.bbox,'#ffce63')
    if (active?.position) draw('text',{x:active.position[0]+9*unit,y:-active.position[1]-9*unit,fill:'#ffce63','font-size':15*unit}).textContent=active.name
  }
  function members() {
    const n = el('net').value
    const refs = new Set(d.pins.filter(p=>n && p.net===n).map(p=>p.refdes))
    el('detail').textContent=n ? refs.size+' 个器件共享此网络，不代表功能归属。' : '选择网络查看成员。'
    el('refs').replaceChildren()
    for (const ref of refs) {
      const button=document.createElement('button');button.textContent=ref;button.onclick=()=>choose(parts.get(ref),n);el('refs').append(button)
    }
    render()
  }
  function choose(c,net='') {
    if (!c) { el('part').textContent='未找到位号';return }
    active=c;el('search').value=c.name;el('part').textContent=c.name
    const pins=d.pins.filter(p=>p.refdes===c.name)
    el('info').textContent=[c.footprint,c.side,c.rotation==null?'未知角度':c.rotation+'°',c.position?c.position.join(', ')+' '+d.units:'不可定位',pins.length+' 个引脚',...new Set(pins.map(p=>p.net||'无网名'))].join(' · ')
    el('net').value=net;members()
  }
  function zoom(scale,x=frame[0]+frame[2]/2,y=frame[1]+frame[3]/2) {
    frame=[x+(frame[0]-x)*scale,y+(frame[1]-y)*scale,frame[2]*scale,frame[3]*scale];render()
  }
  const point=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())
  svg.onwheel=e=>{e.preventDefault();const p=point(e);zoom(e.deltaY>0?1.22:0.82,p.x,p.y)}
  svg.onpointerdown=e=>{if(e.target.tagName!=='circle'){svg.setPointerCapture(e.pointerId);drag=point(e)}}
  svg.onpointermove=e=>{const p=point(e);if(drag){frame[0]+=drag.x-p.x;frame[1]+=drag.y-p.y;render()}el('region').textContent=p.x.toFixed(2)+', '+(-p.y).toFixed(2)+' '+d.units}
  svg.onlostpointercapture=()=>{drag=null}
  el('focus').onclick=()=>{if(active?.bbox){const [[a,b],[x,y]]=active.bbox,w=Math.max(x-a,y-b,0.1);frame=[(a+x)/2-w,-(b+y)/2-w,2*w,2*w];render()}}
  el('plus').onclick=()=>zoom(0.7);el('minus').onclick=()=>zoom(1.4);el('fit').onclick=fit
  for(const id of ['pins','boxes','keep','copper'])el(id).onchange=render
  for(const c of d.components)el('parts').append(new Option(c.name,c.name))
  el('net').add(new Option('全部网络',''));for(const n of d.nets)el('net').add(new Option(n,n))
  el('net').onchange=members
  el('form').onsubmit=e=>{e.preventDefault();choose(parts.get(el('search').value.trim()))}
  el('stats').textContent=d.designName+'   /   '+d.components.length+' 器件 · '+d.nets.length+' 网络 · '+d.pins.length+' 引脚 · '+d.shapes.length+' 形状'
  el('time').textContent=d.capturedAt
  el('tip').textContent=d.loops?'设计轮廓 '+d.loops.length+' 环。未核验制造边界及装配例外。':'未读取真实板边。虚线仅为放置外接框。'
  fit();if(active)choose(active)
}
