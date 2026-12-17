// Development smoke only: a fresh disposable board, after verified import and two outline receipts.
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {designMatches} from '../adapters/pcb.js'
import {startEnvironment} from '../capabilities/start-environment.js'
import {boardTicks} from '../capabilities/board-units.js'
import {findComponent} from '../capabilities/find-component.js'
import {moveComponent} from '../capabilities/move-component.js'
import {rotateComponent} from '../capabilities/rotate-component.js'
import {mergeCopper} from '../capabilities/merge-copper.js'

function verified(value) {
  assert.equal(value.status,'verified',value.reason ?? value.status)
  return value
}

function placement(config) {
  assert.equal(config.mode.selected_mode,'place_all')
  assert.equal(config.mode.selection_valid,true)
  assert.equal(config.mode.place_all,true)
  assert.equal(config.mode.place_by_room,false)
  assert.equal(config.mode.place_by_page_num,false)
  assert.deepEqual(config.position,{mode:'kAroundKeepin',edges:['kTop'],layer:0})
}

export async function middle({call,designPath,report,count}) {
  assert(Number.isSafeInteger(count) && count>0,'invalid import count')
  const board=verified(await startEnvironment.query({},key=>call(startEnvironment.tools[key],{}),{designPath}))
  const {units,accuracy}=board
  const scale=10**accuracy
  const mm=value=>boardTicks(value,'mm',board)/scale
  const checkDesign=async()=>assert(designMatches((await call('ecad_design_inspect_v1',{})).design,designPath),'design changed')
  async function write(tool,args) {
    await checkDesign()
    return call(tool,args)
  }
  async function placeTool(tool,args={}) {
    const result=await (tool.startsWith('get_')?call:write)(tool,args)
    assert.equal(result.status,'success',tool)
    assert.equal(result.data.operation,tool)
    return result.data
  }
  const ref={refdes:'U1'}
  const find=()=>findComponent.query(ref,key=>call(findComponent.tools[key],findComponent.calls(ref)[key]))
  const options=await placeTool('get_plc_ntl_comps_options')
  assert(options.supported_modes.includes('place_all') && options.supported_position_modes.includes('kAroundKeepin') && options.supported_edges.includes('kTop'))
  assert.deepEqual(options.layer_options.filter(o=>o.id===0),[{id:0,name:'TOP'}])
  const before=(await placeTool('get_plc_ntl_comps_display_info')).display_info
  assert.equal(before.footprints_placed,0)
  assert.equal(before.unplaced_footprint_count,count)
  assert.equal(before.total_applicable,count)
  assert.equal((await find()).status,'not_locatable','U1 must be unique and unplaced before placement')
  const config={mode:'place_all',position_mode:'kAroundKeepin',edges:['kTop'],layer:0}
  const configured=await placeTool('configure_plc_ntl_comps',{config})
  const {effective_config,layer_options,confirmation_id}=configured
  assert.equal(configured.placement_executed,false)
  assert.equal(configured.design_modified,false)
  assert.equal(configured.confirmation_required,true)
  assert(typeof confirmation_id==='string' && confirmation_id.trim())
  placement(effective_config)
  assert.deepEqual(layer_options,options.layer_options)
  console.log('Step 4: pre-authorized placement',JSON.stringify({effective_config,layer_options}))
  const placed=await placeTool('confirm_plc_ntl_comps',{confirmation_id,user_confirmed:true})
  assert.equal(placed.placement_executed,true)
  assert.equal(placed.design_modified,true)
  placement(placed.effective_config)
  assert.equal(placed.place_result.num_placed,count)
  assert.equal(placed.place_result.ok,count)
  report(4,{status:'verified',count,before,effective_config,layer_options,place_result:placed.place_result,saved:false})

  const u1=verified(await find())
  assert.equal(u1.units,units)
  assert.equal(u1.side.toLowerCase(),'top')
  report(5,u1)
  async function edit(method,args,position) {
    const input=method.input.parse(args),calls=method.calls(input)
    const read=async key=>{
      const data=await call(method.tools[key],calls[key])
      if(key==='list') {
        assert.equal(data.units,units)
        assert.equal(data.accuracy,accuracy)
      }
      return data
    }
    const prepared=await method.prepare(input,read)
    assert.equal(prepared.status,'ready',prepared.reason)
    const checkpoint=method.checkpoint.parse(prepared.checkpoint)
    for(const key of ['rotation','units','side','footprint'])assert.equal(checkpoint[key],u1[key])
    assert.deepEqual(checkpoint.position,position)
    const receipt=method.receipt(await write(method.tools.apply,prepared.writeArgs),input)
    assert(receipt,`${method.id}: unknown result, never resubmit`)
    return verified(await method.verify({input,checkpoint,receipt},read))
  }
  const moved=await edit(moveComponent,{...ref,dx:5,dy:0,unit:'mm'},u1.position)
  report(6,moved)
  const rotated=await edit(rotateComponent,{...ref,angle_deg:90},moved.evidence.after)
  report(7,rotated)

  async function exactNet(name) {
    const page=await call('design_findbyname_query_v1',{object_type:'net',name,match_mode:'exact',offset:0,limit:2})
    assert.equal(page.offset,0)
    assert.equal(page.has_more,false)
    assert.equal(page.objects.length,page.total)
    if(page.total===0)return false
    assert.equal(page.total,1)
    const [obj]=page.objects
    assert.equal(obj.type,'net')
    assert.equal(obj.name,name)
    assert.equal(obj.match_count,1)
    return true
  }
  let net='GND'
  if(!await exactNet(net)) {
    const candidates=await call('design_findbyname_query_v1',{object_type:'net',name:'*GND*',match_mode:'wildcard',offset:0,limit:100})
    assert(candidates.objects.some(o=>o.type==='net' && o.name==='GND_EARTH1'))
    net='GND_EARTH1'
    assert(await exactNet(net),'approved substitute net missing')
  }
  const rectOptions={class:'CONDUCTOR',subclass:'TOP',fill:'static_solid',net,grid_mode:'none',corner:'orthogonal',rect_mode:'draw'}
  const rectTool=op=>`design_copper_rect_cc_${op}_v1`
  function checkRect(r,n,configured=true) {
    assert.equal(r.units,units)
    assert.equal(r.created_count,n)
    assert.equal(r.design_open,true)
    for(const k of ['session_active','action_pending','cleanup_pending'])assert.equal(r[k],false)
    for(const k of ['error_code','read_error'])assert.equal(r[k],'')
    if(configured)for(const [k,v] of Object.entries(rectOptions))assert.equal(r.options[k],v)
  }
  // Continue the same command initialized in step 2. Never reset its counter.
  checkRect(await call(rectTool('status'),{}),2,false)
  checkRect(await write(rectTool('configure'),{options:rectOptions}),2)
  const boxes=[[[20,20],[60,60]],[[50,40],[90,80]]].map(box=>box.map(p=>p.map(mm)))
  let subclass
  for(const [i,[first,second]] of boxes.entries()) {
    const r=await write(rectTool('create'),{first,second})
    checkRect(r,3+i)
    assert.equal(r.state,'completed')
    const obj=r.last_result
    assert.equal(obj.kind,'rectangle')
    assert.equal(obj.dynamic,false)
    assert.equal(obj.board_saved,false)
    assert.equal(obj.net,net)
    assert.deepEqual(obj.bbox,[first,second])
    assert(['ETCH/TOP','CONDUCTOR/TOP'].includes(obj.layer))
    subclass??=obj.layer
    assert.equal(obj.layer,subclass)
  }
  const list=mergeCopper.calls({net,subclass}).list
  const shapes=await call(mergeCopper.tools.list,list)
  assert.equal(shapes.total,2)
  assert.equal(shapes.objects.length,2)
  assert.equal(shapes.units,units)
  assert.equal(shapes.accuracy,accuracy)
  assert.equal(shapes.next_cursor,null)
  assert.deepEqual(shapes.unsupported_types,[])
  const tokens=boxes.map(box=>{
    const matches=shapes.objects.filter(o=>o.type==='shape' && o.subclass===subclass && o.net===net && o.editable===true && o.locked===false && isDeepStrictEqual(o.bbox,box))
    assert.equal(matches.length,1)
    return matches[0].token
  })
  assert.notEqual(tokens[0],tokens[1])
  const input=mergeCopper.input.parse({net,subclass,primary_token:tokens[0],shape_tokens:[tokens[1]]})
  report(8,{status:'verified',net,subclass,boxes,tokens,units,created_count:4,contourVerified:false,saved:false})
  const calls=mergeCopper.calls(input)
  const signal=AbortSignal.timeout(60000)
  const read=async key=>{
    signal.throwIfAborted()
    const data=await call(mergeCopper.tools[key],calls[key])
    if(key==='list') {
      assert.equal(data.units,units)
      assert.equal(data.accuracy,accuracy)
    }
    return data
  }
  const prepared=await mergeCopper.prepare(input,read)
  assert.equal(prepared.status,'ready',prepared.reason)
  const checkpoint=mergeCopper.checkpoint.parse(prepared.checkpoint)
  assert.equal(checkpoint.total,2)
  assert.deepEqual(checkpoint.bbox,[boxes[0][0],boxes[1][1]])
  signal.throwIfAborted()
  const receipt=mergeCopper.receipt(await write(mergeCopper.tools.apply,calls.apply),input)
  assert(receipt,'unknown merge result: never resubmit')
  const merged=verified(await mergeCopper.verify({input,checkpoint,receipt},read,{signal,pollMs:500}))
  report(9,merged)
  const args={token:merged.object,units,anchor_x:mm(52.5),anchor_y:mm(47.5),width:mm(5),height:mm(5)}
  assert(args.width>0 && args.height>0)
  const result=await write('design_void_rectangle_create_sized_v2',args)
  assert.equal(result.status,'success')
  const v=result.data
  assert.equal(v.operation,'create_void_rectangle')
  assert.equal(v.state,'applied')
  assert.equal(v.saved,false)
  assert.equal(v.token,merged.object)
  assert.equal(v.units,units)
  assert.equal(v.layer,subclass)
  assert.equal(v.void_count_before,0)
  assert.equal(v.void_count_after,1)
  assert.equal(v.verification.status,'verified')
  assert.equal(v.verification.scope,'geometry_void_count_layer_net_fill')
  const near=(a,b)=>assert(Number.isFinite(a) && Math.abs(a-b)<0.5/scale)
  near(v.width,args.width);near(v.height,args.height)
  for(const i of [0,1]) {
    near(v.corners[i][0],args.anchor_x+i*args.width)
    near(v.corners[i][1],args.anchor_y+i*args.height)
  }
  report(10,{status:'verified',net,...args,corners:v.corners,void_count_before:0,void_count_after:1,verification:v.verification,saved:false})
}
