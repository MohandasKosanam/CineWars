import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { validateProductionApiBase } from './src/lib/apiConfig';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command, mode }) => {
  if (command === 'build' && mode === 'production') {
    const env = loadEnv(mode, __dirname, '');
    const rawBase = process.env.VITE_API_BASE_URL ?? env.VITE_API_BASE_URL;
    const allowHttpLocal =
      (process.env.VITE_ALLOW_INSECURE_API_BASE ?? env.VITE_ALLOW_INSECURE_API_BASE) === '1';
    validateProductionApiBase(rawBase, { allowHttpLocal });
  }

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
          ws: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'framer-motion', 'socket.io-client'],
          },
        },
      },
    },
  };
});
