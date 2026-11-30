import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig, type Plugin } from 'vite'

const removeOldAndroidServiceWorker: Plugin = {
  name: 'remove-old-android-service-worker',
  apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'sw.js',
      source: `self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await Promise.all((await caches.keys()).map(name => caches.delete(name)));
  await self.registration.unregister();
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  await Promise.all(clients.map(client => client.navigate(client.url)));
})()));`,
    })
  },
}

export default defineConfig(({ mode }) => {
  const androidBuild = mode === 'android'
  const desktopBuild = mode === 'desktop'

  return {
    plugins: [
      react(),
      VitePWA({
        disable: androidBuild || desktopBuild,
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg'],
        manifest: {
          name: 'APAG BULALUHAN',
          short_name: 'APAG BULALUHAN',
          description: 'Offline-capable restaurant point of sale and kitchen manager.',
          theme_color: '#f7f5ef',
          background_color: '#f7f5ef',
          display: 'standalone',
          start_url: '/',
          icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
        },
        workbox: {
          navigateFallback: '/index.html',
          globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        },
      }),
      ...(androidBuild ? [removeOldAndroidServiceWorker] : []),
    ],
    server: {
      proxy: { '/api': 'http://localhost:3000' },
    },
  }
})
