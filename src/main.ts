import { GameApp } from './view/GameApp';

declare global {
  interface Window {
    __FARM_GAME__?: GameApp;
  }
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const app = new GameApp(canvas);
window.__FARM_GAME__ = app;

const params = new URLSearchParams(window.location.search);
if (params.get('capture') === '1') {
  document.body.classList.add('capture-mode');
}
const initLv = Math.max(1, Number(params.get('level') ?? '1') || 1);

app.mount(initLv).catch((err) => {
  console.error('Game mount failed:', err);
});
