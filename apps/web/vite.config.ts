import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// In development (`pnpm dev`, on 5180: 5173 is often another project's) the API comes from Laru's service, on 4100 or
// where LARU_API says; open the address `laru open` gives once, on 127.0.0.1, so this browser has its cookie.
export default defineConfig({
  plugins: [react()],
  define: { __LARU_VERSION__: JSON.stringify(version) },
  server: { host: '127.0.0.1', port: 5180, strictPort: true, proxy: { '/api': process.env.LARU_API ?? 'http://127.0.0.1:4100' } },
});
