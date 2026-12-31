import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function tenoriLiveSyncPlugin(): Plugin {
  return {
    name: 'tenori-live-sync',
    configureServer(server) {
      server.ws.on('tenori:sync', (data) => {
        server.ws.send('tenori:sync', data);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tenoriLiveSyncPlugin()],
  base: './',
});
