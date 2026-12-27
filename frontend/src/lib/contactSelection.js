// 联系资料只用于当前页面核对，提交上传和关联系统时仅传名单引用。
export const legacyLabels = {
  candidate: '可核对候选',
  missing: '未入册',
  conflict: '资料冲突',
  incomplete: '资料待补全',
}

export function isSelectable(item) {
  return item?.enabled === true && item.selectable === true
    && Number.isSafeInteger(item.id) && item.id > 0 && Boolean(item.version)
    && Boolean(item.name?.trim() && item.email?.trim())
}

export function ownerFromContact(item, enabled = true) {
  return {
    address_book_contact_id: item.id, address_book_version: item.version,
    name: item.name, email: item.email, phone: item.phone, enabled, selectable: isSelectable(item),
  }
}

export function ownerReferences(rows) {
  if (!rows.length) throw new Error('请至少选择一位有效负责人。')
  const ids = new Set()
  return rows.map(({ address_book_contact_id, address_book_version, enabled, selectable }) => {
    if (!Number.isSafeInteger(address_book_contact_id) || address_book_contact_id <= 0
      || typeof address_book_version !== 'string' || !address_book_version || typeof enabled !== 'boolean' || !selectable) {
      throw new Error('存在失效的负责人，请移除后重新选择。')
    }
    if (ids.has(address_book_contact_id)) throw new Error('同一位负责人只能关联一次。')
    ids.add(address_book_contact_id)
    return { address_book_contact_id, address_book_version, enabled }
  })
}

export function checkValidatedContacts(refs, data) {
  const contacts = new Map((data?.items || []).map(item => [item.id, item]))
  const result = refs.map(ref => contacts.get(ref.address_book_contact_id))
  if (result.length !== contacts.size || result.some((item, i) => !isSelectable(item) || item.version !== refs[i].address_book_version)) {
    throw new Error('未能核对所有负责人的当前版本，请刷新名单后重新选择。')
  }
  return result
}

export function invalidOwnerIds(error) {
  const ids = error?.response?.data?.detail?.invalid_ids
  return new Set(Array.isArray(ids) ? ids : [])
}

export function contactSnapshot(data) {
  if (!Array.isArray(data?.items) || !Number.isSafeInteger(data.version) || data.version < 0) {
    throw new Error('负责人资料不完整，请重新加载。')
  }
  return { items: data.items, version: data.version, can_restore: data.can_restore === true }
}
