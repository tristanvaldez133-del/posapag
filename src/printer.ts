import { Capacitor } from '@capacitor/core'
import { bytesToBase64, ThermalPrinter, type PrintTarget, type PrinterTransport } from '@devlas/capacitor-thermal-printer'

const printerTargetKey = 'apag.printerTarget'
const legacyBluetoothAddressKey = 'apag.bluetoothPrinterAddress'

export type PrinterDevice = {
  name: string
  target: PrintTarget
  vendorId?: number
  productId?: number
  address?: string
  canPrint?: boolean
  hasPermission?: boolean
}
export type Receipt = {
  id: string
  date: string
  time: string
  cashier: string
  method: string
  total: number
  items: { name: string; quantity: number; price: number }[]
}

export function savedPrinterTarget(): PrintTarget | null {
  try {
    const stored = localStorage.getItem(printerTargetKey)
    if (stored) {
      const target = JSON.parse(stored) as PrintTarget
      if (target.transport === 'usb' && typeof target.vendorId === 'number' && typeof target.productId === 'number') return target
      if (target.transport === 'bluetooth' && target.address) return target
      if (target.transport === 'tcp' && target.host) return target
    }
    const oldAddress = localStorage.getItem(legacyBluetoothAddressKey)
    if (oldAddress) return { transport: 'bluetooth', address: oldAddress }
  } catch {
    return null
  }
  return null
}

export function savePrinterTarget(target: PrintTarget | null) {
  if (target) localStorage.setItem(printerTargetKey, JSON.stringify(target))
  else localStorage.removeItem(printerTargetKey)
  localStorage.removeItem(legacyBluetoothAddressKey)
}

export function androidPrinterAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

function requireAndroidPrinter() {
  if (!androidPrinterAvailable()) throw new Error('Printer access is available in the installed Android app.')
}

export async function listPrinters(transport: Extract<PrinterTransport, 'usb' | 'bluetooth'>) {
  requireAndroidPrinter()
  const { devices } = await ThermalPrinter.list({ transport })
  return devices.flatMap((device): PrinterDevice[] => {
    if (transport === 'usb') {
      if (typeof device.vendorId !== 'number' || typeof device.productId !== 'number') return []
      return [{
        name: device.name || `USB printer ${device.vendorId}:${device.productId}`,
        target: { transport: 'usb', vendorId: device.vendorId, productId: device.productId },
        vendorId: device.vendorId,
        productId: device.productId,
        canPrint: device.canPrint,
        hasPermission: device.hasPermission,
      }]
    }
    if (!device.address) return []
    return [{ name: device.name || 'Bluetooth printer', target: { transport: 'bluetooth', address: device.address }, address: device.address }]
  })
}

export async function requestPrinterPermission(target: PrintTarget) {
  requireAndroidPrinter()
  const { granted } = await ThermalPrinter.requestPermission(target)
  if (!granted) throw new Error('Printer permission was not granted.')
}

function cleanText(value: string) {
  return value
    .replaceAll('₱', 'PHP ')
    .replaceAll('×', 'x')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '?')
}

function receiptBytes(receipt: Receipt, paperWidth: 58 | 80, includeReceipt: boolean, openDrawer: boolean) {
  const bytes: number[] = []
  const ESC = 0x1b
  const GS = 0x1d
  const width = paperWidth === 58 ? 32 : 48
  const line = '-'.repeat(width)
  const write = (value: string) => bytes.push(...new TextEncoder().encode(`${cleanText(value)}\n`))
  const money = (amount: number) => `PHP ${amount.toFixed(2)}`

  bytes.push(ESC, 0x40)
  if (includeReceipt) {
    bytes.push(ESC, 0x61, 0x01, ESC, 0x45, 0x01)
    write('APAG BULALUHAN')
    bytes.push(ESC, 0x45, 0x00)
    write('SALES RECEIPT')
    bytes.push(ESC, 0x61, 0x00)
    write(line)
    write(`Order: ${receipt.id}`)
    write(`${receipt.date} ${receipt.time}`)
    write(`Cashier: ${receipt.cashier}`)
    write(line)
    for (const item of receipt.items) {
      write(`${item.quantity}x ${item.name}`)
      write(money(item.price * item.quantity).padStart(width))
    }
    write(line)
    write(`Payment: ${receipt.method}`)
    bytes.push(ESC, 0x45, 0x01)
    write(`TOTAL  ${money(receipt.total)}`)
    bytes.push(ESC, 0x45, 0x00)
    write('')
    bytes.push(ESC, 0x61, 0x01)
    write('Thank you!')
    bytes.push(ESC, 0x61, 0x00)
  }
  if (includeReceipt) {
    write('')
    write('')
    bytes.push(GS, 0x56, 0x00)
  }
  if (openDrawer) bytes.push(ESC, 0x70, 0x00, 0x19, 0xfa)
  return new Uint8Array(bytes)
}

export async function printReceipt(
  target: PrintTarget,
  receipt: Receipt,
  options: { paperWidth: 58 | 80; includeReceipt: boolean; openDrawer: boolean },
) {
  requireAndroidPrinter()
  if (target.transport === 'usb') await requestPrinterPermission(target)
  await ThermalPrinter.print({
    ...target,
    data: bytesToBase64(receiptBytes(receipt, options.paperWidth, options.includeReceipt, options.openDrawer)),
  })
}

export async function discoverNetworkPrinters(timeoutMs = 7000) {
  requireAndroidPrinter()
  const { devices } = await ThermalPrinter.discover({ transport: 'tcp', timeoutMs })
  return devices.map((device): PrinterDevice => ({
    name: device.name,
    target: { transport: 'tcp', host: device.host, port: device.port },
  }))
}