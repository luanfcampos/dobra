import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  base: '/app/',
  plugins: [react(), tailwindcss()],
  build: { assetsInlineLimit: 0 },
  server: {
    proxy: { '/v1': 'http://127.0.0.1:3000' },
  },
})
