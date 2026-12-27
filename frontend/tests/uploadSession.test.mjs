import test from 'node:test'
import assert from 'node:assert/strict'
import { createUploadMemory, uploadIntent } from '../src/lib/uploadSession.js'

function memory() {
  const entries = new Map()
  const getStorage = () => ({
    getItem: key => entries.get(key),
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  })
  return { entries, getStorage }
}

test('上传记录只持久化本人会话编号，隔离账号并丢弃旧无归属材料', () => {
  const { entries, getStorage } = memory()
  entries.set('handover.pendingUpload.v1', '{"id":"unscoped","fileName":"旧上传.zip"}')
  const first = createUploadMemory('甲', getStorage)
  assert.equal(first.readUploadSession(), null)
  assert.equal(entries.size, 0)
  first.rememberUploadSession({ id: 'partial', fileName: '材料.zip' })
  assert.equal(entries.size, 0)
  first.rememberUploadSession('only-id')
  assert.deepEqual([...entries.values()], ['only-id'])
  const second = createUploadMemory('乙', getStorage)
  assert.equal(second.readUploadSession(), null)
  second.rememberUploadSession('other-id')
  const restored = createUploadMemory('甲', getStorage)
  assert.deepEqual(restored.readUploadSession(), { id: 'only-id' })
  restored.rememberUploadSession('new-id')
  first.forgetUploadSession('only-id')
  restored.forgetUploadSession('only-id')
  assert.deepEqual([...entries.values()], ['new-id', 'other-id'])
  restored.forgetUploadSession('new-id')
  assert.deepEqual([...entries.values()], ['other-id'])
})

test('浏览器拒绝存储时仍可在本页核对上传，非法值不会被请求', () => {
  const { entries, getStorage } = memory()
  entries.set('handover.pendingUpload.v2.admin', '../wrong')
  assert.equal(createUploadMemory('admin', getStorage).readUploadSession(), null)
  const blocked = createUploadMemory('admin', () => { throw new Error('storage disabled') })
  blocked.rememberUploadSession('one')
  assert.deepEqual(blocked.readUploadSession(), { id: 'one' })
  blocked.forgetUploadSession('one')
  assert.equal(blocked.readUploadSession(), null)
})

test('按服务端会话恢复域、原登记和审核方式，不把文件名、人员或本地 ZIP 写回', () => {
  const response = {
    id: 'a', task_type: 'existing_full', system_id: 3, requested_review_domain: 'S-OS', requested_domain: 'S',
    source_review_domain: 'B', material_domain_action: 'switch_domain', source_base_run_id: 9, file_name: '归档.zip', contacts: ['测试'],
  }
  assert.deepEqual(uploadIntent(response), {
    id: 'a', mode: 'full', systemId: 3, systemName: '', domain: 'S-OS', domainAction: 'switch_domain', sourceDomain: 'B', sourceBaseRunId: 9,
  })
  assert.equal(uploadIntent({ task_type: 'recheck' }).mode, 'recheck')
  assert.equal(uploadIntent({ task_type: 'new_full' }).mode, 'new')
  assert.equal(uploadIntent({ task_type: 'unrecognized' }).mode, undefined)
})
