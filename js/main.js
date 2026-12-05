// Updates: a new service worker takes over at once (skipWaiting + claim in
// sw.js) and the page reloads onto the new build. Re-check whenever the
// home-screen app comes back to the front. Set up first, so a fixed build can
// always arrive even if this one fails to start.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    })
    .catch(() => {});
}

function showError(e) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = "Facet couldn't start: " + ((e && e.message) || e);
  t.classList.add('show');
}

import('./game.js')
  .then(({ Game }) => {
    const game = new Game(document.getElementById('view'));
    game.start();
  })
  .catch(showError);
