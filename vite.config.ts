import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react'; // ou @vitejs/plugin-react-swc, mantenha o que já está no seu arquivo
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'icons/*.png'],
      manifest: {
        name: 'Barbershop - Agendamento',
        short_name: 'Barbershop',
        description: 'Agende seu horário na barbearia de forma rápida e prática.',
        theme_color: '#111111', // Cor da barra superior no celular (ajuste para a cor principal do seu tema)
        background_color: '#111111', // Cor da tela de abertura (splash screen)
        display: 'standalone', // Faz abrir sem a barra de endereço do navegador, igual app nativo
        start_url: '/',
        icons: [
          {
            src: '/icons/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
});