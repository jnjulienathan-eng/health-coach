import { defineConfig } from 'vitest/config'

// The "@/…" imports from tsconfig.json, which API route tests need.
export default defineConfig({
  resolve: { alias: { '@': import.meta.dirname } },
})
