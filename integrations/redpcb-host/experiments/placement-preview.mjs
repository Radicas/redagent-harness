/** Render only the solved envelopes. Labels are escaped and never become active SVG markup. */
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const percent=n=>(n*100).toFixed(1)+'%'
const palette=['#246d70','#295596','#924e31','#775197','#45566c','#a76912']
const legend=['电源与其他','通信','重复通道','测试点','接口与孔','待复核冲突']

/**
 * @param report - Verified conceptual geometry, assumptions and comparison metrics.
 * @param parts - Same-source role and group index.
 * @returns Standalone SVG in board coordinates, with a vertically flipped display axis.
 */
export function layoutPreview(report,parts){
  const {best,baselineMetrics:before,options}=report
  const {w,h,frame:[l,b,r,t],placements,metrics:m}=best
  const width=1500,height=width*(t-b)/(r-l),scale=width/(r-l)
  const color=part=>{
    const g=part.group
    if(g.issues?.length)return 5
    if(g.role==='test_point')return 3
    if(['connector','mounting_hole'].includes(g.role))return 4
    const root=parts.get(g.hint??g.anchors[0])?.group
    if(g.family||root?.family)return 2
    if([g,root].some(a=>['ethernet_controller','clock_related','multi_pin_magnetic'].includes(a?.role)))return 1
    return 0
  }
  const box=([x,y,u,v])=>[(x-l)*scale,(t-v)*scale,(u-x)*scale,(v-y)*scale]
  const blocks=placements.map(p=>{
    const [x,y,dx,dy]=box(p.box),part=parts.get(p.ref),id=escape(p.ref)
    const vertical=dy>dx*1.5,angle=vertical?-90:0
    const size=Math.min(23,Math.max(dx,dy)*1.32/id.length,Math.min(dx,dy)*.65,vertical?dy*1.25/id.length:dx*1.25/id.length)
    const cx=x+dx/2,cy=y+dy/2
    return `<g><title>${id} · ${escape(part.footprint)} · ${p.angle}°</title><rect x="${x}" y="${y}" width="${dx}" height="${dy}" rx="2" fill="${palette[color(part)]}"/><text transform="translate(${cx},${cy}) rotate(${angle})" font-size="${size}" fill="#fff" text-anchor="middle" dominant-baseline="central">${id}</text></g>`
  }).join('\n')
  const obstacles=report.obstacles.map(o=>{const [x,y,dx,dy]=box(o.box);return `<rect x="${x}" y="${y}" width="${dx}" height="${dy}" fill="#bed1d7"><title>${escape(o.layer)}</title></rect>`}).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 ${height+360}" font-family="Arial,Microsoft YaHei,sans-serif" fill="#16324a">
<rect width="100%" height="100%" fill="#f3f6f9"/>
<text x="50" y="53" font-size="18" letter-spacing="3">REDAGENT   /   PLACEMENT STUDY     02</text>
<text x="50" y="112" font-size="42" font-weight="700">自动布局候选　${w} × ${h} mm</text>
<text x="1550" y="108" text-anchor="end" font-size="24">${placements.length} 件　·　顶层　·　占位率 ${percent(m.fill)}</text>
${legend.map((s,i)=>`<rect x="${50+i*219}" y="144" width="17" height="17" rx="3" fill="${palette[i]}"/><text x="${78+i*219}" y="160" font-size="18">${s}</text>`).join('')}
<g transform="translate(50,192)"><rect width="1500" height="${height}" stroke="#39576c" stroke-width="3" fill="#fff"/>${obstacles}${blocks}</g>
<text x="50" y="${height+248}" font-size="22">V1 → V2　阻容对齐 ${before.alignedCount} → ${m.alignedCount} / ${m.passives}　　测试点行数 ${before.probeRows} → ${m.probeRows}　　估算线长 ${Math.round(before.hpwl*.0254)} → ${Math.round(m.hpwl*.0254)} mm</text>
<text x="50" y="${height+302}" font-size="19" fill="#586b7e">${options.excludeObstacleForPreview?'假设移除指定顶层铜区；':''}图示为占位框，非 PCB 实物。接口、孔位和朝向待确认。尚未写板或执行 DRC。</text></svg>\n`
}
