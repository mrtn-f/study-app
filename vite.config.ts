import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { apiHandler } from './server/api';

/** the local API (server/api.ts) on the dev and preview server; data in ~/Library/Application Support/MyStudy */
function localApi(): Plugin {
  return {
    name: 'mystudy-api',
    configureServer: (server) => void server.middlewares.use(apiHandler),
    configurePreviewServer: (server) => void server.middlewares.use(apiHandler),
  };
}

export default defineConfig({
  plugins: [react(), localApi()],
  base: './',
  server: { port: 5183, strictPort: true },
  preview: { port: 4183, strictPort: true },
});
