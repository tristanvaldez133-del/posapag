type CellSelection = { row: number; anchorColumn: number; startColumn: number; endColumn: number }
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowUpRight, Banknote, Beef, CalendarDays, ChartNoAxesCombined, Check,
  ChevronDown, CircleAlert, Clock3, CreditCard, FileText, ImageUp, LayoutGrid,
  Minus, Package, Pencil, Plus, Search, ShoppingBag, Soup, Trash2, Utensils, UsersRound, WalletCards, X,
  Printer, RefreshCw,
} from 'lucide-react'
import { clearPendingCloudChanges, queueCloudChange, readPendingCloudChanges, readRecords, writeRecords } from './database'
import { activatePosLicense, CloudApiError, createCloudStaff, fetchCloudAccounts, readCloudData, readCloudStaff, readStoredPosLicense, removeCloudStaff as deleteCloudStaff, signInToCloud, signOutFromCloud, validatePosLicense, writeCloudChanges } from './cloud'
import { authenticateLocalAccount, cacheCloudAccount, createLocalAccount, getLocalAccounts, publicLocalAccount, removeLocalStaff, type LocalAccount, type LocalAccountInput, type LocalAccountRole } from './localAuth'
import { androidPrinterAvailable, discoverNetworkPrinters, listPrinters, printReceipt, requestPrinterPermission, savePrinterTarget, savedPrinterTarget, type PrinterDevice, type Receipt } from './printer'
import type { PrintTarget } from '@devlas/capacitor-thermal-printer'
import './App.css'

type Category = 'Main Course' | 'Silog Meals' | 'Rice' | 'Drinks' | 'Extras' | 'Beer'
type View = 'POS' | 'Analytics' | 'Manage Products' | 'Inventory' | 'Transactions' | 'Staff'
type UserRole = LocalAccountRole
type AuthUser = Omit<LocalAccount, 'pinHash'>
type StaffAccount = AuthUser
type LoginAccount = { username: string }
type LicenseState = 'checking' | 'activation' | 'active' | 'expired'
type Product = { id: number; name: string; price: number; cost: number; category: Category; emoji: string; image?: string; available: boolean }
type NewProductDetails = Pick<Product, 'name' | 'category' | 'price' | 'cost'> & { image?: string }
type CartLine = { product: Product; quantity: number }
type Transaction = { id: string; date: string; time: string; items: string; itemDetails?: string[]; cashier: string; total: number; method: string; status: string }
type Expense = { id: string; date: string; category: string; description: string; amount: number }
type SyncStatus = 'offline' | 'syncing' | 'synced' | 'error'

function loadInitialLocalAuth() {
  try {
    return { accounts: getLocalAccounts(), error: '' }
  } catch (error) {
    return { accounts: [], error: error instanceof Error ? error.message : 'Could not read local account data.' }
  }
}

const initialProducts: Product[] = [
  { id: 1, name: 'Classic Bulalo', price: 120, cost: 72, category: 'Main Course', emoji: '🍲', available: true },
  { id: 2, name: 'Special Bulalo', price: 180, cost: 108, category: 'Main Course', emoji: '🥘', available: true },
  { id: 3, name: 'Beef Pares', price: 105, cost: 58, category: 'Silog Meals', emoji: '🍛', available: true },
  { id: 4, name: 'Pork Sisig', price: 135, cost: 76, category: 'Silog Meals', emoji: '🍳', available: true },
  { id: 5, name: 'Fried Chicken', price: 95, cost: 54, category: 'Silog Meals', emoji: '🍗', available: true },
  { id: 6, name: 'Steamed Rice', price: 25, cost: 10, category: 'Rice', emoji: '🍚', available: true },
  { id: 7, name: 'Garlic Rice', price: 35, cost: 14, category: 'Rice', emoji: '🍚', available: true },
  { id: 8, name: 'Soft Drink', price: 30, cost: 18, category: 'Drinks', emoji: '🥤', available: true },
  { id: 9, name: 'Bottled Water', price: 20, cost: 8, category: 'Drinks', emoji: '🧊', available: true },
  { id: 10, name: 'Fried Egg', price: 20, cost: 9, category: 'Extras', emoji: '🍳', available: true },
  { id: 11, name: 'Extra Meat', price: 50, cost: 31, category: 'Extras', emoji: '🥩', available: true },
  { id: 12, name: 'Extra Soup', price: 25, cost: 8, category: 'Extras', emoji: '🥣', available: true },
]
function loadLegacyRecords<T>(key: string, fallback: T[]): T[] {
  try {
    const stored = localStorage.getItem(key)
    if (stored) {
      const parsed: unknown = JSON.parse(stored)
      if (Array.isArray(parsed)) return parsed as T[]
    }
  } catch {
    return fallback
  }
  return fallback
}
const localDateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const expenseCategories = ['Rent', 'Utilities', 'Payroll', 'Supplies', 'Transport', 'Other']
function loadExpenses(): Expense[] {
  try {
    const stored = localStorage.getItem('apag.expenses')
    if (!stored) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is Expense => typeof entry === 'object' && entry !== null && 'id' in entry && typeof entry.id === 'string' && 'date' in entry && typeof entry.date === 'string' && 'category' in entry && typeof entry.category === 'string' && 'description' in entry && typeof entry.description === 'string' && 'amount' in entry && typeof entry.amount === 'number' && Number.isFinite(entry.amount))
  } catch {
    return []
  }
}
const defaultCashier = 'Maria Santos'
function normalizeTransactions(records: Transaction[]): Transaction[] {
  return records.map((record) => ({
    ...record,
    date: typeof record.date === 'string' ? record.date : localDateKey(),
    itemDetails: Array.isArray(record.itemDetails) ? record.itemDetails : undefined,
    cashier: typeof record.cashier === 'string' && record.cashier ? record.cashier : defaultCashier,
  }))
}
const initialTransactions: Transaction[] = [
  { id: 'ORD-1042', date: localDateKey(), time: '11:42 AM', items: '2 items', itemDetails: ['Classic Bulalo × 2'], cashier: defaultCashier, total: 240, method: 'Cash', status: 'Paid' },
  { id: 'ORD-1041', date: localDateKey(), time: '11:36 AM', items: '4 items', itemDetails: ['Classic Bulalo × 1', 'Steamed Rice × 1', 'Soft Drink × 2'], cashier: defaultCashier, total: 205, method: 'GCash', status: 'Paid' },
  { id: 'ORD-1040', date: localDateKey(), time: '11:28 AM', items: '3 items', itemDetails: ['Special Bulalo × 1', 'Classic Bulalo × 1', 'Soft Drink × 1'], cashier: defaultCashier, total: 330, method: 'Cash', status: 'Paid' },
  { id: 'ORD-1039', date: localDateKey(), time: '11:16 AM', items: '2 items', itemDetails: ['Classic Bulalo × 1', 'Garlic Rice × 1'], cashier: defaultCashier, total: 155, method: 'Card', status: 'Paid' },
]
type Ingredient = { id: string; name: string; category: string; quantity: number; unit: string; emoji: string; used: number }
type CellMerge = { row: number; startColumn: number; endColumn: number }
type InventorySheet = { id: string; name: string; cells: string[][]; columnWidths: number[]; columnCount: number; mergedCells: CellMerge[] }
type InventoryWorkbook = { id: string; name: string; sheets: InventorySheet[]; activeSheetId: string }
function hasInventoryContent(item: Partial<Ingredient>) {
  return Boolean(item.name || item.category || item.unit || item.quantity || item.used)
}
const demoInventoryItemIds = new Set(['beef-shank', 'soup-bones', 'cabbage', 'pechay', 'red-onion', 'jasmine-rice', 'soft-drinks'])
const initialInventorySheets: InventorySheet[] = [{ id: 'sheet-1', name: 'Sheet1', cells: [], columnWidths: [], columnCount: 26, mergedCells: [] }]
function loadInventorySheets(): InventorySheet[] {
  try {
    const stored = localStorage.getItem('apag.inventorySheets')
    if (stored) {
      const parsed: unknown = JSON.parse(stored)
      if (Array.isArray(parsed)) {
        const sheets = parsed.filter((sheet): sheet is Record<string, unknown> & { id: string; name: string } => typeof sheet === 'object' && sheet !== null && 'id' in sheet && typeof sheet.id === 'string' && 'name' in sheet && typeof sheet.name === 'string')
        if (sheets.length) {
          return sheets.map((sheet) => {
            const cells = Array.isArray(sheet.cells)
              ? sheet.cells.filter((row): row is unknown[] => Array.isArray(row)).map((row) => row.map((value) => String(value ?? '')))
              : Array.isArray(sheet.items)
                ? sheet.items.flatMap((value) => {
                  if (typeof value !== 'object' || value === null) return []
                  const item = value as Partial<Ingredient>
                  if (typeof item.id !== 'string' || demoInventoryItemIds.has(item.id) || !hasInventoryContent(item)) return []
                  return [[item.name ?? '', item.category ?? '', item.quantity === undefined ? '' : String(item.quantity), item.unit ?? '', item.used === undefined ? '' : String(item.used)]]
                })
                : []
            return {
              id: sheet.id,
              name: sheet.id === 'main-inventory' && sheet.name === 'Main Inventory' ? 'Sheet1' : sheet.name,
              cells,
              columnWidths: Array.isArray(sheet.columnWidths) ? sheet.columnWidths.map((width) => typeof width === 'number' && Number.isFinite(width) ? Math.max(56, width) : 100) : [],
              columnCount: Math.max(26, typeof sheet.columnCount === 'number' ? sheet.columnCount : 0, cells.reduce((count, row) => Math.max(count, row.length), 0)),
              mergedCells: Array.isArray(sheet.mergedCells) ? sheet.mergedCells.filter((merge): merge is CellMerge => typeof merge === 'object' && merge !== null && 'row' in merge && typeof merge.row === 'number' && 'startColumn' in merge && typeof merge.startColumn === 'number' && 'endColumn' in merge && typeof merge.endColumn === 'number' && merge.endColumn > merge.startColumn) : [],
            }
          })
        }
      }
    }
  } catch {
    return initialInventorySheets
  }
  return initialInventorySheets
}
function loadActiveInventorySheet(sheets: InventorySheet[]) {
  try {
    const stored = localStorage.getItem('apag.activeInventorySheet')
    return stored && sheets.some((sheet) => sheet.id === stored) ? stored : sheets[0].id
  } catch {
    return sheets[0].id
  }
}
function loadInventoryWorkbooks(): InventoryWorkbook[] {
  try {
    const stored = localStorage.getItem('apag.inventoryWorkbooks')
    if (stored !== null) {
      const parsed: unknown = JSON.parse(stored)
      if (Array.isArray(parsed)) {
        return parsed.flatMap((value): InventoryWorkbook[] => {
          if (typeof value !== 'object' || value === null) return []
          const workbook = value as Partial<InventoryWorkbook>
          if (typeof workbook.id !== 'string' || typeof workbook.name !== 'string' || !Array.isArray(workbook.sheets)) return []
          const sheets = workbook.sheets.flatMap((entry): InventorySheet[] => {
            if (typeof entry !== 'object' || entry === null) return []
            const sheet = entry as Partial<InventorySheet>
            if (typeof sheet.id !== 'string' || typeof sheet.name !== 'string') return []
            const cells = Array.isArray(sheet.cells) ? sheet.cells.filter(Array.isArray).map((row) => row.map((cell) => String(cell ?? ''))) : []
            const columnWidths = Array.isArray(sheet.columnWidths) ? sheet.columnWidths.map((width) => typeof width === 'number' && Number.isFinite(width) ? Math.max(56, width) : 100) : []
            const columnCount = Math.max(26, typeof sheet.columnCount === 'number' ? sheet.columnCount : 0, cells.reduce((count, row) => Math.max(count, row.length), 0))
            const mergedCells = Array.isArray(sheet.mergedCells) ? sheet.mergedCells.filter((merge): merge is CellMerge => typeof merge === 'object' && merge !== null && 'row' in merge && typeof merge.row === 'number' && 'startColumn' in merge && typeof merge.startColumn === 'number' && 'endColumn' in merge && typeof merge.endColumn === 'number' && merge.endColumn > merge.startColumn) : []
            return [{ id: sheet.id, name: sheet.name, cells, columnWidths, columnCount, mergedCells }]
          })
          if (!sheets.length) return []
          const activeSheetId = typeof workbook.activeSheetId === 'string' && sheets.some((sheet) => sheet.id === workbook.activeSheetId) ? workbook.activeSheetId : sheets[0].id
          return [{ id: workbook.id, name: workbook.name, sheets, activeSheetId }]
        })
      }
    }
  } catch {
    return []
  }
  const sheets = loadInventorySheets()
  return [{ id: 'inventory-workbook', name: 'Inventory', sheets, activeSheetId: loadActiveInventorySheet(sheets) }]
}

const cashflowSalesBaseHeaders = ['date', 'month', 'product', 'category', 'price', 'quantity', 'total', 'time']
const paymentMethodCashflowHeaders = [...cashflowSalesBaseHeaders, 'payment method']
const cashflowSalesHeaders = [...paymentMethodCashflowHeaders, 'cashier']
const legacyCashflowSalesHeaders = cashflowSalesBaseHeaders
function appendSaleToCashflow(order: Transaction, lines: CartLine[]) {
  try {
    const workbooks = loadInventoryWorkbooks()
    let workbookIndex = workbooks.findIndex((workbook) => workbook.name.trim().toLowerCase() === 'apag cashflow')
    if (workbookIndex < 0) {
      const sheet: InventorySheet = { id: crypto.randomUUID(), name: 'sales', cells: [cashflowSalesHeaders], columnWidths: [], columnCount: cashflowSalesHeaders.length, mergedCells: [] }
      workbooks.push({ id: crypto.randomUUID(), name: 'APAG CASHFLOW', sheets: [sheet], activeSheetId: sheet.id })
      workbookIndex = workbooks.length - 1
    }

    const workbook = workbooks[workbookIndex]
    let sheetIndex = workbook.sheets.findIndex((sheet) => sheet.name.trim().toLowerCase() === 'sales')
    if (sheetIndex < 0) {
      const sheet: InventorySheet = { id: crypto.randomUUID(), name: 'sales', cells: [cashflowSalesHeaders], columnWidths: [], columnCount: cashflowSalesHeaders.length, mergedCells: [] }
      workbook.sheets.push(sheet)
      sheetIndex = workbook.sheets.length - 1
    }

    const sheet = workbook.sheets[sheetIndex]
    const cells = sheet.cells.map((row) => [...row])
    const firstRowIsBlank = !cells.length || cells[0].every((cell) => !String(cell).trim())
    const matchesHeaders = (headers: string[]) => cells.length > 0 &&
      cells[0].length === headers.length &&
      headers.every((header, index) => String(cells[0][index] ?? '').trim().toLowerCase() === header)
    const hasLegacyHeader = matchesHeaders(legacyCashflowSalesHeaders)
    const hasPaymentMethodHeader = matchesHeaders(paymentMethodCashflowHeaders)
    const hasCurrentHeader = matchesHeaders(cashflowSalesHeaders)
    if (firstRowIsBlank) cells[0] = [...cashflowSalesHeaders]
    else if (hasLegacyHeader) {
      cells[0] = [...legacyCashflowSalesHeaders, 'payment method', 'cashier']
      for (const row of cells.slice(1)) {
        row[legacyCashflowSalesHeaders.length] = row[legacyCashflowSalesHeaders.length] ?? ''
        row[legacyCashflowSalesHeaders.length + 1] = row[legacyCashflowSalesHeaders.length + 1] ?? ''
      }
    } else if (hasPaymentMethodHeader) {
      cells[0] = [...paymentMethodCashflowHeaders, 'cashier']
      for (const row of cells.slice(1)) row[paymentMethodCashflowHeaders.length] = row[paymentMethodCashflowHeaders.length] ?? ''
    } else if (!hasCurrentHeader) cells.unshift([...cashflowSalesHeaders])
    const paymentMethodIndex = cells[0].findIndex((header) => String(header).trim().toLowerCase() === 'payment method')
    if (paymentMethodIndex < 0) {
      cells[0].push('payment method')
      for (const row of cells.slice(1)) row.push('')
    }
    const resolvedPaymentMethodIndex = cells[0].findIndex((header) => String(header).trim().toLowerCase() === 'payment method')
    const resolvedCashierIndex = cells[0].findIndex((header) => String(header).trim().toLowerCase() === 'cashier')

    const [year, month, day] = order.date.split('-').map(Number)
    const dateLabel = `${month}/${day}/${String(year).slice(-2)}`
    const grouped = new Map<string, CartLine>()
    for (const line of lines) {
      const key = `${line.product.name.trim().toLowerCase()}|${line.product.category}|${line.product.price}`
      const existing = grouped.get(key)
      grouped.set(key, { ...line, quantity: (existing?.quantity ?? 0) + line.quantity })
    }
    for (const { product, quantity } of grouped.values()) {
      const row = [dateLabel, String(month), product.name, product.category, String(product.price), String(quantity), String(product.price * quantity), order.time]
      row[resolvedPaymentMethodIndex] = order.method
      row[resolvedCashierIndex] = order.cashier
      cells.push(row)
    }

    workbook.sheets[sheetIndex] = { ...sheet, cells, columnCount: Math.max(sheet.columnCount, cells[0].length) }
    localStorage.setItem('apag.inventoryWorkbooks', JSON.stringify(workbooks))
  } catch (error) {
    console.error('Could not append sale to APAG CASHFLOW', error)
  }
}

function spreadsheetColumnName(index: number) {
  let name = ''
  let number = index + 1
  while (number > 0) {
    const remainder = (number - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    number = Math.floor((number - 1) / 26)
  }
  return name
}
const categories = ['All', 'Main Course', 'Silog Meals', 'Rice', 'Drinks', 'Extras', 'Beer'] as const
const menuItemsBeforeScroll = 24
function normalizeProductCategories(records: Product[]): Product[] {
  return records.map((product): Product => {
    const category = String(product.category)
    if (category === 'Bulalo') return { ...product, category: 'Main Course' }
    if (category === 'Ulam') return { ...product, category: 'Silog Meals' }
    return product
  })
}
const navItems: { label: View; icon: typeof LayoutGrid }[] = [
  { label: 'POS', icon: LayoutGrid },
  { label: 'Analytics', icon: ChartNoAxesCombined },
  { label: 'Manage Products', icon: Utensils },
  { label: 'Inventory', icon: Package },
  { label: 'Transactions', icon: FileText },
  { label: 'Staff', icon: UsersRound },
]
const currency = (amount: number) => `₱${amount.toLocaleString('en-PH')}`
function App() {
  const [initialLocalAuth] = useState(loadInitialLocalAuth)
  const [licenseState, setLicenseState] = useState<LicenseState>(() =>
    !import.meta.env.PROD ? 'active' : readStoredPosLicense() ? 'checking' : 'activation',
  )
  const [licenseError, setLicenseError] = useState('')
  const [licenseExpiresAt, setLicenseExpiresAt] = useState('')
  const [view, setView] = useState<View>('POS')
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [authError, setAuthError] = useState(initialLocalAuth.error)
  const [localAccounts, setLocalAccounts] = useState<LocalAccount[]>(initialLocalAuth.accounts)
  const [products, setProducts] = useState<Product[]>(initialProducts)
  const [cart, setCart] = useState<CartLine[]>([])
  const [mobileOrderExpanded, setMobileOrderExpanded] = useState(false)
  const [activeCategory, setActiveCategory] = useState<(typeof categories)[number]>('All')
  const [search, setSearch] = useState('')
  const [cashReceived, setCashReceived] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'E-wallet' | 'Card'>('Cash')
  const [isSavingSale, setIsSavingSale] = useState(false)
  const [transactions, setTransactions] = useState<Transaction[]>(initialTransactions)
  const [selectedDate, setSelectedDate] = useState(localDateKey())
  const [analyticsPeriod, setAnalyticsPeriod] = useState<'Daily' | 'Monthly' | 'Yearly'>('Daily')
  const [notice, setNotice] = useState('')
  const [databaseReady, setDatabaseReady] = useState(false)
  const [databaseError, setDatabaseError] = useState('')
  const [cloudAccounts, setCloudAccounts] = useState<LoginAccount[]>([])
  const [cloudAccountsLoaded, setCloudAccountsLoaded] = useState(false)
  const [cloudStaff, setCloudStaff] = useState<StaffAccount[]>([])
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('offline')
  const [isCloudAuthenticated, setIsCloudAuthenticated] = useState(false)
  const [printerDialogOpen, setPrinterDialogOpen] = useState(false)
  const [printerTarget, setPrinterTarget] = useState<PrintTarget | null>(savedPrinterTarget)
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(() => localStorage.getItem('apag.autoPrintReceipt') === 'true')
  const [autoOpenCashDrawer, setAutoOpenCashDrawer] = useState(() => localStorage.getItem('apag.autoOpenCashDrawer') === 'true')
  const [paperWidth, setPaperWidth] = useState<58 | 80>(() => localStorage.getItem('apag.receiptPaperWidth') === '58' ? 58 : 80)
  const productGridRef = useRef<HTMLDivElement>(null)
  const productsWrite = useRef<Promise<void>>(Promise.resolve())
  const transactionsWrite = useRef<Promise<void>>(Promise.resolve())
  const cloudAuthenticated = useRef(false)
  const syncInProgress = useRef(false)
  const syncTimer = useRef<number | null>(null)

  useEffect(() => {
    if (!import.meta.env.PROD) return
    let active = true
    const storedLicense = readStoredPosLicense()
    if (!storedLicense) return () => { active = false }

    void validatePosLicense()
      .then((license) => {
        if (!active) return
        setLicenseExpiresAt(license.expiresAt)
        setLicenseError('')
        setLicenseState('active')
      })
      .catch((error: unknown) => {
        if (!active) return
        if (error instanceof CloudApiError && error.licenseRequired) {
          setLicenseState('activation')
          setLicenseError(error.message)
          return
        }
        const expiresAt = new Date(storedLicense.expiresAt)
        setLicenseExpiresAt(storedLicense.expiresAt)
        const alreadyBlocked = localStorage.getItem('apag.posLicense.blocked') === 'expired'
        if (alreadyBlocked || !Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date() ||
          (error instanceof CloudApiError && error.expired)) {
          localStorage.setItem('apag.posLicense.blocked', 'expired')
          setLicenseState('expired')
          setLicenseError(error instanceof Error ? error.message : 'This POS license has expired.')
        } else {
          setLicenseState('active')
        }
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!import.meta.env.PROD) return
    if (licenseState !== 'active') return
    const expiresAt = new Date(licenseExpiresAt).getTime()
    const expiryTimer = Number.isFinite(expiresAt)
      ? window.setTimeout(() => {
        localStorage.setItem('apag.posLicense.blocked', 'expired')
        setLicenseState('expired')
      }, Math.max(0, expiresAt - Date.now()))
      : null
    let checking = false
    const check = () => {
      if (checking) return
      checking = true
      void validatePosLicense()
        .then((license) => {
          setLicenseExpiresAt(license.expiresAt)
          setLicenseError('')
          setLicenseState('active')
        })
        .catch((error: unknown) => {
          if (error instanceof CloudApiError && (error.expired || error.licenseRequired)) {
            setLicenseError(error.message)
            setLicenseState(error.expired ? 'expired' : 'activation')
          }
        })
        .finally(() => { checking = false })
    }
    const interval = window.setInterval(check, 30_000)
    window.addEventListener('online', check)
    return () => {
      if (expiryTimer !== null) window.clearTimeout(expiryTimer)
      window.clearInterval(interval)
      window.removeEventListener('online', check)
    }
  }, [licenseState, licenseExpiresAt])

  useEffect(() => {
    const handleLicenseBlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ expired?: boolean; licenseRequired?: boolean }>).detail
      setLicenseError(detail.expired ? 'This POS license has expired. Contact your administrator.' : 'Activate this POS with a valid license code.')
      setLicenseState(detail.expired ? 'expired' : 'activation')
    }
    window.addEventListener('apag:license-blocked', handleLicenseBlocked)
    return () => window.removeEventListener('apag:license-blocked', handleLicenseBlocked)
  }, [])

  useEffect(() => {
    if (licenseState !== 'active') return
    let active = true
    void fetchCloudAccounts()
      .then((accounts) => { if (active) setCloudAccounts(accounts) })
      .catch((error: unknown) => {
        if (error instanceof CloudApiError && error.status !== 0 && error.status !== 503) {
          console.error('Could not load cloud usernames', error)
        }
      })
      .finally(() => { if (active) setCloudAccountsLoaded(true) })
    return () => { active = false }
  }, [licenseState])

  useEffect(() => {
    if (!authUser || !isCloudAuthenticated || authUser.role !== 'admin') return
    let active = true
    void readCloudStaff()
      .then((staff) => { if (active) setCloudStaff(staff) })
      .catch((error: unknown) => console.error('Could not load cloud staff accounts', error))
    return () => { active = false }
  }, [authUser, isCloudAuthenticated])

  const subtotal = cart.reduce((sum, line) => sum + line.product.price * line.quantity, 0)
  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0)
  const received = Number(cashReceived) || 0
  const cashReceivedIsEntered = cashReceived.trim() !== ''
  const cashPaymentIsShort = paymentMethod === 'Cash' && cashReceivedIsEntered && received < subtotal
  const change = Math.max(0, received - subtotal)

  const synchronizeCloudData = useCallback(async (localProducts: Product[], localTransactions: Transaction[], role: UserRole) => {
    let remote = await readCloudData<Product, Transaction>()
    if (localStorage.getItem('apag.cloud.initialSync') !== 'true') {
      const remoteProducts = new Map(remote.products.map((record) => [record.id, record]))
      const remoteTransactions = new Map(remote.transactions.map((record) => [record.id, record]))
      const initialProductById = new Map(initialProducts.map((product) => [product.id, product]))
      const initialTransactionIds = new Set(initialTransactions.map((transaction) => transaction.id))
      const productsToUpload = role === 'admin' ? localProducts.filter((product) => {
        const seededProduct = initialProductById.get(product.id)
        const isUnchangedSeed = seededProduct && JSON.stringify(product) === JSON.stringify(seededProduct)
        if (remote.products.length && isUnchangedSeed) return false
        return JSON.stringify(remoteProducts.get(product.id)) !== JSON.stringify(product)
      }) : []
      const transactionsToUpload = localTransactions.filter((transaction) =>
        !initialTransactionIds.has(transaction.id) &&
        JSON.stringify(remoteTransactions.get(transaction.id)) !== JSON.stringify(transaction),
      )
      for (const product of productsToUpload) {
        await queueCloudChange({ store: 'products', type: 'put', id: product.id, record: product })
      }
      for (const transaction of transactionsToUpload) {
        await queueCloudChange({ store: 'transactions', type: 'put', id: transaction.id, record: transaction })
      }
    }

    while (true) {
      const pending = await readPendingCloudChanges()
      const sendable = role === 'admin' ? pending : pending.filter((change) => change.store === 'transactions')
      if (!sendable.length) break
      const batch = sendable.slice(0, 500)
      const result = await writeCloudChanges(batch)
      if (result.accepted !== batch.length) throw new Error('The server did not accept all pending changes.')
      await clearPendingCloudChanges(batch)
    }

    remote = await readCloudData<Product, Transaction>()
    const pending = await readPendingCloudChanges()
    const productsToKeep = new Map(remote.products.map((product) => [product.id, product]))
    if (role === 'staff') {
      for (const change of pending) {
        if (change.store !== 'products') continue
        if (change.type === 'delete') productsToKeep.delete(Number(change.id))
        else if (change.record) productsToKeep.set(Number(change.id), change.record as Product)
      }
    } else {
      localStorage.setItem('apag.cloud.initialSync', 'true')
    }
    const productsForDevice = [...productsToKeep.values()]
    await Promise.all([
      writeRecords('products', productsForDevice),
      writeRecords('transactions', remote.transactions),
    ])
    return { ...remote, products: productsForDevice }
  }, [])

  const syncLocalDatabase = useCallback(async () => {
    const role = authUser?.role
    if (!cloudAuthenticated.current || syncInProgress.current || !databaseReady || !role) return
    syncInProgress.current = true
    setSyncStatus('syncing')
    try {
      const [localProducts, localTransactions] = await Promise.all([
        readRecords<Product>('products'),
        readRecords<Transaction>('transactions'),
      ])
      const synced = await synchronizeCloudData(localProducts, localTransactions, role)
      setProducts(normalizeProductCategories(synced.products))
      setTransactions(normalizeTransactions(synced.transactions))
      setSyncStatus('synced')
    } catch (error) {
      console.error('Cloud sync failed; local data remains available', error)
      setSyncStatus('error')
    } finally {
      syncInProgress.current = false
    }
  }, [authUser, databaseReady, synchronizeCloudData])

  const scheduleCloudSync = useCallback(() => {
    if (!cloudAuthenticated.current) return
    if (syncTimer.current !== null) window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => { void syncLocalDatabase() }, 800)
  }, [syncLocalDatabase])

  useEffect(() => {
    localStorage.setItem('apag.autoPrintReceipt', String(autoPrintReceipt))
  }, [autoPrintReceipt])

  useEffect(() => {
    localStorage.setItem('apag.autoOpenCashDrawer', String(autoOpenCashDrawer))
  }, [autoOpenCashDrawer])

  useEffect(() => {
    localStorage.setItem('apag.receiptPaperWidth', String(paperWidth))
  }, [paperWidth])

  useEffect(() => {
    if (!authUser) return
    const userRole = authUser.role
    let active = true
    async function initializeDatabase() {
      try {
        const [storedProducts, storedTransactions] = await Promise.all([
          readRecords<Product>('products'),
          readRecords<Transaction>('transactions'),
        ])
        let productsToUse = normalizeProductCategories(storedProducts.length ? storedProducts : loadLegacyRecords('bulaluhan.products', initialProducts))
        let transactionsToUse = normalizeTransactions(storedTransactions.length ? storedTransactions : loadLegacyRecords('bulaluhan.transactions', initialTransactions))
        await Promise.all([
          JSON.stringify(storedProducts) === JSON.stringify(productsToUse) ? Promise.resolve() : writeRecords('products', productsToUse),
          storedTransactions.length ? Promise.resolve() : writeRecords('transactions', transactionsToUse),
        ])
        if (isCloudAuthenticated) {
          setSyncStatus('syncing')
          try {
            const synced = await synchronizeCloudData(productsToUse, transactionsToUse, userRole)
            productsToUse = normalizeProductCategories(synced.products)
            transactionsToUse = normalizeTransactions(synced.transactions)
            setSyncStatus('synced')
          } catch (error) {
            console.error('Cloud sync failed; local data remains available', error)
            setSyncStatus('error')
          }
        } else {
          setSyncStatus('offline')
        }
        if (!active) return
        setProducts(productsToUse)
        setTransactions(transactionsToUse)
        setDatabaseError('')
        setDatabaseReady(true)
      } catch (error) {
        console.error('Could not open the offline database', error)
        if (active) setDatabaseError('Could not open offline storage. Reload the page and try again.')
      }
    }
    void initializeDatabase()
    return () => { active = false }
  }, [authUser, isCloudAuthenticated, synchronizeCloudData])

  useEffect(() => {
    if (!authUser || !databaseReady) return
    transactionsWrite.current = writeRecords('transactions', transactions).catch((error) => console.error('Could not save transaction history to the offline database', error))
  }, [authUser, databaseReady, transactions])

  useEffect(() => {
    if (!authUser || !databaseReady) return
    productsWrite.current = writeRecords('products', products).catch((error) => console.error('Could not save products to the offline database', error))
  }, [authUser, databaseReady, products])

  useEffect(() => {
    if (!authUser || !databaseReady || !cloudAuthenticated.current) return
    const interval = window.setInterval(() => { void syncLocalDatabase() }, 30_000)
    window.addEventListener('online', scheduleCloudSync)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('online', scheduleCloudSync)
    }
  }, [authUser, databaseReady, scheduleCloudSync, syncLocalDatabase])

  const visibleProducts = products.filter((product) =>
    product.available &&
    (activeCategory === 'All' || product.category === activeCategory) &&
    product.name.toLowerCase().includes(search.trim().toLowerCase()),
  )

  useEffect(() => {
    const grid = productGridRef.current
    if (view !== 'POS' || !grid || visibleProducts.length <= menuItemsBeforeScroll) return

    const updateGridScrollArea = () => {
      if (window.innerWidth <= 640) return
      grid.style.removeProperty('--menu-visible-height')
      const style = getComputedStyle(grid)
      const columnCount = style.gridTemplateColumns.split(' ').length
      const rowCount = Math.ceil(menuItemsBeforeScroll / columnCount)
      const paddingHeight = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      const rowGap = parseFloat(style.rowGap)
      const availableHeight = Math.max(0, grid.clientHeight - paddingHeight - rowGap * (rowCount - 1))
      const rowHeight = Math.min(160, availableHeight / rowCount)
      const visibleHeight = paddingHeight + rowHeight * rowCount + rowGap * (rowCount - 1)
      grid.style.setProperty('--menu-row-height', `${rowHeight}px`)
      grid.style.setProperty('--menu-visible-height', `${visibleHeight}px`)
    }

    updateGridScrollArea()
    window.addEventListener('resize', updateGridScrollArea)
    return () => {
      window.removeEventListener('resize', updateGridScrollArea)
      grid.style.removeProperty('--menu-row-height')
      grid.style.removeProperty('--menu-visible-height')
    }
  }, [view, visibleProducts.length])

  function updateQuantity(product: Product, delta: number) {
    setCart((current) => {
      const found = current.find((line) => line.product.id === product.id)
      if (!found && delta > 0) return [...current, { product, quantity: 1 }]
      return current
        .map((line) => line.product.id === product.id ? { ...line, quantity: line.quantity + delta } : line)
        .filter((line) => line.quantity > 0)
    })
  }

  async function completePayment() {
    if (isSavingSale || !cart.length || cashPaymentIsShort) return
    setIsSavingSale(true)
    const nextNumber = 1043 + transactions.length - initialTransactions.length
    const order: Transaction = {
      id: `ORD-${nextNumber}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      date: localDateKey(),
      time: new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }),
      items: `${itemCount} ${itemCount === 1 ? 'item' : 'items'}`,
      itemDetails: cart.map(({ product, quantity }) => `${product.name} × ${quantity}`),
      cashier: authUser?.displayName ?? defaultCashier,
      total: subtotal,
      method: paymentMethod,
      status: 'Paid',
    }
    const receipt: Receipt = {
      id: order.id,
      date: order.date,
      time: order.time,
      cashier: order.cashier,
      method: order.method,
      total: order.total,
      items: cart.map(({ product, quantity }) => ({ name: product.name, quantity, price: product.price })),
    }
    try {
      await transactionsWrite.current.catch(() => {})
      const nextTransactions = [order, ...transactions]
      const saleWrite = writeRecords('transactions', nextTransactions)
      transactionsWrite.current = saleWrite
      await saleWrite
      void queueCloudChange({ store: 'transactions', type: 'put', id: order.id, record: order })
        .then(scheduleCloudSync)
        .catch((error: unknown) => console.error('Could not queue sale for cloud sync', error))
      appendSaleToCashflow(order, cart)
      setTransactions(nextTransactions)
      setCart([])
      setCashReceived('')
      setPaymentMethod('Cash')
      setMobileOrderExpanded(false)
      const openDrawer = autoOpenCashDrawer && order.method === 'Cash'
      if (printerTarget && (autoPrintReceipt || openDrawer)) {
        void printReceipt(printerTarget, receipt, { paperWidth, includeReceipt: autoPrintReceipt, openDrawer })
          .then(() => showNotice(`${order.id} paid${autoPrintReceipt ? '; receipt printed' : '; drawer opened'}`))
          .catch((error: unknown) => showNotice(`${order.id} paid; print failed: ${error instanceof Error ? error.message : 'check printer'}`))
      } else {
        showNotice(`${order.id} paid successfully`)
      }
    } catch (error) {
      transactionsWrite.current = Promise.resolve()
      console.error('Could not save sale locally', error)
      showNotice(`${order.id} was not saved. Keep the order open and retry.`)
    } finally {
      setIsSavingSale(false)
    }
  }

  function updateProduct(id: number, field: keyof Product, value: string | number | boolean) {
    if (authUser?.role !== 'admin') return
    const updatedProduct = products.find((product) => product.id === id)
    if (updatedProduct) {
      const record = { ...updatedProduct, [field]: value } as Product
      void queueCloudChange({ store: 'products', type: 'put', id, record })
        .then(scheduleCloudSync)
        .catch((error: unknown) => console.error('Could not queue product update for cloud sync', error))
    }
    setProducts((current) => current.map((product) => product.id === id ? { ...product, [field]: value } : product))
    setCart((current) => current.map((line) => line.product.id === id
      ? { ...line, product: { ...line.product, [field]: value } as Product }
      : line))
  }

  function addProduct(details: NewProductDetails) {
    if (authUser?.role !== 'admin') return
    const product: Product = {
      id: Math.max(...products.map((item) => item.id), 0) + 1,
      ...details, emoji: '🍽️', available: true,
    }
    void queueCloudChange({ store: 'products', type: 'put', id: product.id, record: product })
      .then(scheduleCloudSync)
      .catch((error: unknown) => console.error('Could not queue product for cloud sync', error))
    setProducts((current) => [product, ...current])
    showNotice(`${product.name} added to menu`)
  }

  function removeProduct(product: Product) {
    if (authUser?.role !== 'admin') return
    const isInCurrentOrder = cart.some((line) => line.product.id === product.id)
    const message = isInCurrentOrder
      ? `Remove ${product.name} from the menu and the current order?`
      : `Remove ${product.name} from the menu?`
    if (!window.confirm(message)) return

    void queueCloudChange({ store: 'products', type: 'delete', id: product.id })
      .then(scheduleCloudSync)
      .catch((error: unknown) => console.error('Could not queue product removal for cloud sync', error))
    setProducts((current) => current.filter((item) => item.id !== product.id))
    setCart((current) => current.filter((line) => line.product.id !== product.id))
    showNotice(`${product.name} removed from menu`)
  }

  function showNotice(message: string) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 2500)
  }

  async function setUpAdmin(input: LocalAccountInput) {
    setAuthError('')
    const account = await createLocalAccount(input, 'admin')
    cloudAuthenticated.current = false
    setIsCloudAuthenticated(false)
    setCloudStaff([])
    setSyncStatus('offline')
    setLocalAccounts([account])
    setDatabaseError('')
    setAuthUser(publicLocalAccount(account))
  }

  async function signIn(username: string, pin: string) {
    setAuthError('')
    try {
      const account = await signInToCloud(username, pin)
      cloudAuthenticated.current = true
      setIsCloudAuthenticated(true)
      setSyncStatus('syncing')
      try {
        await cacheCloudAccount({ username, displayName: account.displayName, pin }, account.role)
        setLocalAccounts(getLocalAccounts())
      } catch (error) {
        console.error('Could not cache the cloud account for offline sign-in', error)
        showNotice('Signed in, but offline sign-in could not be saved on this device.')
      }
      setDatabaseError('')
      setAuthUser(account)
      return
    } catch (cloudError) {
      const account = await authenticateLocalAccount(username, pin)
      if (!account) throw cloudError
      cloudAuthenticated.current = false
      setIsCloudAuthenticated(false)
      setCloudStaff([])
      setSyncStatus('offline')
      if (!(cloudError instanceof CloudApiError) || cloudError.status === 0) {
        showNotice('Signed in offline. Sign in to your server account when online to sync.')
      }
      setDatabaseError('')
      setAuthUser(publicLocalAccount(account))
    }
  }

  async function addStaffAccount(input: LocalAccountInput) {
    if (authUser?.role !== 'admin') throw new Error('Administrator access is required.')
    if (cloudAuthenticated.current) {
      const staff = await createCloudStaff(input)
      setCloudStaff((current) => [...current.filter((account) => account.id !== staff.id), staff].sort((a, b) => a.displayName.localeCompare(b.displayName)))
      try {
        await cacheCloudAccount(input, 'staff')
        setLocalAccounts(getLocalAccounts())
      } catch (error) {
        console.error('Cloud staff account created, but offline sign-in could not be cached', error)
        showNotice('Staff account created in cloud; offline sign-in was not saved on this device.')
      }
      return
    }
    const account = await createLocalAccount(input, 'staff')
    setLocalAccounts((current) => [...current, account].sort((a, b) => a.displayName.localeCompare(b.displayName)))
  }

  async function removeStaffAccount(account: StaffAccount) {
    if (authUser?.role !== 'admin') return
    if (cloudAuthenticated.current) {
      await deleteCloudStaff(account.id)
      setCloudStaff((current) => current.filter((staff) => staff.id !== account.id))
      const cachedAccount = getLocalAccounts().find((staff) => staff.username === account.username && staff.role === 'staff')
      if (cachedAccount) removeLocalStaff(cachedAccount.id)
      setLocalAccounts(getLocalAccounts())
      return
    }
    removeLocalStaff(account.id)
    setLocalAccounts(getLocalAccounts())
  }

  function signOut() {
    if (cloudAuthenticated.current) {
      void signOutFromCloud().catch((error: unknown) => console.error('Could not sign out from cloud', error))
    }
    cloudAuthenticated.current = false
    setIsCloudAuthenticated(false)
    if (syncTimer.current !== null) window.clearTimeout(syncTimer.current)
    setAuthUser(null)
    setDatabaseReady(false)
    setDatabaseError('')
    setSyncStatus('offline')
    setCloudStaff([])
    setView('POS')
    setCart([])
    setCashReceived('')
  }

  async function submitLicenseCode(code: string) {
    setLicenseError('')
    try {
      const license = await activatePosLicense(code)
      setLicenseExpiresAt(license.expiresAt)
      setCloudAccounts([])
      setCloudAccountsLoaded(false)
      setLicenseState('active')
    } catch (error) {
      setLicenseError(error instanceof Error ? error.message : 'Could not activate this POS.')
      throw error
    }
  }

  async function retryLicenseCheck() {
    setLicenseError('')
    try {
      const license = await validatePosLicense()
      setLicenseExpiresAt(license.expiresAt)
      setLicenseState('active')
    } catch (error) {
      setLicenseError(error instanceof Error ? error.message : 'Could not verify the POS license.')
    }
  }

  if (licenseState === 'checking') {
    return <div className="auth-loading" role="status">Checking POS license…</div>
  }
  if (licenseState === 'activation') {
    return <PosLicenseView mode="activation" error={licenseError} onActivate={submitLicenseCode} onRetry={() => void retryLicenseCheck()} />
  }
  if (licenseState === 'expired') {
    return <PosLicenseView mode="expired" error={licenseError} onActivate={submitLicenseCode} onRetry={() => void retryLicenseCheck()} />
  }

  if (!authUser && !localAccounts.length && !cloudAccounts.length) {
    if (!cloudAccountsLoaded) return <div className="auth-loading" role="status">Loading accounts…</div>
    return <AdminSetupView initialError={authError} onCreateAdmin={setUpAdmin} />
  }
  const loginAccounts = [...new Map(
    [...localAccounts, ...cloudAccounts].map((account) => [account.username, { username: account.username }]),
  ).values()]
  if (!authUser) return <LoginView accounts={loginAccounts} initialError={authError} onLogin={signIn} />
  if (!databaseReady) return <div className="auth-loading" role={databaseError ? 'alert' : 'status'}>{databaseError || 'Loading POS data…'}{databaseError && <button className="secondary-small" onClick={signOut}>Sign out</button>}</div>

  return (
    <div className={`app-shell ${view === 'POS' ? 'pos-active' : ''}`}>
      <header className="topbar">
        <a className="brand" href="#pos" onClick={(event) => { event.preventDefault(); setView('POS') }}>
          <span className="brand-mark"><Soup size={22} strokeWidth={1.8} /></span>
          <span className="brand-copy"><strong>APAG BULALUHAN</strong><small>POS & KITCHEN</small></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          {navItems.map(({ label, icon: Icon }) => (
            <button key={label} className={`nav-link ${view === label ? 'active' : ''}`} onClick={() => setView(label)}>
              <Icon size={16} strokeWidth={1.8} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="topbar-meta"><span className="open-indicator" /> OPEN <span className="meta-divider" /> <Clock3 size={14} /> <span>{authUser.displayName}</span><span className={`sync-indicator sync-${syncStatus}`} role="status">{syncStatus === 'synced' ? 'SYNCED' : syncStatus === 'syncing' ? 'SYNCING' : syncStatus === 'error' ? 'SYNC ERROR' : 'LOCAL ONLY'}</span><button className="sign-out-button" onClick={signOut}>Sign out</button></div>
      </header>

      <main className="page-wrap">
        {view !== 'Inventory' && view !== 'POS' && <div className={`page-heading ${view === 'Analytics' ? 'analytics-heading' : ''}`}>
          <div><p className="eyebrow">KUSINA NGAYON <span>·</span> {new Date().toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()}</p><h1>{view === 'Manage Products' ? 'Menu & pricing' : view === 'Staff' ? 'Staff accounts' : view}</h1></div>
          <div className="shift-chip"><span className="avatar">{authUser.displayName.charAt(0).toUpperCase()}</span><span><strong>{authUser.displayName}</strong><small>{authUser.role === 'admin' ? 'Administrator' : 'Staff'}</small></span></div>
        </div>}

        {view === 'POS' && (
          <div className="pos-layout">
            <section className="menu-area" aria-label="Menu items">
              <div className="menu-toolbar">
                <div className="category-tabs" role="tablist" aria-label="Menu categories">
                  {categories.map((category) => <button role="tab" aria-selected={activeCategory === category} key={category} className={activeCategory === category ? 'selected' : ''} onClick={() => setActiveCategory(category)}>{category}</button>)}
                </div>
                <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a dish" aria-label="Find a dish" /><kbd>⌘ K</kbd></label>
              </div>
              <div ref={productGridRef} className={`product-grid ${visibleProducts.length <= 12 ? 'compact-rows' : ''} ${visibleProducts.length > menuItemsBeforeScroll ? 'scrollable-menu' : ''}`}>
                {visibleProducts.map((product, index) => {
                  const quantity = cart.find((line) => line.product.id === product.id)?.quantity ?? 0
                  return (
                    <button key={product.id} className={`product-card ${quantity ? 'in-cart' : ''}`} onClick={() => updateQuantity(product, 1)} style={{ animationDelay: `${index * 35}ms` }}>
                      <span className={`dish-art art-${product.category.toLowerCase().replace(/\s+/g, '-')}`}>
                        {product.image ? <img src={product.image} alt={product.name} /> : <span className="dish-emoji" aria-hidden="true">{product.emoji}</span>}
                        <span className={`dish-overlay ${!product.image ? 'fallback-centered' : 'image-centered'}`}>
                          <strong>{product.name}</strong>
                        </span>
                        {quantity > 0 && <i>{quantity}</i>}
                      </span>
                    </button>
                  )
                })}
                {!visibleProducts.length && <div className="empty-menu"><Search size={22} /><strong>No dishes found</strong><span>Try another name or category.</span></div>}
              </div>
              <div className="menu-footnote"><span><Beef size={15} /> Slow-simmered, served with care.</span><span>Menu prices include VAT</span></div>
            </section>

            <aside className={`order-panel ${mobileOrderExpanded ? 'mobile-expanded' : 'mobile-collapsed'}`}>
              <button className="mobile-order-toggle" aria-expanded={mobileOrderExpanded} onClick={() => setMobileOrderExpanded((expanded) => !expanded)}>
                <span>{mobileOrderExpanded ? 'Hide order details' : `View order (${itemCount} ${itemCount === 1 ? 'item' : 'items'})`}</span>
                <ChevronDown size={16} />
              </button>
              <div className="order-head"><div><span className="eyebrow">CURRENT SALE</span><h2>Order <span>#{1043 + transactions.length - initialTransactions.length}</span></h2></div><div className="order-actions"><button className={`icon-button ${printerTarget ? 'printer-configured' : ''}`} title="Receipt printer settings" aria-label="Receipt printer settings" onClick={() => setPrinterDialogOpen(true)}><Printer size={16} /></button><button className="icon-button" title="Clear order" aria-label="Clear order" onClick={() => setCart([])} disabled={!cart.length}><Trash2 size={17} /></button></div></div>
              <div className="order-type"><span className="order-type-icon"><ShoppingBag size={17} /></span><span><strong>Dine in</strong><small>Table 04 · 2 guests</small></span><ChevronDown size={15} /></div>
              <div className="order-lines">
                {!cart.length ? <div className="cart-empty"><span className="empty-bowl"><Soup size={28} /></span><strong>Ready when you are</strong><span>Tap a dish to add it to this order.</span></div> : cart.map(({ product, quantity }) => (
                  <div className="order-line" key={product.id}><span className="line-thumbnail">{product.image ? <img src={product.image} alt="" /> : product.emoji}</span><div className="line-product"><strong>{product.name}</strong><small>{currency(product.price)} each</small></div><div className="quantity-control"><button aria-label={`Remove one ${product.name}`} onClick={() => updateQuantity(product, -1)}><Minus size={12} /></button><span>{quantity}</span><button aria-label={`Add one ${product.name}`} onClick={() => updateQuantity(product, 1)}><Plus size={12} /></button></div><strong className="line-total">{currency(product.price * quantity)}</strong></div>
                ))}
              </div>
              <div className="order-summary"><div><span>Subtotal</span><span>{currency(subtotal)}</span></div><div><span>Service charge</span><span className="included">Included</span></div><div><span>Payment method</span><span>{paymentMethod}</span></div><div className="summary-total"><strong>Total due</strong><strong>{currency(subtotal)}</strong></div></div>
              <div className="payment-block">
                <label className="payment-method-field" htmlFor="paid-via">Paid via <select id="paid-via" aria-label="Record how the customer paid" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as 'Cash' | 'E-wallet' | 'Card')}><option>Cash</option><option>E-wallet</option><option>Card</option></select></label>
                {paymentMethod === 'Cash' && <><div className="cash-row"><label htmlFor="cash-received">Cash received</label><div className="cash-input"><span>₱</span><input id="cash-received" inputMode="decimal" value={cashReceived} onChange={(event) => setCashReceived(event.target.value)} placeholder="0.00" /></div></div>{received >= subtotal && subtotal > 0 && <div className="change-row"><span>Change</span><strong>{currency(change)}</strong></div>}</>}
              </div>
              <button className="pay-button" disabled={isSavingSale || !cart.length || cashPaymentIsShort} onClick={() => void completePayment()}><span>Charge {currency(subtotal)}</span><span>{isSavingSale ? 'SAVING…' : <>PAY <ArrowUpRight size={16} /></>}</span></button>
              <p className="secure-note"><Check size={13} /> Payment is recorded in today’s sales</p>
            </aside>
          </div>
        )}

        {view === 'Analytics' && <AnalyticsView selectedDate={selectedDate} setSelectedDate={setSelectedDate} period={analyticsPeriod} setPeriod={setAnalyticsPeriod} transactions={transactions} products={products} />}
        {view === 'Manage Products' && <ProductsView products={products} updateProduct={updateProduct} addProduct={addProduct} removeProduct={removeProduct} canEdit={authUser.role === 'admin'} />}
        {view === 'Inventory' && <InventoryView />}
        {view === 'Transactions' && <TransactionsView transactions={transactions} />}
        {view === 'Staff' && <StaffView role={authUser.role} staff={isCloudAuthenticated ? cloudStaff : localAccounts.filter((account) => account.role === 'staff').map(publicLocalAccount)} onAddStaff={addStaffAccount} onRemoveStaff={removeStaffAccount} />}
      </main>
      {printerDialogOpen && <PrinterSettings
        selectedTarget={printerTarget}
        autoPrint={autoPrintReceipt}
        autoOpenDrawer={autoOpenCashDrawer}
        paperWidth={paperWidth}
        cashier={authUser.displayName}
        onSelectPrinter={(target) => { setPrinterTarget(target); savePrinterTarget(target) }}
        onAutoPrintChange={setAutoPrintReceipt}
        onAutoOpenDrawerChange={setAutoOpenCashDrawer}
        onPaperWidthChange={setPaperWidth}
        onClose={() => setPrinterDialogOpen(false)}
        showNotice={showNotice}
      />}
      {notice && <div className="toast"><Check size={16} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><X size={14} /></button></div>}
    </div>
  )
}

function PrinterSettings({ selectedTarget, autoPrint, autoOpenDrawer, paperWidth, cashier, onSelectPrinter, onAutoPrintChange, onAutoOpenDrawerChange, onPaperWidthChange, onClose, showNotice }: {
  selectedTarget: PrintTarget | null
  autoPrint: boolean
  autoOpenDrawer: boolean
  paperWidth: 58 | 80
  cashier: string
  onSelectPrinter: (target: PrintTarget | null) => void
  onAutoPrintChange: (enabled: boolean) => void
  onAutoOpenDrawerChange: (enabled: boolean) => void
  onPaperWidthChange: (width: 58 | 80) => void
  onClose: () => void
  showNotice: (message: string) => void
}) {
  const [transport, setTransport] = useState<'usb' | 'bluetooth' | 'tcp'>((selectedTarget?.transport === 'tunnel' ? 'usb' : selectedTarget?.transport) ?? 'usb')
  const [devices, setDevices] = useState<PrinterDevice[]>([])
  const [candidate, setCandidate] = useState<PrintTarget | null>(selectedTarget?.transport === 'tunnel' ? null : selectedTarget)
  const [networkHost, setNetworkHost] = useState(selectedTarget?.transport === 'tcp' ? selectedTarget.host : '')
  const [networkPort, setNetworkPort] = useState(selectedTarget?.transport === 'tcp' ? String(selectedTarget.port ?? 9100) : '9100')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nativeAvailable = androidPrinterAvailable()

  useEffect(() => {
    if (nativeAvailable && transport !== 'tcp') void refreshDevices(transport)
  }, [nativeAvailable, transport])

  function targetForSelection(): PrintTarget | null {
    if (transport === 'tcp') {
      const host = networkHost.trim()
      if (!host && candidate?.transport === 'tcp') return candidate
      const port = Number(networkPort)
      return host && Number.isInteger(port) && port > 0 && port <= 65535 ? { transport: 'tcp', host, port } : null
    }
    return candidate?.transport === transport ? candidate : null
  }

  async function refreshDevices(mode: 'usb' | 'bluetooth') {
    setBusy(true)
    setError('')
    try {
      const results = await listPrinters(mode)
      setDevices(results)
      if (!results.length) setError(mode === 'usb' ? 'No USB printer detected. Connect it to the tablet with a USB-C OTG adapter.' : 'No paired printers found. Pair the printer in Android Bluetooth settings first.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not find printers.')
    } finally {
      setBusy(false)
    }
  }

  async function scanNetwork() {
    setBusy(true)
    setError('')
    try {
      const results = await discoverNetworkPrinters()
      setDevices(results)
      setError(results.length ? '' : 'No printers found on this network. You can enter a printer IP below.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not scan this network.')
    } finally {
      setBusy(false)
    }
  }

  async function selectPrinter() {
    const target = targetForSelection()
    if (!target) {
      setError(transport === 'tcp' ? 'Enter a valid printer IP address and port.' : 'Select a printer first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await requestPrinterPermission(target)
      onSelectPrinter(target)
      showNotice('Printer profile saved')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not select this printer.')
    } finally {
      setBusy(false)
    }
  }

  async function testPrint() {
    const target = targetForSelection()
    if (!target) return
    setBusy(true)
    setError('')
    const now = new Date()
    try {
      await printReceipt(target, {
        id: 'TEST-0001', date: localDateKey(now),
        time: now.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }),
        cashier, method: 'Test', total: 45,
        items: [{ name: 'Printer test', quantity: 1, price: 45 }],
      }, { paperWidth, includeReceipt: true, openDrawer: false })
      onSelectPrinter(target)
      showNotice('Test receipt sent to printer')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not print the test receipt.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="product-modal printer-modal" role="dialog" aria-modal="true" aria-labelledby="printer-title">
        <div className="product-modal-heading"><div><span className="eyebrow">HARDWARE</span><h2 id="printer-title">Receipt printer</h2></div><button className="icon-button" onClick={onClose} aria-label="Close printer settings"><X size={17} /></button></div>
        {!nativeAvailable ? <div className="printer-browser-note"><Printer size={19} /><div><strong>Android app required</strong><span>Install APAG BULALUHAN on the Honor Pad to use USB-C OTG, Bluetooth, or a network ESC/POS printer.</span></div></div> : <>
          <div className="printer-transport-tabs" role="group" aria-label="Printer connection type">
            {([{ id: 'usb', label: 'USB-C' }, { id: 'bluetooth', label: 'Bluetooth' }, { id: 'tcp', label: 'Network' }] as const).map((mode) => <button key={mode.id} className={transport === mode.id ? 'selected' : ''} onClick={() => { setTransport(mode.id); setCandidate(null); setDevices([]); setError('') }}>{mode.label}</button>)}
          </div>
          {transport === 'tcp' ? <>
            <div className="printer-device-heading"><span>Printers on this Wi-Fi network</span><button className="printer-refresh" onClick={() => void scanNetwork()} disabled={busy}><RefreshCw size={14} /> Scan network</button></div>
            <div className="printer-device-list">
              {devices.filter((device) => device.target.transport === 'tcp').map((device) => <button className={`printer-device ${JSON.stringify(candidate) === JSON.stringify(device.target) ? 'selected' : ''}`} key={JSON.stringify(device.target)} onClick={() => { setCandidate(device.target); if (device.target.transport === 'tcp') { setNetworkHost(device.target.host); setNetworkPort(String(device.target.port ?? 9100)) } }}><Printer size={16} /><span><strong>{device.name}</strong><small>{device.target.transport === 'tcp' ? `${device.target.host}:${device.target.port ?? 9100}` : ''}</small></span>{JSON.stringify(candidate) === JSON.stringify(device.target) && <Check size={16} />}</button>)}
              {!devices.some((device) => device.target.transport === 'tcp') && !busy && <p className="printer-empty">Scan the local network, or enter the printer IP below.</p>}
              {busy && <p className="printer-empty">Scanning for printers…</p>}
            </div>
            <div className="printer-network-fields"><label>Printer IP address<input value={networkHost} onChange={(event) => setNetworkHost(event.target.value)} placeholder="192.168.1.100" inputMode="decimal" /></label><label>Port<input value={networkPort} onChange={(event) => setNetworkPort(event.target.value)} inputMode="numeric" /></label></div>
          </> : <>
            <div className="printer-device-heading"><span>{transport === 'usb' ? 'Connected USB printers' : 'Paired Bluetooth printers'}</span><button className="printer-refresh" onClick={() => void refreshDevices(transport)} disabled={busy}><RefreshCw size={14} /> Refresh</button></div>
            <div className="printer-device-list">
              {devices.map((device) => <button className={`printer-device ${JSON.stringify(candidate) === JSON.stringify(device.target) ? 'selected' : ''}`} key={JSON.stringify(device.target)} onClick={() => setCandidate(device.target)} disabled={device.canPrint === false}><Printer size={16} /><span><strong>{device.name}</strong><small>{transport === 'usb' ? `USB ${device.vendorId ?? ''}:${device.productId ?? ''}${device.hasPermission ? ' · permission granted' : ''}` : device.target.transport === 'bluetooth' ? device.target.address : ''}{device.canPrint === false ? ' · not a printer interface' : ''}</small></span>{JSON.stringify(candidate) === JSON.stringify(device.target) && <Check size={16} />}</button>)}
              {!devices.length && !busy && <p className="printer-empty">{transport === 'usb' ? 'Connect the printer to the tablet using USB-C OTG, then refresh.' : 'Pair the printer in Android Bluetooth settings, then refresh.'}</p>}
              {busy && <p className="printer-empty">Looking for printers…</p>}
            </div>
          </>}
          {error && <p className="printer-error" role="alert">{error}</p>}
          <label className="printer-paper-width">Paper width<select value={paperWidth} onChange={(event) => onPaperWidthChange(Number(event.target.value) as 58 | 80)}><option value={58}>58 mm</option><option value={80}>80 mm</option></select></label>
          <label className="printer-auto-print"><input type="checkbox" checked={autoPrint} onChange={(event) => onAutoPrintChange(event.target.checked)} /><span><strong>Print receipt after each sale</strong><small>Sales remain recorded if printing fails.</small></span></label>
          <label className="printer-auto-print"><input type="checkbox" checked={autoOpenDrawer} onChange={(event) => onAutoOpenDrawerChange(event.target.checked)} /><span><strong>Open drawer on cash sales</strong><small>Uses the printer’s ESC/POS drawer-kick command.</small></span></label>
          <div className="product-modal-actions printer-actions"><button className="secondary-small" onClick={() => void testPrint()} disabled={!targetForSelection() || busy}><Printer size={14} /> Test print</button><button className="primary-small" onClick={() => void selectPrinter()} disabled={!targetForSelection() || busy}>Use this printer</button></div>
        </>}
      </section>
    </div>
  )
}

function AdminSetupView({ initialError, onCreateAdmin }: {
  initialError: string
  onCreateAdmin: (input: LocalAccountInput) => Promise<void>
}) {
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSaving) return
    setError('')
    if (pin !== confirmPin) {
      setError('The PINs do not match.')
      return
    }
    setIsSaving(true)
    try {
      await onCreateAdmin({ displayName, username, pin })
    } catch (setupError) {
      setError(setupError instanceof Error ? setupError.message : 'Could not set up the administrator account.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="setup-title">
        <div className="auth-brand"><span className="brand-mark"><Beef size={20} /></span><span className="brand-copy"><strong>APAG BULALUHAN</strong><small>POINT OF SALE</small></span></div>
        <div className="auth-heading"><span className="eyebrow">FIRST-TIME SETUP</span><h1 id="setup-title">Create the admin account</h1><p>Choose the username and 4-digit PIN you’ll use to unlock this device.</p></div>
        <p className="auth-note auth-local-note">Accounts and PIN hashes are stored on this device only. They are not synced to other devices.</p>
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          <label htmlFor="admin-display-name">Admin name</label>
          <input id="admin-display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} autoComplete="name" required />
          <label htmlFor="admin-username">Username</label>
          <input id="admin-username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={30} pattern="[a-zA-Z0-9._-]+" required />
          <label htmlFor="admin-pin">4-digit PIN</label>
          <input id="admin-pin" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} pattern="[0-9]{4}" required />
          <label htmlFor="admin-confirm-pin">Confirm PIN</label>
          <input id="admin-confirm-pin" type="password" inputMode="numeric" autoComplete="new-password" value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 4))} pattern="[0-9]{4}" required />
          {(error || initialError) && <p className="auth-error" role="alert">{error || initialError}</p>}
          <button className="primary-small auth-submit" type="submit" disabled={isSaving}>{isSaving ? 'Setting up…' : 'Set up admin'}</button>
        </form>
      </section>
    </main>
  )
}

function LoginView({ accounts, initialError, onLogin }: {
  accounts: LoginAccount[]
  initialError: string
  onLogin: (username: string, pin: string) => Promise<void>
}) {
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [pinError, setPinError] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const pinResetTimer = useRef<number | null>(null)
  const submittingRef = useRef(false)

  useEffect(() => () => {
    if (pinResetTimer.current !== null) window.clearTimeout(pinResetTimer.current)
  }, [])

  function clearPinError() {
    if (pinResetTimer.current !== null) window.clearTimeout(pinResetTimer.current)
    pinResetTimer.current = null
    setPin('')
    setPinError(false)
  }

  async function attemptLogin(pinToSubmit: string) {
    if (!username || pinToSubmit.length !== 4 || submittingRef.current || pinError) return
    submittingRef.current = true
    setError('')
    setIsSubmitting(true)
    try {
      await onLogin(username, pinToSubmit)
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Could not sign in.')
      setPinError(true)
      if (pinResetTimer.current !== null) window.clearTimeout(pinResetTimer.current)
      pinResetTimer.current = window.setTimeout(() => {
        setPin('')
        setPinError(false)
        pinResetTimer.current = null
      }, 850)
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  function addPinDigit(digit: string) {
    if (pin.length >= 4 || isSubmitting || pinError) return
    const nextPin = `${pin}${digit}`
    setPin(nextPin)
    setError('')
    if (nextPin.length === 4) void attemptLogin(nextPin)
  }

  function updatePin(value: string) {
    const nextPin = value.replace(/\D/g, '').slice(0, 4)
    setPin(nextPin)
    setError('')
    if (nextPin.length === 4) void attemptLogin(nextPin)
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="login-title">
        <div className="auth-brand"><span className="brand-mark"><Beef size={20} /></span><span className="brand-copy"><strong>APAG BULALUHAN</strong><small>POINT OF SALE</small></span></div>
        <div className="auth-heading"><span className="eyebrow">WELCOME BACK</span><h1 id="login-title">Sign in to continue</h1><p>Choose your account and enter its 4-digit PIN.</p></div>
        <p className="auth-note auth-local-note">Use your server account to sync sales and menu data. Device-local accounts work only on this installation.</p>
        <form className="auth-form" onSubmit={(event) => { event.preventDefault(); void attemptLogin(pin) }}>
          <label htmlFor="login-username">Username</label>
          <select id="login-username" value={username} onChange={(event) => { setUsername(event.target.value); setError(''); clearPinError() }} disabled={isSubmitting || pinError} required>
            <option value="" disabled>Choose an account</option>
            {accounts.map((account) => <option key={account.username} value={account.username}>{account.username}</option>)}
          </select>
          <label htmlFor="login-pin">PIN</label>
          <div className={`pin-entry ${pinError ? 'pin-entry-error' : ''}`}>
            <div className="pin-slots" aria-hidden="true">
              {Array.from({ length: 4 }, (_, index) => <span className={`pin-slot ${pin.length > index ? 'filled' : ''}`} key={index} />)}
            </div>
            <input id="login-pin" className="pin-input-capture" type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} value={pin} onChange={(event) => updatePin(event.target.value)} autoComplete="current-password" aria-label="Enter PIN" disabled={isSubmitting || pinError} required />
          </div>
          <div className="pin-keypad" role="group" aria-label="PIN number pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => <button className="pin-key" type="button" key={digit} onClick={() => addPinDigit(digit)} disabled={pin.length >= 4 || isSubmitting || pinError}>{digit}</button>)}
            <button className="pin-key pin-key-action" type="button" onClick={() => { setPin(''); setError('') }} disabled={!pin || isSubmitting || pinError}>Clear</button>
            <button className="pin-key" type="button" onClick={() => addPinDigit('0')} disabled={pin.length >= 4 || isSubmitting || pinError}>0</button>
            <button className="pin-key pin-key-action" type="button" aria-label="Delete last digit" onClick={() => { setPin((current) => current.slice(0, -1)); setError('') }} disabled={!pin || isSubmitting || pinError}>⌫</button>
          </div>
          {(error || initialError) && <p className="auth-error" role="alert">{error || initialError}</p>}
          {isSubmitting && <p className="auth-note" role="status">Checking PIN…</p>}
        </form>
      </section>
    </main>
  )
}

function PosLicenseView({ mode, error, onActivate, onRetry }: {
  mode: 'activation' | 'expired'
  error: string
  onActivate: (code: string) => Promise<void>
  onRetry: () => void
}) {
  const [code, setCode] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting || !code.trim()) return
    setIsSubmitting(true)
    setSubmitError('')
    try {
      await onActivate(code.trim())
    } catch (activationError) {
      setSubmitError(activationError instanceof Error ? activationError.message : 'Could not activate this POS.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="license-title">
        <div className="auth-brand"><span className="brand-mark"><Beef size={20} /></span><span className="brand-copy"><strong>APAG BULALUHAN</strong><small>POS LICENSE</small></span></div>
        <div className="auth-heading"><span className="eyebrow">{mode === 'expired' ? 'POS PAUSED' : 'ACTIVATE POS'}</span><h1 id="license-title">{mode === 'expired' ? 'License expired' : 'Enter license code'}</h1><p>{mode === 'expired' ? 'This POS is paused until its license is extended by the administrator.' : 'Connect to the internet and enter the license code provided by your administrator.'}</p></div>
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          <label htmlFor="pos-license-code">License code</label>
          <input id="pos-license-code" value={code} onChange={(event) => setCode(event.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} required />
          {submitError && <p className="auth-error" role="alert">{submitError}</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="primary-small auth-submit" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Activating…' : mode === 'expired' ? 'Use a new license' : 'Activate POS'}</button>
        </form>
        <button className="secondary-small auth-submit" type="button" onClick={onRetry}>Check license again</button>
      </section>
    </main>
  )
}

function StaffView({ role, staff, onAddStaff, onRemoveStaff }: {
  role: UserRole
  staff: StaffAccount[]
  onAddStaff: (input: LocalAccountInput) => Promise<void>
  onRemoveStaff: (account: StaffAccount) => Promise<void>
}) {
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const canManageStaff = role === 'admin'

  async function submitStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canManageStaff || isSaving) return
    setError('')
    setIsSaving(true)
    try {
      await onAddStaff({ username, pin, displayName })
      setDisplayName('')
      setUsername('')
      setPin('')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not create the staff account.')
    } finally {
      setIsSaving(false)
    }
  }

  async function removeStaffAccount(account: StaffAccount) {
    if (!canManageStaff || !window.confirm(`Remove ${account.displayName}'s staff account?`)) return
    setError('')
    try {
      await onRemoveStaff(account)
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove the staff account.')
    }
  }

  return (
    <div className="management-view staff-view">
      {canManageStaff && <form className="staff-add-form" onSubmit={(event) => void submitStaff(event)}>
        <label htmlFor="staff-display-name">Staff name</label>
        <input id="staff-display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Name shown on sales" maxLength={60} required />
        <label htmlFor="staff-username">Username</label>
        <input id="staff-username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="3-30 characters" minLength={3} maxLength={30} pattern="[a-zA-Z0-9._-]+" required />
        <label htmlFor="staff-pin">PIN</label>
        <input id="staff-pin" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="4 digits" minLength={4} maxLength={4} pattern="[0-9]{4}" required />
        <button className="primary-small" type="submit" disabled={isSaving}><Plus size={16} /> {isSaving ? 'Creating…' : 'Add staff'}</button>
      </form>}
      {error && <p className="form-error staff-error" role="alert">{error}</p>}
      <div className="table-wrap staff-table-wrap">
        <table className="staff-table">
          <thead><tr><th>STAFF MEMBER</th><th>USERNAME</th>{canManageStaff && <th>ACTIONS</th>}</tr></thead>
          <tbody>{staff.map((account) => (
            <tr key={account.id}>
              <td><span className="staff-avatar">{account.displayName.charAt(0).toUpperCase()}</span><strong>{account.displayName}</strong></td>
              <td>{account.username}</td>
              {canManageStaff && <td><button className="remove-product" title={`Remove ${account.displayName}`} aria-label={`Remove ${account.displayName}`} onClick={() => void removeStaffAccount(account)}><Trash2 size={15} /></button></td>}
            </tr>
          ))}</tbody>
        </table>
        {!staff.length && !error && <p className="staff-empty">No staff accounts yet.</p>}
      </div>
    </div>
  )
}

function ProductsView({ products, updateProduct, addProduct, removeProduct, canEdit }: { products: Product[]; updateProduct: (id: number, field: keyof Product, value: string | number | boolean) => void; addProduct: (details: NewProductDetails) => void; removeProduct: (product: Product) => void; canEdit: boolean }) {
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [editingProductId, setEditingProductId] = useState<number | null>(null)
  const [productNameDraft, setProductNameDraft] = useState('')

  function saveProductName(product: Product) {
    const name = productNameDraft.trim()
    if (!canEdit || !name) return
    if (name !== product.name) updateProduct(product.id, 'name', name)
    setEditingProductId(null)
    setProductNameDraft('')
  }

  function cancelProductNameEdit() {
    setEditingProductId(null)
    setProductNameDraft('')
  }

  return (
    <div className="management-view">
      <div className="view-toolbar">
        <div><span className="eyebrow">YOUR KITCHEN, YOUR MENU</span><h2>Manage products</h2></div>
        {canEdit ? <button className="primary-small" onClick={() => setIsAddOpen(true)}><Plus size={16} /> Add product</button> : <span className="read-only-badge">View only</span>}
      </div>
      <div className="profit-banner">
        <span className="profit-banner-icon"><ChartNoAxesCombined size={20} /></span>
        <span><strong>{canEdit ? 'Know what every dish earns.' : 'Product details are view-only.'}</strong><small>{canEdit ? 'Update your selling price and food cost to keep profit estimates current.' : 'Ask an administrator to make menu or pricing changes.'}</small></span>
        <span className="banner-equation">Selling price <b>−</b> food cost <b>=</b> gross profit</span>
      </div>
      <div className="table-wrap">
        <table className="products-table">
          <thead>
            <tr>
              <th>PRODUCT</th>
              <th>CATEGORY</th>
              <th>SELLING PRICE</th>
              <th>FOOD COST</th>
              <th>EST. PROFIT</th>
              <th>STATUS</th>
              {canEdit && <th>ACTIONS</th>}
            </tr>
          </thead>
          <tbody>{products.map((product) => {
            const isEditingName = canEdit && editingProductId === product.id
            return (
              <tr key={product.id}>
                <td>
                  <span className="table-product-emoji">{product.image ? <img src={product.image} alt="" /> : product.emoji}</span>
                  {isEditingName ? <input
                    className="product-name-input editing"
                    aria-label={`Edit ${product.name} name`}
                    aria-invalid={!productNameDraft.trim()}
                    autoFocus
                    value={productNameDraft}
                    onChange={(event) => setProductNameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        saveProductName(product)
                      }
                      if (event.key === 'Escape') cancelProductNameEdit()
                    }}
                  /> : <span className="product-name-display">{product.name}</span>}
                  {canEdit && <label className="image-upload" title="Upload product image">
                    <ImageUp size={13} />
                    <input aria-label={`Upload ${product.name} image`} type="file" accept="image/*" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => updateProduct(product.id, 'image', String(reader.result ?? '')); reader.readAsDataURL(file) }} />
                  </label>}
                </td>
                <td>
                  <select aria-label={`${product.name} category`} value={product.category} disabled={!canEdit} onChange={(event) => updateProduct(product.id, 'category', event.target.value)}>
                    {categories.filter((category) => category !== 'All').map((category) => <option key={category}>{category}</option>)}
                  </select>
                </td>
                <td>
                  <label className="price-input">
                    <span>₱</span>
                    <input aria-label={`${product.name} selling price`} type="number" min="0" value={product.price} readOnly={!canEdit} onChange={(event) => updateProduct(product.id, 'price', Number(event.target.value))} />
                  </label>
                </td>
                <td>
                  <label className="price-input muted">
                    <span>₱</span>
                    <input aria-label={`${product.name} food cost`} type="number" min="0" value={product.cost} readOnly={!canEdit} onChange={(event) => updateProduct(product.id, 'cost', Number(event.target.value))} />
                  </label>
                </td>
                <td>
                  <strong className="profit-cell">{currency(product.price - product.cost)}</strong>
                  <small className="margin-cell">{product.price ? Math.round((product.price - product.cost) / product.price * 100) : 0}% margin</small>
                </td>
                <td>
                  <button className={`status-toggle ${product.available ? 'on' : ''}`} aria-label={`${product.available ? 'Mark unavailable' : 'Mark available'}: ${product.name}`} disabled={!canEdit} onClick={() => updateProduct(product.id, 'available', !product.available)}>
                    <i />{product.available ? 'Available' : 'Unavailable'}
                  </button>
                </td>
                {canEdit && <td>
                  <div className="product-actions">
                    {isEditingName ? <>
                      <button className="product-action save-product" aria-label={`Save ${product.name} name`} title="Save name" disabled={!productNameDraft.trim()} onClick={() => saveProductName(product)}><Check size={15} /></button>
                      <button className="product-action" aria-label={`Cancel editing ${product.name} name`} title="Cancel" onClick={cancelProductNameEdit}><X size={15} /></button>
                    </> : <button className="product-action" aria-label={`Edit ${product.name} name`} title="Edit name" disabled={editingProductId !== null} onClick={() => { setEditingProductId(product.id); setProductNameDraft(product.name) }}><Pencil size={14} /></button>}
                    <button className="remove-product" aria-label={`Remove ${product.name}`} title="Remove product" onClick={() => removeProduct(product)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </td>}
              </tr>
            )
          })}</tbody></table>
        </div>
        <div className="table-bottom">
          <span>{products.length} products · {canEdit ? 'Name changes require Save' : 'Staff view-only'}</span>
          <span><Check size={14} /> Live menu updated</span>
        </div>
      {canEdit && <AddProductModal isOpen={isAddOpen} onClose={() => setIsAddOpen(false)} onAdd={addProduct} />}
    </div>
  )
}

function AnalyticsView({ selectedDate, setSelectedDate, period, setPeriod, transactions, products }: { selectedDate: string; setSelectedDate: (date: string) => void; period: 'Daily' | 'Monthly' | 'Yearly'; setPeriod: (period: 'Daily' | 'Monthly' | 'Yearly') => void; transactions: Transaction[]; products: Product[] }) {
  const dateInputRef = useRef<HTMLInputElement>(null)
  const [expenses, setExpenses] = useState<Expense[]>(loadExpenses)
  const [isExpenseFormOpen, setIsExpenseFormOpen] = useState(false)
  const [year, month] = selectedDate.split('-').map(Number)
  const monthName = new Date(year, month - 1, 1).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })
  const periodTitle = period === 'Daily' ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' }) : period === 'Monthly' ? monthName : String(year)
  const daysInMonth = new Date(year, month, 0).getDate()
  const periodStart = period === 'Daily' ? selectedDate : period === 'Monthly' ? `${selectedDate.slice(0, 7)}-01` : `${year}-01-01`
  const periodEnd = period === 'Daily' ? selectedDate : period === 'Monthly' ? `${selectedDate.slice(0, 7)}-${String(daysInMonth).padStart(2, '0')}` : `${year}-12-31`
  const reportTransactions = transactions.filter((order) => order.date >= periodStart && order.date <= periodEnd)
  const sales = reportTransactions.reduce((sum, order) => sum + order.total, 0)
  const itemsSold = reportTransactions.reduce((sum, order) => sum + Number(order.items.match(/\d+/)?.[0] ?? 0), 0)
  const productIndex = new Map(products.map((product) => [product.name.trim().toLowerCase(), product]))
  const productSales = new Map<string, { product: Product; quantity: number; revenue: number; cost: number }>()
  let estimatedCogs = 0
  const chartLength = period === 'Daily' ? 24 : period === 'Monthly' ? daysInMonth : 12
  const dailySales = Array.from({ length: chartLength }, () => 0)
  const dailyGrossProfit = Array.from({ length: chartLength }, () => 0)
  const chartIndexForOrder = (order: Transaction) => {
    if (period === 'Yearly') return Number(order.date.slice(5, 7)) - 1
    if (period === 'Monthly') return Number(order.date.slice(8, 10)) - 1
    const match = order.time.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i)
    if (!match) return 0
    const hour = Number(match[1]) % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0)
    return hour
  }
  reportTransactions.forEach((order) => {
    const chartIndex = chartIndexForOrder(order)
    if (chartIndex >= 0 && chartIndex < chartLength) dailySales[chartIndex] += order.total
    order.itemDetails?.forEach((detail) => {
      const match = detail.match(/^(.+?)\s+[×x]\s+(\d+)$/i)
      if (!match) return
      const product = productIndex.get(match[1].trim().toLowerCase())
      if (!product) return
      const quantity = Number(match[2])
      const cost = product.cost * quantity
      estimatedCogs += cost
      if (chartIndex >= 0 && chartIndex < chartLength) dailyGrossProfit[chartIndex] += product.price * quantity - cost
      const current = productSales.get(product.name) ?? { product, quantity: 0, revenue: 0, cost: 0 }
      current.quantity += quantity
      current.revenue += product.price * quantity
      current.cost += cost
      productSales.set(product.name, current)
    })
  })
  const monthExpenses = expenses.filter((expense) => expense.date >= periodStart && expense.date <= periodEnd)
  const totalExpenses = monthExpenses.reduce((sum, expense) => sum + expense.amount, 0)
  const grossProfit = sales - estimatedCogs
  const netIncome = grossProfit - totalExpenses
  const profitMargin = sales ? netIncome / sales * 100 : 0
  const expenseBreakdown = expenseCategories.map((category) => ({ category, total: monthExpenses.filter((expense) => expense.category === category).reduce((sum, expense) => sum + expense.amount, 0) })).filter((entry) => entry.total > 0).sort((left, right) => right.total - left.total)
  const expenseColors = ['#d87852', '#75977e', '#d2a363', '#7995a1', '#b287a3', '#969387']
  let expenseAngle = 0
  const expenseGradient = expenseBreakdown.length
    ? `conic-gradient(${expenseBreakdown.map((entry, index) => { const start = expenseAngle; expenseAngle += entry.total / totalExpenses * 360; return `${expenseColors[index % expenseColors.length]} ${start}deg ${expenseAngle}deg` }).join(', ')})`
    : '#eeece6'
  const topProducts = [...productSales.values()].sort((left, right) => right.revenue - left.revenue).slice(0, 6)
  const maxDailySales = Math.max(...dailySales, 1)
  const chartPath = (values: number[]) => values.map((value, index) => {
    const x = index * 700 / Math.max(chartLength - 1, 1)
    const y = 230 - value / maxDailySales * 210
    return `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
  }).join(' ')
  const salesPath = chartPath(dailySales)
  const profitPath = chartPath(dailyGrossProfit)
  const chartLabelIndexes = Array.from({ length: 7 }, (_, index) => Math.round(index * (chartLength - 1) / 6))
  const chartLabels = chartLabelIndexes.map((index) => period === 'Daily' ? `${String(index).padStart(2, '0')}:00` : period === 'Monthly' ? String(index + 1) : new Date(year, index, 1).toLocaleDateString('en-PH', { month: 'short' }))
  const formatOrderDate = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })

  useEffect(() => {
    localStorage.setItem('apag.expenses', JSON.stringify(expenses))
  }, [expenses])

  function addExpense(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amount = Number(form.get('amount'))
    if (!amount || amount <= 0) return
    setExpenses((current) => [...current, {
      id: crypto.randomUUID(),
      date: String(form.get('date')),
      category: String(form.get('category')),
      description: String(form.get('description')).trim(),
      amount,
    }])
    setIsExpenseFormOpen(false)
  }

  function removeExpense(expense: Expense) {
    if (window.confirm(`Remove expense “${expense.description}”?`)) setExpenses((current) => current.filter((entry) => entry.id !== expense.id))
  }

  return (
    <div className="analytics-view finance-dashboard">
      <div className="view-toolbar finance-toolbar"><div><span className="eyebrow">{period.toUpperCase()} FINANCE DASHBOARD</span><h2>{periodTitle}</h2></div><div className="finance-actions"><label className="period-picker">REPORT BY<select aria-label="Report by" value={period} onChange={(event) => setPeriod(event.target.value as 'Daily' | 'Monthly' | 'Yearly')}><option>Daily</option><option>Monthly</option><option>Yearly</option></select></label><div className="month-picker"><label htmlFor="analytics-period-date">{period === 'Daily' ? 'REPORT DAY' : period === 'Monthly' ? 'REPORT MONTH' : 'REPORT YEAR'}</label><span className="month-input-wrap">{period === 'Yearly' ? <select id="analytics-period-date" aria-label="Choose analytics year" value={year} onChange={(event) => setSelectedDate(`${event.target.value}-01-01`)}>{Array.from(new Set([...transactions.map((order) => Number(order.date.slice(0, 4))), ...expenses.map((expense) => Number(expense.date.slice(0, 4))), new Date().getFullYear()])).sort((a, b) => b - a).map((value) => <option key={value}>{value}</option>)}</select> : <><input ref={dateInputRef} id="analytics-period-date" aria-label={period === 'Daily' ? 'Choose analytics day' : 'Choose analytics month'} type={period === 'Daily' ? 'date' : 'month'} value={period === 'Daily' ? selectedDate : selectedDate.slice(0, 7)} onChange={(event) => event.target.value && setSelectedDate(period === 'Daily' ? event.target.value : `${event.target.value}-01`)} /><button type="button" aria-label="Open calendar" onClick={() => dateInputRef.current?.showPicker()}><CalendarDays size={19} /></button></>}</span></div><button className="primary-small" onClick={() => setIsExpenseFormOpen(true)}><Plus size={15} /> Add expense</button></div></div>
      <div className="financial-overview">
        <section className="report-panel financial-summary"><div className="panel-heading"><div><span className="eyebrow">{period.toUpperCase()} TOTALS</span><h3>Cash flow</h3></div><span className="month-order-count">{reportTransactions.length}</span></div><table className="finance-table summary-table"><tbody>
          <tr><th>Sales</th><td>{currency(sales)}</td></tr>
          <tr><th>COGS <small>estimated</small></th><td>{currency(estimatedCogs)}</td></tr>
          <tr className="summary-divider"><th>Gross profit</th><td>{currency(grossProfit)}</td></tr>
          <tr><th>Expenses</th><td>{currency(totalExpenses)}</td></tr>
          <tr className="summary-net"><th>Net income</th><td>{currency(netIncome)}</td></tr>
          <tr><th>Profit margin</th><td>{profitMargin.toFixed(1)}%</td></tr>
        </tbody></table><div className="summary-footnote">{itemsSold} items sold · {reportTransactions.length} orders</div></section>
        <section className="report-panel sales-report"><div className="panel-heading"><div><span className="eyebrow">{period === 'Daily' ? 'HOURLY REVENUE' : period === 'Monthly' ? 'DAILY REVENUE' : 'MONTHLY REVENUE'}</span><h3>Sales & gross profit</h3></div><span className="chart-legend"><i /> Sales <i className="legend-profit" /> Gross profit</span></div><div className="revenue-summary-cards"><div className="revenue-summary-card"><span>Sales <small>this {period.toLowerCase()}</small></span><strong>{currency(sales)}</strong></div><div className="revenue-summary-card profit-summary-card"><span>Gross profit <small>this {period.toLowerCase()}</small></span><strong>{currency(grossProfit)}</strong></div></div><div className="chart-wrap"><div className="chart-y-labels"><span>{currency(maxDailySales)}</span><span>{currency(Math.round(maxDailySales * 0.75))}</span><span>{currency(Math.round(maxDailySales * 0.5))}</span><span>{currency(Math.round(maxDailySales * 0.25))}</span><span>₱0</span></div><div className="chart-main"><div className="chart-gridlines"><i /><i /><i /><i /><i /></div><svg className="sales-chart" viewBox="0 0 700 250" preserveAspectRatio="none" aria-label={`${period} sales and estimated gross profit for ${periodTitle}`}><defs><linearGradient id="sales-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#df6b40" stopOpacity=".2" /><stop offset="100%" stopColor="#df6b40" stopOpacity="0" /></linearGradient></defs><path className="chart-area" d={`${salesPath} L700 250 L0 250 Z`} /><path className="chart-line" d={salesPath} /><path className="profit-line" d={profitPath} /></svg><div className="chart-x-labels">{chartLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div></div></div></section>
      </div>
      <div className="finance-detail-grid">
        <section className="report-panel product-sales-panel"><div className="panel-heading"><div><span className="eyebrow">MENU PERFORMANCE · ESTIMATED</span><h3>Sales by item</h3></div><span className="month-order-count">{topProducts.length}</span></div>{topProducts.length ? <div className="finance-table-wrap"><table className="finance-table"><thead><tr><th>ITEM</th><th>QTY</th><th>EST. SALES</th></tr></thead><tbody>{topProducts.map(({ product, quantity, revenue }) => <tr key={product.id}><td><span className="finance-product"><span>{product.emoji}</span>{product.name}</span></td><td>{quantity}</td><td>{currency(revenue)}</td></tr>)}</tbody></table></div> : <div className="finance-empty">Item details are not available for this month.</div>}</section>
        <section className="report-panel expense-breakdown-panel"><div className="panel-heading"><div><span className="eyebrow">SPENDING</span><h3>Expenses by category</h3></div><strong className="expense-total">{currency(totalExpenses)}</strong></div>{expenseBreakdown.length ? <div className="expense-chart-layout"><div className="expense-donut" style={{ background: expenseGradient }}><span><small>Expenses</small><strong>{currency(totalExpenses)}</strong></span></div><div className="expense-legend">{expenseBreakdown.map((entry, index) => <div className="expense-legend-item" key={entry.category}><i style={{ background: expenseColors[index % expenseColors.length] }} /><span>{entry.category}</span><strong>{currency(entry.total)}</strong></div>)}</div></div> : <div className="finance-empty"><strong>No expenses recorded</strong><span>Add this month’s costs to see the breakdown.</span></div>}</section>
        <section className="report-panel expense-register-panel"><div className="panel-heading"><div><span className="eyebrow">{period.toUpperCase()} COSTS</span><h3>Expense register</h3></div></div>{monthExpenses.length ? <div className="finance-table-wrap"><table className="finance-table expense-table"><thead><tr><th>DATE / ITEM</th><th>TYPE</th><th>AMOUNT</th><th /></tr></thead><tbody>{[...monthExpenses].sort((left, right) => right.date.localeCompare(left.date)).map((expense) => <tr key={expense.id}><td><strong>{expense.description}</strong><small>{formatOrderDate(expense.date)}</small></td><td>{expense.category}</td><td>{currency(expense.amount)}</td><td><button className="remove-product" aria-label={`Remove expense ${expense.description}`} onClick={() => removeExpense(expense)}><Trash2 size={13} /></button></td></tr>)}</tbody></table></div> : <div className="finance-empty">No expenses for {periodTitle}.</div>}</section>
      </div>
      <section className="report-panel finance-transactions"><div className="panel-heading"><div><span className="eyebrow">SALES ACTIVITY</span><h3>Transactions</h3></div><span className="month-order-count">{reportTransactions.length}</span></div>{reportTransactions.length ? <div className="finance-table-wrap"><table className="finance-table"><thead><tr><th>ORDER</th><th>DATE</th><th>ITEMS</th><th>CASHIER</th><th>PAYMENT</th><th>TOTAL</th></tr></thead><tbody>{reportTransactions.map((order) => <tr key={order.id}><td><strong>{order.id}</strong></td><td>{formatOrderDate(order.date)}</td><td>{order.items}</td><td>{order.cashier}</td><td>{order.method}</td><td>{currency(order.total)}</td></tr>)}</tbody></table></div> : <div className="finance-empty">No transactions for {periodTitle}.</div>}</section>
      <div className="analytics-footnote"><span><CircleAlert size={14} /> Item sales, COGS, and gross profit use current menu prices/costs and available item details. Expenses are entered manually.</span><span>{products.length} menu items tracked</span></div>
      {isExpenseFormOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsExpenseFormOpen(false) }}><section className="product-modal expense-modal" role="dialog" aria-modal="true" aria-labelledby="expense-modal-title"><div className="product-modal-heading"><div><span className="eyebrow">COSTS</span><h2 id="expense-modal-title">Add expense</h2></div><button className="icon-button" aria-label="Close expense form" onClick={() => setIsExpenseFormOpen(false)}><X size={17} /></button></div><form className="add-product-form" onSubmit={addExpense}><label>Description<input name="description" required maxLength={80} placeholder="e.g. LPG refill" /></label><div className="product-modal-fields"><label>Category<select name="category" defaultValue="Supplies">{expenseCategories.map((category) => <option key={category}>{category}</option>)}</select></label><label>Amount<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" /></label></div><label>Date<input name="date" type="date" required defaultValue={period === 'Daily' ? selectedDate : localDateKey()} /></label><div className="product-modal-actions"><button type="button" className="secondary-small" onClick={() => setIsExpenseFormOpen(false)}>Cancel</button><button type="submit" className="primary-small"><Plus size={15} /> Save expense</button></div></form></section></div>}
    </div>
  )
}

function AddProductModal({ isOpen, onClose, onAdd }: { isOpen: boolean; onClose: () => void; onAdd: (details: NewProductDetails) => void }) {
  const [imageError, setImageError] = useState('')
  if (!isOpen) return null

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="product-modal" role="dialog" aria-modal="true" aria-labelledby="add-product-title">
        <div className="product-modal-heading">
          <div><span className="eyebrow">MENU SETUP</span><h2 id="add-product-title">Add product</h2></div>
          <button type="button" className="icon-button" aria-label="Close add product dialog" onClick={onClose}><X size={16} /></button>
        </div>
        <form className="add-product-form" onSubmit={(event) => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          const name = String(values.get('name') ?? '').trim()
          const category = String(values.get('category') ?? 'Extras') as Category
          const price = Number(values.get('price'))
          const cost = Number(values.get('cost'))
          if (!name || !Number.isFinite(price) || price <= 0 || !Number.isFinite(cost) || cost < 0) return
          const addProduct = (image?: string) => {
            onAdd({ name, category, price, cost, image })
            onClose()
          }
          const imageFile = values.get('image')
          if (imageFile instanceof File && imageFile.size > 0) {
            setImageError('')
            const reader = new FileReader()
            reader.onload = () => addProduct(String(reader.result ?? ''))
            reader.onerror = () => setImageError('Could not read this image. Choose another file.')
            reader.readAsDataURL(imageFile)
            return
          }
          addProduct()
        }}>
          <label>Product name<input name="name" autoFocus required pattern=".*\S.*" title="Enter at least one non-space character." maxLength={80} placeholder="e.g. Beef Bulalo Special" /></label>
          <label>Category<select name="category" defaultValue="Extras">{categories.filter((category) => category !== 'All').map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
          <label>Product image (optional)<input name="image" type="file" accept="image/*" onChange={() => setImageError('')} /></label>
          {imageError && <span className="form-error" role="alert">{imageError}</span>}
          <div className="product-modal-fields">
            <label>Selling price<input name="price" type="number" min="0.01" step="0.01" required placeholder="0.00" /></label>
            <label>Food cost<input name="cost" type="number" min="0" step="0.01" required placeholder="0.00" /></label>
          </div>
          <div className="product-modal-actions"><button type="button" className="secondary-small" onClick={onClose}>Cancel</button><button type="submit" className="primary-small"><Plus size={15} /> Add product</button></div>
        </form>
      </section>
    </div>
  )
}

function InventoryView() {
  const [workbooks, setWorkbooks] = useState<InventoryWorkbook[]>(loadInventoryWorkbooks)
  const [activeWorkbookId, setActiveWorkbookId] = useState<string | null>(null)
  const [additionalRows, setAdditionalRows] = useState(0)
    const [cellSelection, setCellSelection] = useState<CellSelection | null>(null)
  const [ribbonTab, setRibbonTab] = useState<'Home' | 'Insert'>('Home')
  const [importError, setImportError] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const activeWorkbook = workbooks.find((workbook) => workbook.id === activeWorkbookId)
  const sheets = activeWorkbook?.sheets ?? []
  const activeSheetId = activeWorkbook?.activeSheetId ?? ''
  const activeSheet = activeWorkbook?.sheets.find((sheet) => sheet.id === activeSheetId) ?? initialInventorySheets[0]
  const visibleRowCount = activeWorkbook ? Math.max(20 + additionalRows, activeSheet.cells.length + 20) : 0
  const visibleColumnCount = activeWorkbook ? Math.max(activeSheet.columnCount, ...activeSheet.cells.map((row) => row.length)) : 0
  const resizeSession = useRef<{ columnIndex: number; pointerId: number; startX: number; startWidth: number } | null>(null)
  const columnLongPressTimer = useRef<number | null>(null)
  const inventoryGridRef = useRef<HTMLDivElement>(null)
  const stickyScrollRef = useRef<HTMLDivElement>(null)
  const [stickyScrollBounds, setStickyScrollBounds] = useState({ left: 0, top: 0, width: 0, contentWidth: 0, gridVisible: false })
  const [resizingColumn, setResizingColumn] = useState<number | null>(null)
  const [columnActionIndex, setColumnActionIndex] = useState<number | null>(null)

  useEffect(() => {
    localStorage.setItem('apag.inventoryWorkbooks', JSON.stringify(workbooks))
  }, [workbooks])

  useEffect(() => {
    const grid = inventoryGridRef.current
    const table = grid?.querySelector('table')
    if (!activeWorkbookId || !grid || !table) return

    const updateBounds = () => {
      const bounds = grid.getBoundingClientRect()
      const barHeight = 17
      const next = {
        left: bounds.left + grid.clientLeft,
        top: Math.min(window.innerHeight - barHeight, bounds.bottom),
        width: grid.clientWidth,
        contentWidth: grid.scrollWidth,
        gridVisible: bounds.bottom > 0 && bounds.top < window.innerHeight,
      }
      setStickyScrollBounds((current) => current.left === next.left && current.top === next.top && current.width === next.width && current.contentWidth === next.contentWidth && current.gridVisible === next.gridVisible ? current : next)
    }

    const observer = new ResizeObserver(updateBounds)
    observer.observe(grid)
    observer.observe(table)
    window.addEventListener('resize', updateBounds)
    window.addEventListener('scroll', updateBounds, { passive: true })
    updateBounds()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateBounds)
      window.removeEventListener('scroll', updateBounds)
    }
  }, [activeWorkbookId, activeSheet?.columnWidths, visibleColumnCount])

  function updateWorkbook(update: (workbook: InventoryWorkbook) => InventoryWorkbook) {
    if (!activeWorkbookId) return
    setWorkbooks((current) => current.map((workbook) => workbook.id === activeWorkbookId ? update(workbook) : workbook))
  }

  function updateSheets(update: (sheets: InventorySheet[]) => InventorySheet[]) {
    updateWorkbook((workbook) => ({ ...workbook, sheets: update(workbook.sheets) }))
  }

  function setSheets(update: InventorySheet[] | ((current: InventorySheet[]) => InventorySheet[])) {
    updateSheets((current) => typeof update === 'function' ? update(current) : update)
  }

  function selectSheet(sheetId: string) {
    updateWorkbook((workbook) => ({ ...workbook, activeSheetId: sheetId }))
    setCellSelection(null)
  }

  function setActiveSheetId(sheetId: string) {
    selectSheet(sheetId)
  }

  function selectCell(row: number, column: number, extend: boolean) {
    const existingMerge = activeSheet.mergedCells.find((merge) => merge.row === row && column >= merge.startColumn && column <= merge.endColumn)
    const targetStart = existingMerge?.startColumn ?? column
    const targetEnd = existingMerge?.endColumn ?? column
    if (extend && cellSelection?.row === row) {
      const anchorColumn = cellSelection.anchorColumn
      setCellSelection({ row, anchorColumn, startColumn: Math.min(anchorColumn, targetStart), endColumn: Math.max(anchorColumn, targetEnd) })
      return
    }
    setCellSelection({ row, anchorColumn: targetStart, startColumn: targetStart, endColumn: targetEnd })
  }

  function mergeSelectedCells() {
    if (!cellSelection || cellSelection.startColumn === cellSelection.endColumn) return
    const { row, startColumn, endColumn } = cellSelection
    const currentRow = activeSheet.cells[row] ?? []
    const hasOtherValues = currentRow.slice(startColumn + 1, endColumn + 1).some((value) => value.trim())
    if (hasOtherValues && !window.confirm('Keep only the leftmost cell value and merge these cells?')) return
    updateSheets((current) => current.map((sheet) => {
      if (sheet.id !== activeSheet.id) return sheet
      const cells = sheet.cells.map((values) => [...values])
      while (cells.length <= row) cells.push([])
      while (cells[row].length <= endColumn) cells[row].push('')
      for (let column = startColumn + 1; column <= endColumn; column += 1) cells[row][column] = ''
      const remainingMerges = sheet.mergedCells.filter((merge) => merge.row !== row || merge.endColumn < startColumn || merge.startColumn > endColumn)
      return { ...sheet, cells, mergedCells: [...remainingMerges, { row, startColumn, endColumn }] }
    }))
  }

  function unmergeSelectedCells() {
    if (!cellSelection) return
    updateSheets((current) => current.map((sheet) => sheet.id !== activeSheet.id ? sheet : {
      ...sheet,
      mergedCells: sheet.mergedCells.filter((merge) => merge.row !== cellSelection.row || merge.endColumn < cellSelection.startColumn || merge.startColumn > cellSelection.endColumn),
    }))
  }

  function syncHorizontalScroll(source: HTMLDivElement | null, target: HTMLDivElement | null) {
    if (source && target && Math.abs(source.scrollLeft - target.scrollLeft) > 1) target.scrollLeft = source.scrollLeft
  }

  function updateCell(rowIndex: number, columnIndex: number, value: string) {
    setSheets((current) => current.map((sheet) => {
      if (sheet.id !== activeSheet.id) return sheet
      const cells = sheet.cells.map((row) => [...row])
      while (cells.length <= rowIndex) cells.push([])
      while (cells[rowIndex].length <= columnIndex) cells[rowIndex].push('')
      cells[rowIndex][columnIndex] = value
      const columnWidths = [...sheet.columnWidths]
      while (columnWidths.length <= columnIndex) columnWidths.push(100)
      if (rowIndex === 0) {
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        const inputFont = getComputedStyle(document.documentElement).getPropertyValue('--sans').trim()
        if (context) context.font = `11px ${inputFont}`
        const textWidth = context?.measureText(value).width ?? value.length * 7.2
        const oneLetterGap = context?.measureText('a').width ?? 7.2
        const contentWidth = Math.min(600, Math.ceil(textWidth + 12 + oneLetterGap))
        columnWidths[columnIndex] = Math.max(100, contentWidth)
      }
      return { ...sheet, cells, columnWidths }
    }))
  }

  function updateColumnWidth(columnIndex: number, width: number) {
    setSheets((current) => current.map((sheet) => {
      if (sheet.id !== activeSheet.id) return sheet
      const columnWidths = [...sheet.columnWidths]
      while (columnWidths.length <= columnIndex) columnWidths.push(100)
      columnWidths[columnIndex] = Math.max(56, Math.min(600, width))
      return { ...sheet, columnWidths }
    }))
  }

  const applyResizeWidth = useEffectEvent((columnIndex: number, width: number) => updateColumnWidth(columnIndex, width))

  function beginColumnResize(event: React.PointerEvent<HTMLButtonElement>, columnIndex: number) {
    event.preventDefault()
    if (!activeWorkbook) return
    cancelColumnLongPress()
    resizeSession.current = { columnIndex, pointerId: event.pointerId, startX: event.clientX, startWidth: activeSheet.columnWidths[columnIndex] ?? 100 }
    setResizingColumn(columnIndex)
  }

  useEffect(() => {
    if (resizingColumn === null) return
    const move = (event: PointerEvent) => {
      const session = resizeSession.current
      if (session?.pointerId === event.pointerId) applyResizeWidth(session.columnIndex, session.startWidth + event.clientX - session.startX)
    }
    const end = (event: PointerEvent) => {
      if (resizeSession.current?.pointerId !== event.pointerId) return
      resizeSession.current = null
      setResizingColumn(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [resizingColumn])

  function resizeColumnFromKeyboard(event: React.KeyboardEvent<HTMLButtonElement>, columnIndex: number) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    updateColumnWidth(columnIndex, (activeSheet.columnWidths[columnIndex] ?? 100) + (event.key === 'ArrowRight' ? 10 : -10))
  }

  function addRows() {
    setAdditionalRows((current) => current + 20)
  }

  function addColumns() {
    if (activeWorkbook) setSheets((current) => current.map((sheet) => sheet.id === activeSheet.id ? { ...sheet, columnCount: sheet.columnCount + 5 } : sheet))
  }

  function startColumnLongPress(event: React.PointerEvent<HTMLTableCellElement>, columnIndex: number) {
    if (columnIndex < 26) return
    const target = event.target
    if (target instanceof Element && target.closest('.column-resize-handle, .column-remove-button')) return
    if (columnLongPressTimer.current !== null) window.clearTimeout(columnLongPressTimer.current)
    columnLongPressTimer.current = window.setTimeout(() => {
      setColumnActionIndex(columnIndex)
      columnLongPressTimer.current = null
    }, 550)
  }

  function cancelColumnLongPress() {
    if (columnLongPressTimer.current !== null) window.clearTimeout(columnLongPressTimer.current)
    columnLongPressTimer.current = null
  }

  function removeColumn(columnIndex: number) {
    if (!activeWorkbook) return
    if (columnIndex < 26) return
    const hasValues = activeSheet.cells.some((row) => Boolean(row[columnIndex]?.trim()))
    if (hasValues && !window.confirm(`Remove column ${spreadsheetColumnName(columnIndex)} and its contents?`)) {
      setColumnActionIndex(null)
      return
    }
    setSheets((current) => current.map((sheet) => sheet.id === activeSheet.id ? {
      ...sheet,
      cells: sheet.cells.map((row) => row.filter((_, index) => index !== columnIndex)),
      columnWidths: sheet.columnWidths.filter((_, index) => index !== columnIndex),
      columnCount: Math.max(26, sheet.columnCount - 1),
      mergedCells: sheet.mergedCells.flatMap((merge) => {
        if (columnIndex > merge.endColumn) return [merge]
        if (columnIndex < merge.startColumn) return [{ ...merge, startColumn: merge.startColumn - 1, endColumn: merge.endColumn - 1 }]
        const endColumn = merge.endColumn - 1
        return endColumn > merge.startColumn ? [{ ...merge, endColumn }] : []
      }),
    } : sheet))
    setColumnActionIndex(null)
  }

  function addSheet() {
    if (!activeWorkbook) return
    let number = sheets.length + 1
    while (sheets.some((sheet) => sheet.name.toLowerCase() === `sheet ${number}`.toLowerCase())) number += 1
    const sheet: InventorySheet = { id: crypto.randomUUID(), name: `Sheet ${number}`, cells: [], columnWidths: [], columnCount: 26, mergedCells: [] }
    setSheets((current) => [...current, sheet])
    setActiveSheetId(sheet.id)
  }

  function removeSheet() {
    if (!activeWorkbook) return
    if (sheets.length <= 1 || !window.confirm(`Delete “${activeSheet.name}” and all its inventory items?`)) return
    const remaining = sheets.filter((sheet) => sheet.id !== activeSheet.id)
    setSheets(remaining)
    setActiveSheetId(remaining[0].id)
  }

  function updateSheetName(name: string) {
    if (activeWorkbook) setSheets((current) => current.map((sheet) => sheet.id === activeSheet.id ? { ...sheet, name } : sheet))
  }

  async function exportInventory() {
    if (!activeWorkbook) return
    const XLSX = await import('@e965/xlsx')
    const workbook = XLSX.utils.book_new()
    const usedNames = new Set<string>()
    sheets.forEach((sheet, index) => {
      const baseName = sheet.name.trim().replace(/[\x5B\x5D:*?\x2F\\]/g, ' ').slice(0, 31) || `Sheet ${index + 1}`
      let worksheetName = baseName
      let suffix = 2
      while (usedNames.has(worksheetName.toLowerCase())) {
        const ending = ` (${suffix})`
        worksheetName = `${baseName.slice(0, 31 - ending.length)}${ending}`
        suffix += 1
      }
      usedNames.add(worksheetName.toLowerCase())
      const worksheet = XLSX.utils.aoa_to_sheet(sheet.cells.length ? sheet.cells : [[]])
      worksheet['!merges'] = sheet.mergedCells.map((merge) => ({ s: { r: merge.row, c: merge.startColumn }, e: { r: merge.row, c: merge.endColumn } }))
      const columnCount = Math.max(sheet.columnCount, ...sheet.cells.map((row) => row.length))
      worksheet['!cols'] = Array.from({ length: columnCount }, (_, columnIndex) => {
        const width = sheet.columnWidths[columnIndex] ?? 100
        return { wpx: width, wch: Math.max(1, (width - 5) / 7) }
      })
      XLSX.utils.book_append_sheet(workbook, worksheet, worksheetName)
    })
    const fileName = activeWorkbook.name.trim().replace(/[<>:"/\\|?*]/g, '-').trim() || 'inventory'
    XLSX.writeFile(workbook, `${fileName}.xlsx`)
  }

  function createWorkbook() {
    let name = 'Inventory'
    let suffix = 2
    while (workbooks.some((workbook) => workbook.name.toLowerCase() === name.toLowerCase())) name = `Inventory ${suffix++}`
    const sheet: InventorySheet = { id: crypto.randomUUID(), name: 'Sheet1', cells: [], columnWidths: [], columnCount: 26, mergedCells: [] }
    const workbook: InventoryWorkbook = { id: crypto.randomUUID(), name, sheets: [sheet], activeSheetId: sheet.id }
    setWorkbooks((current) => [...current, workbook])
    setActiveWorkbookId(workbook.id)
    setAdditionalRows(0)
  }

  function removeWorkbook(workbook: InventoryWorkbook) {
    if (window.confirm(`Remove workbook “${workbook.name}” and all its sheets?`)) {
      setWorkbooks((current) => current.filter((entry) => entry.id !== workbook.id))
    }
  }

  async function importWorkbook(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setImportError('')
    try {
      const XLSX = await import('@e965/xlsx')
      const imported = XLSX.read(await file.arrayBuffer(), { type: 'array', cellStyles: true })
      const importedSheets: InventorySheet[] = imported.SheetNames.map((sheetName) => {
        const worksheet = imported.Sheets[sheetName]
        const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '' }) as unknown[][]
        const cells = rows.map((row) => row.map((cell) => String(cell ?? '')))
        const importedColumns = worksheet['!cols'] ?? []
        const columnCount = Math.max(26, importedColumns.length, cells.reduce((count, row) => Math.max(count, row.length), 0))
        const columnWidths = Array.from({ length: columnCount }, (_, index) => {
          const column = importedColumns[index]
          const width = column?.wpx ?? (column?.wch ? column.wch * 7 + 5 : 100)
          return Math.max(56, Math.min(600, Math.round(width)))
        })
        const mergedCells = (worksheet['!merges'] ?? []).filter((merge) => merge.s.r === merge.e.r && merge.e.c > merge.s.c).map((merge) => ({ row: merge.s.r, startColumn: merge.s.c, endColumn: merge.e.c }))
        return { id: crypto.randomUUID(), name: sheetName.slice(0, 31) || 'Sheet', cells, columnWidths, columnCount, mergedCells }
      })
      if (!importedSheets.length) throw new Error('The workbook contains no worksheets.')
      const name = file.name.replace(/\.(xlsx|xls|csv)$/i, '') || 'Imported workbook'
      const workbook: InventoryWorkbook = { id: crypto.randomUUID(), name, sheets: importedSheets, activeSheetId: importedSheets[0].id }
      setWorkbooks((current) => [...current, workbook])
      setActiveWorkbookId(workbook.id)
    } catch {
      setImportError('Could not open that Excel file. Try an .xlsx, .xls, or .csv file.')
    }
  }

  function renameWorkbook(name: string) {
    if (!activeWorkbook) return
    setWorkbooks((current) => current.map((workbook) => workbook.id === activeWorkbook.id ? { ...workbook, name } : workbook))
  }

  return (
    <div className="management-view inventory-view">
      {!activeWorkbook ? <section className="inventory-library">
        <div className="view-toolbar"><div><span className="eyebrow">WORKBOOK FILES</span><h2>Inventory</h2></div><div className="inventory-actions"><button className="secondary-small" onClick={() => importInputRef.current?.click()}><FileText size={15} /> Import Excel</button><button className="primary-small" onClick={createWorkbook}><Plus size={16} /> New workbook</button><input ref={importInputRef} className="inventory-file-input" type="file" accept=".xlsx,.xls,.csv" aria-label="Import Excel workbook" onChange={(event) => void importWorkbook(event)} /></div></div>
        {importError && <div className="inventory-import-error" role="alert">{importError}</div>}
        {workbooks.length ? <div className="inventory-workbook-grid">{workbooks.map((workbook) => <article className="inventory-workbook-card" key={workbook.id}><button className="inventory-workbook-open" onClick={() => { setCellSelection(null); setActiveWorkbookId(workbook.id); setAdditionalRows(0) }}><span className="inventory-file-mark"><FileText size={22} /></span><span className="inventory-workbook-copy"><strong>{workbook.name}</strong><small>{workbook.sheets.length} {workbook.sheets.length === 1 ? 'sheet' : 'sheets'}</small></span><ArrowUpRight size={16} /></button><button className="remove-product inventory-workbook-delete" title={`Remove workbook ${workbook.name}`} aria-label={`Remove workbook ${workbook.name}`} onClick={() => removeWorkbook(workbook)}><Trash2 size={15} /></button></article>)}</div> : <div className="inventory-library-empty"><span className="inventory-file-mark"><FileText size={24} /></span><strong>No workbooks yet</strong><span>Create a blank workbook or import an Excel file.</span><button className="primary-small" onClick={createWorkbook}><Plus size={15} /> New workbook</button></div>}
      </section> : <>
        <div className="inventory-workbook-toolbar"><button className="secondary-small" onClick={() => { setCellSelection(null); setActiveWorkbookId(null) }}><ArrowLeft size={15} /> All files</button><input className="inventory-workbook-title" aria-label="Workbook name" value={activeWorkbook.name} maxLength={80} onChange={(event) => renameWorkbook(event.target.value)} /><div className="inventory-actions"><button className="export-button" onClick={exportInventory}><FileText size={15} /> Export workbook</button></div>
        </div>
        <section className="inventory-ribbon" aria-label="Workbook tools">
          <div className="inventory-ribbon-tabs" role="tablist" aria-label="Workbook ribbon tabs">
            {(['Home', 'Insert'] as const).map((tab) => <button key={tab} role="tab" aria-selected={ribbonTab === tab} className={ribbonTab === tab ? 'active' : ''} onClick={() => setRibbonTab(tab)}>{tab}</button>)}
          </div>
          <div className="inventory-ribbon-content" role="tabpanel" aria-label={`${ribbonTab} tools`}>
            {ribbonTab === 'Home' ? <div className="inventory-ribbon-group"><button className="secondary-small" disabled={!cellSelection || cellSelection.startColumn === cellSelection.endColumn} title="Select a cell, then Shift-click another cell in the same row" onClick={mergeSelectedCells}>Merge cells</button><button className="secondary-small" disabled={!cellSelection || !activeSheet.mergedCells.some((merge) => merge.row === cellSelection.row && merge.endColumn >= cellSelection.startColumn && merge.startColumn <= cellSelection.endColumn)} onClick={unmergeSelectedCells}>Unmerge cells</button><span>Cells</span></div>
              : <div className="inventory-ribbon-group"><button className="secondary-small" onClick={addSheet}><Plus size={15} /> Sheet</button><button className="secondary-small" onClick={addRows}><Plus size={15} /> Rows</button><button className="secondary-small" onClick={addColumns}><Plus size={15} /> Columns</button><span>Insert</span></div>}
          </div>
        </section>
        <div className="inventory-sheet-tabs" role="tablist" aria-label="Inventory sheets">{sheets.map((sheet) => <button key={sheet.id} role="tab" aria-selected={sheet.id === activeSheet.id} className={`inventory-sheet-tab ${sheet.id === activeSheet.id ? 'active' : ''}`} onClick={() => selectSheet(sheet.id)}>{sheet.name || 'Untitled sheet'}</button>)}</div>
        <div className="inventory-sheet-name-row"><label htmlFor="inventory-sheet-name">SHEET NAME</label><input id="inventory-sheet-name" value={activeSheet.name} maxLength={31} onChange={(event) => updateSheetName(event.target.value)} aria-label="Edit sheet name" /><button className="remove-product" title="Delete sheet" aria-label={`Delete ${activeSheet.name}`} disabled={sheets.length <= 1} onClick={removeSheet}><Trash2 size={15} /></button></div>
        <div ref={inventoryGridRef} className="table-wrap inventory-grid-scroll" onScroll={(event) => syncHorizontalScroll(event.currentTarget, stickyScrollRef.current)}><table className="products-table inventory-table">
          <colgroup><col style={{ width: '42px' }} />{Array.from({ length: visibleColumnCount }, (_, columnIndex) => <col key={columnIndex} style={{ width: `${activeSheet.columnWidths[columnIndex] ?? 100}px` }} />)}</colgroup>
          <thead><tr><th className="inventory-grid-corner" /><>{Array.from({ length: visibleColumnCount }, (_, columnIndex) => <th key={columnIndex} className={`inventory-column-header ${resizingColumn === columnIndex ? 'resizing' : ''}`} title={columnIndex < 26 ? 'Columns A-Z cannot be deleted' : `Hold to remove column ${spreadsheetColumnName(columnIndex)}`} onPointerDown={(event) => startColumnLongPress(event, columnIndex)} onPointerUp={cancelColumnLongPress} onPointerCancel={cancelColumnLongPress} onPointerLeave={cancelColumnLongPress}><span>{spreadsheetColumnName(columnIndex)}</span>{columnIndex >= 26 && columnActionIndex === columnIndex && <button type="button" className="column-remove-button" title={`Remove column ${spreadsheetColumnName(columnIndex)}`} aria-label={`Remove column ${spreadsheetColumnName(columnIndex)}`} onPointerDown={(event) => event.stopPropagation()} onClick={() => removeColumn(columnIndex)}><X size={11} /></button>}<button type="button" className="column-resize-handle" title={`Resize column ${spreadsheetColumnName(columnIndex)}`} aria-label={`Resize column ${spreadsheetColumnName(columnIndex)}`} onPointerDown={(event) => beginColumnResize(event, columnIndex)} onKeyDown={(event) => resizeColumnFromKeyboard(event, columnIndex)} /></th>)}</></tr></thead>
          <tbody>{Array.from({ length: visibleRowCount }, (_, rowIndex) => <tr key={rowIndex}><th className="inventory-row-number" scope="row">{rowIndex + 1}</th>{Array.from({ length: visibleColumnCount }, (_, columnIndex) => {
            const merged = activeSheet.mergedCells.find((range) => range.row === rowIndex && columnIndex >= range.startColumn && columnIndex <= range.endColumn)
            if (merged && columnIndex > merged.startColumn) return null
            const isSelected = cellSelection?.row === rowIndex && cellSelection.startColumn <= columnIndex && cellSelection.endColumn >= (merged?.endColumn ?? columnIndex)
            return <td key={columnIndex} colSpan={merged ? merged.endColumn - merged.startColumn + 1 : 1} className={isSelected ? 'spreadsheet-cell-selected' : ''}><input className="inventory-cell-input" aria-label={`Cell ${spreadsheetColumnName(columnIndex)}${rowIndex + 1}`} value={activeSheet.cells[rowIndex]?.[columnIndex] ?? ''} onClick={(event) => selectCell(rowIndex, columnIndex, event.shiftKey)} onChange={(event) => updateCell(rowIndex, columnIndex, event.target.value)} /></td>
          })}</tr>)}</tbody>
        </table></div>
        {activeWorkbook && stickyScrollBounds.gridVisible && stickyScrollBounds.contentWidth > stickyScrollBounds.width + 1 && <div ref={stickyScrollRef} className="inventory-sticky-scroll" role="region" aria-label="Scroll inventory columns" tabIndex={0} style={{ left: stickyScrollBounds.left, top: stickyScrollBounds.top, width: stickyScrollBounds.width }} onScroll={(event) => syncHorizontalScroll(event.currentTarget, inventoryGridRef.current)}><div style={{ width: stickyScrollBounds.contentWidth, height: 1 }} /></div>}
      </>}
    </div>
  )
}

function TransactionsView({ transactions }: { transactions: Transaction[] }) {
  const total = transactions.reduce((sum, transaction) => sum + transaction.total, 0)

  async function exportTransactions() {
    const XLSX = await import('@e965/xlsx')
    const rows = [
      ['Order', 'Date', 'Time', 'Item count', 'Items', 'Cashier', 'Payment method', 'Total', 'Status'],
      ...transactions.map((transaction) => [
        transaction.id,
        transaction.date,
        transaction.time,
        transaction.items,
        transaction.itemDetails?.join('; ') ?? '',
        transaction.cashier,
        transaction.method,
        transaction.total.toFixed(2),
        transaction.status,
      ]),
    ]
    const worksheet = XLSX.utils.aoa_to_sheet(rows)
    worksheet['!cols'] = [
      { wch: 16 }, { wch: 15 }, { wch: 14 }, { wch: 14 },
      { wch: 52 }, { wch: 22 }, { wch: 20 }, { wch: 14 }, { wch: 12 },
    ]
    if (worksheet['!ref']) worksheet['!autofilter'] = { ref: worksheet['!ref'] }
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Transactions')
    XLSX.writeFile(workbook, `transactions-${localDateKey()}.xlsx`)
  }

  return (
    <div className="management-view">
      <div className="view-toolbar">
        <div><span className="eyebrow">EVERY ORDER, ACCOUNTED FOR</span><h2>Transactions</h2></div>
        <button className="export-button" onClick={exportTransactions} disabled={!transactions.length}><FileText size={15} /> Export report</button>
      </div>
      <div className="transaction-summary">
        <span><small>TODAY’S ORDERS</small><strong>{transactions.length + 69}</strong></span>
        <span><small>RECENT SALES</small><strong>{currency(total)}</strong></span>
        <span className="transaction-live"><i /> Live register</span>
      </div>
      <div className="table-wrap">
        <table className="products-table transactions-table">
          <thead>
            <tr>
              <th>ORDER</th>
              <th>TIME</th>
              <th>ITEMS</th>
              <th>CASHIER</th>
              <th>PAYMENT</th>
              <th>TOTAL</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>{transactions.map((transaction) => <tr key={transaction.id}><td><strong className="order-id">{transaction.id}</strong></td><td>{transaction.time}</td><td>{transaction.items}</td><td>{transaction.cashier}</td><td><span className="payment-method"><span>{transaction.method === 'Cash' ? <Banknote size={14} /> : transaction.method === 'Card' ? <CreditCard size={14} /> : <WalletCards size={14} />}</span>{transaction.method}</span></td><td><strong>{currency(transaction.total)}</strong></td><td><span className="paid-status"><Check size={12} /> {transaction.status}</span></td></tr>)}</tbody></table>
        </div>
        <div className="table-bottom">
          <span>Showing {transactions.length} most recent orders</span>
          <button className="text-button">All transactions <ArrowUpRight size={14} /></button>
        </div>
    </div>
  )
}

export default App
