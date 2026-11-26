import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  authenticateLocalAccount,
  cacheCloudAccount,
  createLocalAccount,
  getLocalAccounts,
  removeLocalStaff,
} from '../src/localAuth.ts'

const values = new Map()
globalThis.localStorage = {
  getItem(key) {
    return values.get(key) ?? null
  },
  setItem(key, value) {
    values.set(key, String(value))
  },
}

beforeEach(() => values.clear())

test('creates a local administrator and authenticates only the matching four-digit PIN', async () => {
  const admin = await createLocalAccount({ displayName: 'Owner', username: 'OWNER', pin: '1234' }, 'admin')
  assert.equal(admin.username, 'owner')
  assert.equal(admin.pinHash.includes('1234'), false)
  assert.equal((await authenticateLocalAccount('owner', '1234'))?.role, 'admin')
  assert.equal(await authenticateLocalAccount('owner', '4321'), null)
  assert.equal(getLocalAccounts().length, 1)
})

test('requires a local administrator before adding staff and rejects duplicate usernames', async () => {
  await assert.rejects(
    createLocalAccount({ displayName: 'Cashier', username: 'cashier', pin: '1234' }, 'staff'),
    /Set up the administrator/,
  )
  await createLocalAccount({ displayName: 'Owner', username: 'owner', pin: '1234' }, 'admin')
  await assert.rejects(
    createLocalAccount({ displayName: 'Another Owner', username: 'OWNER', pin: '0000' }, 'staff'),
    /already in use/,
  )
})

test('removes a staff account without allowing the administrator to be removed', async () => {
  const admin = await createLocalAccount({ displayName: 'Owner', username: 'owner', pin: '1234' }, 'admin')
  const staff = await createLocalAccount({ displayName: 'Cashier', username: 'cashier', pin: '5678' }, 'staff')
  assert.throws(() => removeLocalStaff(admin.id), /cannot be removed/)
  assert.equal(removeLocalStaff(staff.id), true)
  assert.deepEqual(getLocalAccounts().map(({ username }) => username), ['owner'])
})

test('caches a cloud account locally for offline sign-in without storing its PIN', async () => {
  const staff = await cacheCloudAccount({ displayName: 'Cashier', username: 'cashier', pin: '5678' }, 'staff')
  assert.equal(staff.pinHash.includes('5678'), false)
  assert.equal((await authenticateLocalAccount('cashier', '5678'))?.role, 'staff')
  assert.equal(getLocalAccounts().length, 1)
})
