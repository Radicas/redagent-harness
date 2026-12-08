import test from 'node:test'
import assert from 'node:assert/strict'
import { rededaDesignIdentity } from './identity.mjs'

const designs = [
  ['123', '3e3c22de56e1a2c88a393ee2646566b643f37945a5b5c85e2a8618a37bb3aaed'],
  ['321', '4a0db8289d8fe40e2877c31d12ba2bdfbd77d50a7f5c3772f2bca3ae927e3d2c'],
]
for (const [name, hash] of designs) {
  test(`retains the existing ${name} conversation for a native or browser path`, async () => {
    const path = `C:/Repos/EDA_Designs/RedEDADesign/${name}.rpcb`
    const target = await rededaDesignIdentity(path)
    assert.deepEqual(target, { id: `rededa-${hash}`, cwd: 'C:/Repos/EDA_Designs/RedEDADesign', filename: `${name}.rpcb` })
    assert.equal((await rededaDesignIdentity(path.replaceAll('/', '\\').toUpperCase())).id, target.id)
    assert.notEqual((await rededaDesignIdentity(`C:/${name}.rpcb`)).id, target.id)
  })
}

test('accepts a literal percent in a drive-root filename without decoding native input', async () => {
  const { cwd, filename, id } = await rededaDesignIdentity('D:/设计%41.rpcb')
  assert.equal(cwd, 'D:/')
  assert.equal(filename, '设计%41.rpcb')
  assert.notEqual(id, (await rededaDesignIdentity('D:/设计A.rpcb')).id)
})

test('does not derive an identity for relative, network, or malformed paths', async () => {
  for (const path of ['../321.rpcb', 'C:/../321.rpcb', 'C://321.rpcb', 'C:/321.pcb', 'C:/A?/321.rpcb', '//host/share/file.rpcb']) {
    await assert.rejects(rededaDesignIdentity(path), /Invalid RedEDA design path/)
  }
})
