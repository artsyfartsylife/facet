import { Game } from './game.js';

const canvas = document.getElementById('view');
const game = new Game(canvas);
game.start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
