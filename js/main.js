import { Game } from './game.js';

const canvas = document.getElementById('view');
const game = new Game(canvas);
game.start();

// Updates: a new service worker takes over at once (skipWaiting + claim in
// sw.js) and the page reloads onto the new build. Re-check whenever the
// home-screen app comes back to the front.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  });
}
