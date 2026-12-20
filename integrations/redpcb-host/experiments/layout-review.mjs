/** Compare a frozen layoutGroups export to an independent RedPCB placement file, without an editor. */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const [groupsPath, referencePath, output] = process.argv.slice(2)
assert.ok(groupsPath && referencePath && output, 'Provide frozen groups JSON, RedPCB placement text and new HTML path')
const bytes = readFileSync(groupsPath)
const { items, capturedAt, snapshotId, distribution, families } = JSON.parse(bytes)
const text = readFileSync(referencePath, 'utf8')
assert.match(text, /^UUNITS = MILS\s*$/m)
const positions = new Map()
for (const line of text.split(/\r?\n/)) {
  if (!line.trim() || /^(#|UUNITS = MILS)/.test(line)) continue
  const [ref, x, y, angle, mirror] = line.split('/').map(s => s.trim())
  assert.ok(ref && x && y && angle && [+x, +y, +angle].every(Number.isFinite) && !positions.has(ref))
  positions.set(ref, { x: +x, y: +y, angle: +angle, side: mirror === 'm' ? '背' : '正' })
}
assert.ok(items.length && items.length === positions.size && new Set(items.map(x => x.refdes)).size === items.length)
const rows = items.map(item => {
  const pos = positions.get(item.refdes)
  assert.ok(pos)
  const targets = item.anchors.map(ref => {
    const peer = positions.get(ref)
    return { ref, mm: Math.hypot(pos.x - peer.x, pos.y - peer.y) * 0.0254 }
  })
  return { ...item, ...pos, targets }
})
const types = { anchor: '核心与接口', strong: '强关联', weak: '弱关联', shared: '共享候选', unresolved: '待确认' }
const colors = { anchor: '#18456a', strong: '#007c6b', weak: '#ae5900', shared: '#8251af', unresolved: '#697780' }
const reasons = { local_net_and_schematic_neighbor: '局部网络与图纸近邻吻合', supply_pair_only: '仅凭电源与地无法独占归属', no_local_anchor: '未找到可靠局部关联', local_net_only: '仅有局部网络线索', multiple_anchors: '跨核心或接口网络', independent_constraint: '需单独核对结构或测试要求', conflicting_evidence: '资料冲突', incomplete_identity: '身份或引脚信息不足', four_pin_CM: '四脚共模器件候选', connector_marking_multi_pin: '多脚连接器', multi_pin_L_not_simple_inductor: '多脚磁性器件', multiple_rails_and_package: '多路电源与封装特征', multi_pin_U: '多脚芯片或模块', W5500_package_bus_and_pairs: '以太网控制器候选', series_link_to_clock: '时钟支路候选' }
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const median = kind => {
  const d = rows.filter(r => r.relation === kind).map(r => r.targets[0].mm).sort((a,b) => a-b)
  return d.length ? ((d[Math.floor(d.length/2)] + d[Math.floor((d.length-1)/2)])/2).toFixed(2) : '—'
}
const x0 = Math.min(...rows.map(p => p.x)), y1 = Math.max(...rows.map(p => p.y))
const scale = Math.min(1000/Math.max(1,Math.max(...rows.map(p => p.x))-x0),520/Math.max(1,y1-Math.min(...rows.map(p => p.y))))
const xy = p => [40+(p.x-x0)*scale, 32+(y1-p.y)*scale]
const points = rows.toSorted((a,b) => Number(a.relation==='anchor')-Number(b.relation==='anchor')).map(r => {
  const [x,y] = xy(r), root = r.relation === 'anchor'
  return `<g data-kind="${r.relation}" data-ref="${escape(r.refdes)}"><title>${escape(r.refdes)} · ${types[r.relation]} · ${r.side}面</title><circle cx="${x}" cy="${y}" r="${root?9:5}" fill="${colors[r.relation]}" stroke="white"/>${root?`<text x="${x}" y="${y-13}" text-anchor="middle">${escape(r.refdes)}</text>`:''}</g>`
}).join('')
const table = rows.map(r => {
  const details = r.evidence.map(e=>e.anchor+'：'+e.nets.join(' / ')).join('；')
  const targets = r.targets.map(t=>`${t.ref} ${t.mm.toFixed(2)}`).join(' · ')
  const notes = [reasons[r.reason]??r.reason, r.localRC&&`局部 RC：${r.localRC.peer} / ${r.localRC.net}`, ...r.issues, details].filter(Boolean).join('；')
  return `<tr data-kind="${r.relation}" data-ref="${escape(r.refdes)}"><td><b>${escape(r.refdes)}</b> ${r.side}面${r.family?` · 族 ${r.family}`:''}</td><td style="color:${colors[r.relation]}">${types[r.relation]} · ${{high:'高',medium:'中',low:'低'}[r.confidence]}</td><td>${escape(targets||'—')}${r.hint?`<br>图纸线索：${escape(r.hint)}`:''}</td><td>${escape(notes)}</td><td>${escape(r.recommendation)}</td></tr>`
}).join('')
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>RedAgent · 布局分组复核</title>
<style>body{font:15px/1.6 'Microsoft YaHei',sans-serif;background:#f3f6f8;color:#19354b;margin:3% auto;width:94%;max-width:1300px}h1{margin:0;font-size:30px}small{color:#526a78;overflow-wrap:anywhere}section,nav{margin:16px 0;background:white;border:1px solid #dce4e9;border-radius:12px;padding:18px;overflow:auto}nav{position:sticky;top:0;z-index:2;display:flex;gap:8px;flex-wrap:wrap}button,input{padding:8px 12px;border:1px solid #cad6df;background:white;border-radius:6px;color:inherit;font:inherit}button{cursor:pointer}button[aria-pressed=true]{background:#e0edf6}svg{width:100%;min-width:700px}text{font:bold 13px Arial;fill:#183951;stroke:white;stroke-width:3;paint-order:stroke}table{border-collapse:collapse;min-width:900px;width:100%}td,th{text-align:left;padding:10px;border-bottom:1px solid #e0e7ec;vertical-align:top}td:nth-child(4){width:32%;overflow-wrap:anywhere}td:nth-child(5){width:22%}th{background:#edf4f6}tr:hover{background:#eaf6f4}g{cursor:pointer}g:hover circle{stroke:#101a28;stroke-width:3}</style>
<header><small>REDAGENT　/　只读评审　·　分组候选 v1</small><h1>电源板 · 布局分组复核</h1>共 ${rows.length} 件 · ${families} 个重复拓扑族 · ${rows.length-distribution.unresolved} 件有核心或关联线索（含共享）</header>
<section><b>人工参考布局上的器件原点</b>　强关联距离中位数 ${median('strong')} mm　/　弱关联 ${median('weak')} mm<p>算法不读取 PCB 坐标。下图仅在分组完成后叠加参考坐标，正背面同一投影。点大小不代表封装，距离不是引脚间距或走线长度。颜色表示关系，置信度不是概率。点击圆点可查看该器件。</p><svg viewBox="0 0 1080 590">${points}</svg></section>
<nav><button data-filter="" aria-pressed="true">全部</button>${Object.entries(types).map(([k,v])=>`<button data-filter="${k}" style="color:${colors[k]}">● ${v} ${distribution[k]}</button>`).join('')}<input type="search" placeholder="搜索位号、锚点或网络" aria-label="查找器件"><span id="count"></span></nav>
<section><table><thead><tr><th>位号 / 面</th><th>关系 / 置信度</th><th>关联对象 · mm</th><th>依据 / 冲突</th><th>建议</th></tr></thead><tbody>${table}</tbody></table></section>
<small>采集于 ${escape(capturedAt)} · 快照 ${escape(snapshotId)}<br>冻结清单 SHA-256：${createHash('sha256').update(bytes).digest('hex')}<br>候选不能授权搬移。未提供独立归属标签，不计算准确率。冲突器件与仅在原理图出现的器件须另行复核。</small>
<script>const search=document.querySelector('input'),buttons=[...document.querySelectorAll('button')];let kind='';function update(){const seen=new Set();for(const tr of document.querySelectorAll('tbody tr')){tr.hidden=!!((kind&&tr.dataset.kind!==kind)||!tr.textContent.toLowerCase().includes(search.value.toLowerCase()));if(!tr.hidden)seen.add(tr.dataset.ref)}for(const g of document.querySelectorAll('svg g'))g.style.opacity=seen.has(g.dataset.ref)?1:.09;document.querySelector('#count').textContent=seen.size+' 件';for(const b of buttons)b.setAttribute('aria-pressed',String(kind===b.dataset.filter))}for(const b of buttons)b.onclick=()=>{kind=b.dataset.filter;search.value='';update()};for(const g of document.querySelectorAll('svg g'))g.onclick=()=>{kind='';search.value=g.dataset.ref;update();document.querySelector('nav').scrollIntoView()};search.oninput=update;update()</script></html>\n`
writeFileSync(output, html, { flag: 'wx' })
console.log({ references: rows.length, strongMedianMm: median('strong'), weakMedianMm: median('weak') })
