import { getLevelById } from './config/levels';
import { GameApp } from './view/GameApp';

declare global {
  interface Window {
    __FARM_GAME__?: GameApp;
  }
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const statsEl = document.getElementById('core-stats');
const toastEl = document.getElementById('panel-toast');

function setPanelToast(msg: string): void {
  if (toastEl) toastEl.textContent = msg;
}

const app = new GameApp(canvas, () => {
  if (!statsEl) return;
  const s = app.core.buildSnapshot();
  statsEl.innerHTML =
    `关卡: Lv.${s.levelId} (Gen ${s.levelGen})<br/>` +
    `状态: ${s.status} | 倍速: ×${s.speedScale}<br/>` +
    `剩余水果: ${s.remainingTiles}/${s.totalInitialTiles}<br/>` +
    `在轨/候车: ${s.onTrackCount}/${s.maxOnTrack} | ${s.parkedVehicles.length}/${s.parkingSlotCount}<br/>` +
    `容量策略: ${app.core.getCapacityPolicy()}<br/>` +
    `可推进性: ${s.canMakeProgress ? 'YES' : 'NO'} | 动画锁: ${app.animRegistry.activeTaskCount()}`;
});

window.__FARM_GAME__ = app;

// URL 参数支持：?capture=1 纯净录屏模式、?level=2 直接进第2关
const params = new URLSearchParams(window.location.search);
if (params.get('capture') === '1') {
  document.body.classList.add('capture-mode');
}
const initLv = Number(params.get('level') ?? '1') === 2 ? 2 : 1;

app.mount(initLv).catch((err) => {
  console.error('Game mount failed:', err);
});

// 侧边控制台按钮联动
const btnLv1 = document.getElementById('btn-lv1');
const btnLv2 = document.getElementById('btn-lv2');
const btnRestart = document.getElementById('btn-restart');
const btnPolSep = document.getElementById('btn-pol-sep');
const btnPolShr = document.getElementById('btn-pol-shr');
const btnSave = document.getElementById('btn-save');
const btnLoad = document.getElementById('btn-load');
const btnSound = document.getElementById('btn-sound');
const btnPure = document.getElementById('btn-pure');

function syncButtons(): void {
  const lv = app.core.getConfig().levelId;
  btnLv1?.classList.toggle('active', lv === 1);
  btnLv2?.classList.toggle('active', lv === 2);
  const pol = app.core.getCapacityPolicy();
  btnPolSep?.classList.toggle('active', pol === 'Separate');
  btnPolShr?.classList.toggle('active', pol === 'SharedTotal');
}

btnLv1?.addEventListener('click', () => {
  app.switchLevel(1);
  syncButtons();
  setPanelToast('已切换至第 1 关（3圈4色新手关）');
});

btnLv2?.addEventListener('click', () => {
  app.switchLevel(2);
  syncButtons();
  setPanelToast('已切换至第 2 关（7圈8色高难进阶关）');
});

btnRestart?.addEventListener('click', () => {
  app.restartLevel();
  setPanelToast('已重置当前关卡');
});

btnPolSep?.addEventListener('click', () => {
  app.core.setCapacityPolicy('Separate');
  syncButtons();
  setPanelToast('已切换为独立容量模式 (Separate)');
});

btnPolShr?.addEventListener('click', () => {
  app.core.setCapacityPolicy('SharedTotal');
  syncButtons();
  setPanelToast('已切换为共享总额模式 (SharedTotal)');
});

btnSave?.addEventListener('click', () => {
  app.core.saveToHost();
  app.renderer.showBanner('对局进度已存档至本地！', 1.6);
  setPanelToast(`已存档 (${new Date().toLocaleTimeString()})`);
});

btnLoad?.addEventListener('click', () => {
  const ok = app.core.loadFromHost(getLevelById);
  syncButtons();
  setPanelToast(ok ? '读档成功，已完整恢复对局！' : '暂无可用存档');
});

btnSound?.addEventListener('click', () => {
  app.sound.enabled = !app.sound.enabled;
  if (btnSound) btnSound.textContent = `音效：${app.sound.enabled ? '开' : '关'}`;
});

btnPure?.addEventListener('click', () => {
  document.body.classList.toggle('capture-mode');
});
