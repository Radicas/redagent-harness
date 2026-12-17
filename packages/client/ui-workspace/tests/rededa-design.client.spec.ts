import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { designTarget } from '../src/client/rededa-design.ts'

describe('RedEDA design identity', () => {
  beforeEach(() => { vi.stubGlobal('crypto', webcrypto) })

  it('retains the Host v1 identity across URL encoding, path separators, and case', async () => {
    const path = 'C:/Repos/EDA_Designs/RedEDADesign/123.rpcb'
    const expected = {
      id: 'rededa-3e3c22de56e1a2c88a393ee2646566b643f37945a5b5c85e2a8618a37bb3aaed',
      cwd: 'C:/Repos/EDA_Designs/RedEDADesign',
      filename: '123.rpcb',
    }
    await expect(designTarget(`#rededaDesign=${encodeURIComponent(path)}`)).resolves.toEqual(expected)
    await expect(designTarget(`#rededaDesign=${encodeURIComponent(path)}&rededaParent=%63ontrol`))
      .resolves.toEqual({ ...expected, controllerId: 'control' })
    await expect(designTarget(`#rededaDesign=${encodeURIComponent(path.replaceAll('/', '\\').toUpperCase())}`))
      .resolves.toMatchObject({ id: expected.id })
  })

  it('derives the execution id from the normalized design id and decoded controller', async () => {
    const path = 'C:/Repos/EDA_Designs/RedEDADesign/123.rpcb'
    await expect(designTarget(`#rededaDesign=${encodeURIComponent(path)}&rededaController=%63ontrol`)).resolves.toEqual({
      id: 'rededa-42bd51b3b3703b3cfa0a6e607c1b89902eeaf922cb4d51f5982d03c3849c03f9',
      controllerId: 'control',
      cwd: 'C:/Repos/EDA_Designs/RedEDADesign',
      filename: '123.rpcb',
    })
  })

  it.each(['', 'a%2Fb', 'a'.repeat(129), 'a&rededaController=b', 'a&rededaParent=b', 'a.rpcb'])('rejects invalid controller %s', async (id) => {
    for (const key of ['rededaController', 'rededaParent']) {
      await expect(designTarget(`#rededaDesign=C%3A%2F123.rpcb&${key}=${id}`)).rejects.toThrow('Invalid RedEDA controller')
    }
  })

  it('keeps a literal percent in a Unicode drive-root filename', async () => {
    await expect(designTarget(`#rededaDesign=${encodeURIComponent('D:/设计%41.rpcb')}`)).resolves.toEqual({
      id: 'rededa-8a4fe89e9040fd2b277597bef3dd6292a116fd22d6d5175bff3c3462d99c34fc',
      cwd: 'D:/',
      filename: '设计%41.rpcb',
    })
  })

  it('rejects non-design fragments and malformed encoded paths', async () => {
    await expect(designTarget('#other=C%3A%2F123.rpcb')).rejects.toThrow('Invalid RedEDA design path')
    await expect(designTarget('#rededaDesign=&rededaController=control')).rejects.toThrow('Invalid RedEDA design path')
    await expect(designTarget('#rededaDesign=..%2F123.rpcb')).rejects.toThrow('Invalid RedEDA design path')
    await expect(designTarget('#rededaDesign=%E0%A4%A')).rejects.toThrow(URIError)
  })
})
