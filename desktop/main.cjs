const { app, BrowserWindow, protocol } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'capacitor',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])

const webRoot = path.join(__dirname, '..', 'dist')
const contentTypes = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

async function serveApp(request) {
  const pathname = decodeURIComponent(new URL(request.url).pathname)
  const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1)
  const filePath = path.resolve(webRoot, relativePath)
  const relativeToRoot = path.relative(webRoot, filePath)

  if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
    return new Response('Not found', { status: 404 })
  }

  let contents
  let servedPath = filePath
  try {
    contents = await fs.readFile(filePath)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    servedPath = path.join(webRoot, 'index.html')
    contents = await fs.readFile(servedPath)
  }

  return new Response(contents, {
    headers: {
      'Content-Type': contentTypes[path.extname(servedPath)] || 'application/octet-stream',
    },
  })
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'APAG BULALUHAN',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (app.isPackaged) {
    window.loadURL('capacitor://localhost/')
  } else {
    window.loadURL('http://localhost:5173')
  }
}

app.whenReady().then(() => {
  if (app.isPackaged) {
    protocol.handle('capacitor', serveApp)
  }
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
