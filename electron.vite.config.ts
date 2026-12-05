import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'electron/main.ts') } }
    },
    resolve: { alias: { '@shared': resolve(__dirname, 'shared') } }
  },
  preload: {
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'electron/preload.ts'), webview: resolve(__dirname, 'electron/webPreload.ts'), vision: resolve(__dirname, 'electron/visionPreload.ts') } }
    },
    resolve: { alias: { '@shared': resolve(__dirname, 'shared') } }
  },
  renderer: {
    root: __dirname,
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'index.html'), vision: resolve(__dirname, 'vision.html') } }
    },
    resolve: {
      alias: { '@': resolve(__dirname, 'src'), '@shared': resolve(__dirname, 'shared') }
    },
    plugins: [react(), tailwindcss()]
  }
})
