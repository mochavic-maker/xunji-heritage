import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/xunji-heritage/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'apple-touch-icon.png',
        'icons/icon-64.png',
        'icons/icon-180.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'data/world-heritage.json',
        'data/guobao.json',
        'data/shengbao.json',
        'data/forbidden-195.json',
        'data/taiwan-guobao.json',
        'data/japan-kokuhou.json',
        'data/korea-gukbo.json',
        'data/dprk-gukbo.json',
        'data/vietnam-baovat.json',
        'data/map/world.topo.json',
        'data/map/world-admin1.topo.json',
        'data/map/china-provinces.topo.json',
        'data/map/china-cities.topo.json',
      ],
      manifest: {
        name: '寻迹 · 文物与世界遗产打卡手账',
        short_name: '寻迹',
        description: '九大文化遗产名录、微博关联打卡与全球足迹离线地图应用',
        lang: 'zh-CN',
        id: '/xunji-heritage/',
        start_url: '/xunji-heritage/',
        scope: '/xunji-heritage/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F6F3EC',
        theme_color: '#F6F3EC',
        icons: [
          {
            src: '/xunji-heritage/icons/icon-180.png?v=2',
            sizes: '180x180',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/xunji-heritage/icons/icon-192.png?v=2',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/xunji-heritage/icons/icon-512.png?v=2',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/xunji-heritage/icons/icon-512.png?v=2',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json}'],
        globIgnores: ['data/map/counties/*.topo.json'],
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            urlPattern: /\/data\/map\/counties\/[^/]+\.topo\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'xunji-china-counties-v1',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 365 * 24 * 60 * 60,
              },
            },
          },
        ],
      },
    }),
  ],
});
