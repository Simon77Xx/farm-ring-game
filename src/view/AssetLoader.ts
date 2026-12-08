import {
  ALL_DIRS,
  ALL_SIZES,
  ALL_VEHICLE_COLORS,
  FRUIT_ASSET_MAP,
  TRACK_ASSET_URL,
  getCarAssetUrl,
} from '../config/themeConfig';
import type { Dir8, FruitColor, VehicleColor, VehicleSize } from '../core/types';

export interface SpriteFrame {
  image: HTMLImageElement;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

interface AtlasFrameJson {
  sheet: VehicleSize;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CarsAtlasJson {
  sheets: Record<VehicleSize, string>;
  frames: Record<string, AtlasFrameJson>;
}

const CARS_ATLAS_URL = './assets/atlas/cars_atlas.json';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function loadImageWithRetry(url: string, retries = 3): Promise<HTMLImageElement | null> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const targetUrl = attempt === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}r=${attempt}`;
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el.naturalWidth > 0 && el.naturalHeight > 0 ? el : null);
      el.onerror = () => resolve(null);
      el.src = targetUrl;
    });
    if (img) return img;
    if (attempt < retries) {
      await sleep(220 * Math.pow(2, attempt));
    }
  }
  return null;
}

async function fetchJsonWithRetry<T>(url: string, retries = 2): Promise<T | null> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        return (await resp.json()) as T;
      }
    } catch {
      // ignore and retry
    }
    if (attempt < retries) {
      await sleep(200 * (attempt + 1));
    }
  }
  return null;
}

/**
 * 统一资源加载器（图集优先 + 自动重试 + 分批散图兜底）：
 * - 默认加载 3 张车模雪碧图 (cars_S/M/L.png) + cars_atlas.json，将启动期请求数从 250 个降至 14 个；
 * - 彻底避免 CDN/代理高并发丢包导致 L 号大车缺失回退纯色块；
 * - 若单张图集异常，自动按 8 并发限流回退加载对应尺寸的单帧 PNG。
 */
export class AssetLoader {
  private trackImg?: HTMLImageElement;
  private fruitImgs = new Map<FruitColor, HTMLImageElement>();
  private carFrames = new Map<string, SpriteFrame>();
  private loaded = false;

  async loadAll(onProgress?: (ratio: number) => void): Promise<void> {
    if (this.loaded) {
      onProgress?.(1);
      return;
    }

    const fruitEntries = Object.entries(FRUIT_ASSET_MAP) as Array<[FruitColor, string]>;
    // 1 track + 9 fruits + 1 atlas json + 3 atlas sheets = 14 primary units
    const totalUnits = 1 + fruitEntries.length + 1 + ALL_SIZES.length;
    let doneUnits = 0;
    const bump = () => {
      doneUnits = Math.min(totalUnits, doneUnits + 1);
      onProgress?.(doneUnits / totalUnits);
    };

    const trackPromise = loadImageWithRetry(TRACK_ASSET_URL, 3).then((img) => {
      if (img) this.trackImg = img;
      bump();
    });

    const fruitPromises = fruitEntries.map(([color, url]) =>
      loadImageWithRetry(url, 3).then((img) => {
        if (img) this.fruitImgs.set(color, img);
        bump();
      })
    );

    const atlasPromise = (async () => {
      const atlas = await fetchJsonWithRetry<CarsAtlasJson>(CARS_ATLAS_URL, 2);
      bump();
      const missingSizes: VehicleSize[] = [];

      if (atlas && atlas.sheets && atlas.frames) {
        await Promise.all(
          ALL_SIZES.map(async (sz) => {
            const sheetUrl = atlas.sheets[sz];
            const sheetImg = sheetUrl ? await loadImageWithRetry(sheetUrl, 3) : null;
            if (sheetImg) {
              let count = 0;
              for (const [key, fr] of Object.entries(atlas.frames)) {
                if (fr.sheet !== sz) continue;
                if (
                  fr.x >= 0 &&
                  fr.y >= 0 &&
                  fr.w > 0 &&
                  fr.h > 0 &&
                  fr.x + fr.w <= sheetImg.naturalWidth &&
                  fr.y + fr.h <= sheetImg.naturalHeight
                ) {
                  this.carFrames.set(key, {
                    image: sheetImg,
                    sx: fr.x,
                    sy: fr.y,
                    sw: fr.w,
                    sh: fr.h,
                  });
                  count++;
                }
              }
              if (count < ALL_DIRS.length * ALL_VEHICLE_COLORS.length) {
                missingSizes.push(sz);
              }
            } else {
              missingSizes.push(sz);
            }
            bump();
          })
        );
      } else {
        missingSizes.push(...ALL_SIZES);
        for (let i = 0; i < ALL_SIZES.length; i++) bump();
      }

      // 分批低并发补齐任何缺失的单帧散图（保障 240/240 全量就绪）
      if (missingSizes.length > 0) {
        const missingEntries: Array<{ key: string; url: string }> = [];
        for (const s of missingSizes) {
          for (const d of ALL_DIRS) {
            for (const c of ALL_VEHICLE_COLORS) {
              const key = `car:${s}:${d}:${c}`;
              if (!this.carFrames.has(key)) {
                missingEntries.push({ key, url: getCarAssetUrl(s, d, c) });
              }
            }
          }
        }
        const concurrency = 8;
        let cursor = 0;
        const workers = Array.from({ length: Math.min(concurrency, missingEntries.length) }, async () => {
          while (cursor < missingEntries.length) {
            const item = missingEntries[cursor++];
            const img = await loadImageWithRetry(item.url, 3);
            if (img) {
              this.carFrames.set(item.key, {
                image: img,
                sx: 0,
                sy: 0,
                sw: img.naturalWidth,
                sh: img.naturalHeight,
              });
            }
          }
        });
        await Promise.all(workers);
      }
    })();

    await Promise.all([trackPromise, ...fruitPromises, atlasPromise]);
    onProgress?.(1);
    this.loaded = true;
  }

  getTrack(): HTMLImageElement | undefined {
    return this.trackImg;
  }

  getFruit(color: FruitColor): HTMLImageElement | undefined {
    return this.fruitImgs.get(color);
  }

  getCarFrame(size: VehicleSize, dir: Dir8, color: VehicleColor): SpriteFrame | undefined {
    return this.carFrames.get(`car:${size}:${dir}:${color}`);
  }

  drawCar(
    ctx: CanvasRenderingContext2D,
    size: VehicleSize,
    dir: Dir8,
    color: VehicleColor,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): boolean {
    const fr = this.getCarFrame(size, dir, color);
    if (!fr) return false;
    ctx.drawImage(fr.image, fr.sx, fr.sy, fr.sw, fr.sh, dx, dy, dw, dh);
    return true;
  }

  /** 返回加载统计，便于运行时检查零缺失 */
  getStats(): { carFrames: number; expectedCarFrames: number; fruits: number; hasTrack: boolean } {
    return {
      carFrames: this.carFrames.size,
      expectedCarFrames: ALL_SIZES.length * ALL_DIRS.length * ALL_VEHICLE_COLORS.length,
      fruits: this.fruitImgs.size,
      hasTrack: Boolean(this.trackImg),
    };
  }
}
