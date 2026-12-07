import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function webOutputEntryPlugin(): Plugin {
  return {
    name: 'director-studio-web-entry',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const webAsset = bundle['web.html'];
      if (webAsset) {
        webAsset.fileName = 'index.html';
        delete bundle['web.html'];
        bundle['index.html'] = webAsset;
      }
    },
    closeBundle() {
      const logoSrc = resolve(__dirname, 'assets/logo.svg');
      const logoDestDir = resolve(__dirname, 'dist/web/assets');
      if (existsSync(logoSrc)) {
        mkdirSync(logoDestDir, { recursive: true });
        copyFileSync(logoSrc, resolve(logoDestDir, 'logo.svg'));
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), webOutputEntryPlugin()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(__dirname, 'web.html'),
    },
  },
});
