// Registers the service worker (client/dist/sw.js, made by the PWA plugin in vite.config.ts).
// The plugin adds this script to index.html only (the player page).
// Service workers need https (the Cloudflare tunnel) or localhost; on the plain-http LAN
// fallback the browser refuses them, which is fine: the game still works, just without cache.

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('Service worker not registered', error);
    });
  });
}

registerServiceWorker();
