import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/LARA/',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      input: {
        menu: resolve(__dirname, 'index.html'),
        // CATEGORIAS (Carreras)
        carreras: resolve(__dirname, 'CATEGORIAS/CARRERAS/index.html'),
        carrerasAmateur: resolve(__dirname, 'CATEGORIAS/CARRERAS-AMATEUR/index.html'),
        carrerasPro: resolve(__dirname, 'CATEGORIAS/CARRERAS-PRO/index.html'),
        carrerasPid: resolve(__dirname, 'CATEGORIAS/CARRERAS-PID/index.html'),
        // CATEGORIAS (Sumo)
        megasumo: resolve(__dirname, 'CATEGORIAS/MEGASUMO/index.html'),
        sumoManual: resolve(__dirname, 'CATEGORIAS/SUMO-MANUAL/index.html'),
        sumoQte: resolve(__dirname, 'CATEGORIAS/SUMO-QTE/index.html'),
        sumoAutonomo: resolve(__dirname, 'CATEGORIAS/SUMO-AUTONOMO/index.html'),
        sumo: resolve(__dirname, 'CATEGORIAS/SUMO/index.html'),
        // CATEGORIAS (Fútbol & Laberinto)
        futbol: resolve(__dirname, 'CATEGORIAS/FUTBOL/index.html'),
        laberinto: resolve(__dirname, 'CATEGORIAS/LABERINTO/index.html'),
        laberintoDidactico: resolve(__dirname, 'CATEGORIAS/LABERINTO-DIDACTICO/index.html'),
        laberintoReal: resolve(__dirname, 'CATEGORIAS/LABERINTO-REAL/index.html'),
        // EXTRAS (Editor)
        editor: resolve(__dirname, 'EXTRAS/EDITOR/index.html'),
      },
    },
  },
});
