import { fileURLToPath } from 'node:url'
import { defineProject } from 'vitest/config'

// The engine imports hashi.cash's own modules, which use the site's `@/` alias.
export default defineProject({
  resolve: { alias: { '@': fileURLToPath(new URL('../web', import.meta.url)) } },
  test: { name: 'mcp', include: ['engine/**/*.test.ts'] },
})
