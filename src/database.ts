import { openDB } from 'idb'
import type { CloudChange } from './cloud'

const databasePromise = openDB('bulaluhan-pos', 3, {
  upgrade(database) {
    if (!database.objectStoreNames.contains('products')) database.createObjectStore('products', { keyPath: 'id' })
    if (!database.objectStoreNames.contains('transactions')) database.createObjectStore('transactions', { keyPath: 'id' })
    if (!database.objectStoreNames.contains('pendingChanges')) database.createObjectStore('pendingChanges', { keyPath: 'key' })
  },
})

export async function readRecords<T>(store: 'products' | 'transactions'): Promise<T[]> {
  const database = await databasePromise
  return database.getAll(store) as Promise<T[]>
}

export async function writeRecords<T extends { id: number | string }>(store: 'products' | 'transactions', records: T[]) {
  const database = await databasePromise
  const transaction = database.transaction(store, 'readwrite')
  const objectStore = transaction.objectStore(store)
  await objectStore.clear()
  await Promise.all(records.map((record) => objectStore.put(record)))
  await transaction.done
}

export async function queueCloudChange(change: Omit<CloudChange, 'key'>) {
  const database = await databasePromise
  const key = `${change.store}:${change.id}`
  await database.put('pendingChanges', { ...change, key })
}

export async function readPendingCloudChanges() {
  const database = await databasePromise
  return database.getAll('pendingChanges') as Promise<CloudChange[]>
}

export async function clearPendingCloudChanges(changes: CloudChange[]) {
  const database = await databasePromise
  const transaction = database.transaction('pendingChanges', 'readwrite')
  for (const change of changes) {
    const current = await transaction.store.get(change.key)
    if (JSON.stringify(current) === JSON.stringify(change)) transaction.store.delete(change.key)
  }
  await transaction.done
}