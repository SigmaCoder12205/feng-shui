import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  server: { fs: { allow: ['..'] } }, // shared/ lives beside web/
})
