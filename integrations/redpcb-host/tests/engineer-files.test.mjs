import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileOperationScope } from '../engineer-files.js'

test('stateful exports, new boards and save-as never inherit a current-design file grant', async () => {
  for (const name of ['pdf_set','pdf_export','plctxt_set','plctxt_export','ecad_file_new_pcb_v1','ecad_file_save_as_v1']) {
    assert.equal((await fileOperationScope(name, {}, 'C:/demo/a.rpcb')).kind, 'blocked')
  }
  assert.equal((await fileOperationScope('ecad_file_save_v1', { destination:'C:/other.rpcb' }, 'C:/demo/a.rpcb')).kind, 'blocked')
  assert.equal(await fileOperationScope('bridge_ping_v1', {}, 'C:/demo/a.rpcb'), undefined)
})

test('import grants identify a single real netlist; Gerber is limited to the native project output', {skip: process.platform !== 'win32'}, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(),'redagent-file-scope-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const design = path.join(dir,'demo.rpcb'), net = path.join(dir,'input.txt'), output = path.join(dir,'gerber')
  await writeFile(design,'board'); await writeFile(net,'net'); await mkdir(output)
  const args = {netlist_path:net,source:'kNetlistV3'}
  const grant = await fileOperationScope('import_netlist',args,design)
  assert.equal(grant.kind,'outside'); assert.ok(grant.label.includes('input.txt'))
  assert.notEqual((await fileOperationScope('import_netlist',{...args,overwrite_all_logical_data:true},design)).scope,grant.scope)
  for(const bad of [{...args,netlist_path:design},{...args,netlist_path:net+':data'},{...args,extra_path:design},{...args,netlist_path:dir+'\\..\\bad.txt'}]) assert.equal((await fileOperationScope('import_netlist',bad,design)).kind,'blocked')
  const gerber = {settings:{gerber_path:output,prefix:'',suffix:'.gbr'},films:[{film_name:'TOP',need_export:1}]}
  assert.equal((await fileOperationScope('export_gerber',gerber,design)).kind,'inside')
  const films = ['BOTTOM', 'TOP'].map((side, index) => ({
    film_name: side, film_index: index, need_export: 1,
    subclasses: ['ETCH', 'PIN', 'VIA CLASS'].map(name => ({ parentname: side, subname: `${name}/${side}` })),
  }))
  const both = { ...gerber, films }
  assert.equal((await fileOperationScope('export_gerber', both, design, true)).scope, output)
  for (const subname of ['../TOP', '/TOP', 'ETCH/', 'ETCH/./TOP', 'ETCH\\TOP', 'ETCH/..']) {
    const invalid = { ...gerber, films: [{ ...films[0], subclasses: [{ parentname: 'TOP', subname }] }] }
    assert.equal((await fileOperationScope('export_gerber', invalid, design, true)).kind, 'blocked')
  }
  assert.equal((await fileOperationScope('export_gerber', { ...gerber, films: [{ film_name: 'ETCH/TOP' }] }, design, true)).kind, 'blocked')
  assert.equal((await fileOperationScope('export_gerber',{...gerber,settings:{...gerber.settings,gerber_path:dir}},design)).kind,'blocked')
  assert.equal((await fileOperationScope('export_gerber',{...gerber,films:[{film_name:'../escape'}]},design)).kind,'blocked')
  await writeFile(path.join(output,'existing.gbr'),'keep')
  assert.equal((await fileOperationScope('export_gerber',gerber,design)).kind,'blocked')
  assert.equal((await fileOperationScope('export_gerber', both, design, true)).kind, 'blocked')
})
