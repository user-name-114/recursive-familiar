import { defineConfig } from 'vite';

// 端口固定 + strictPort：截图脚本与读数脚本依赖固定地址，
// 端口被占用时直接报错，而不是悄悄换端口导致"截到别的服务"。
export default defineConfig({
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
