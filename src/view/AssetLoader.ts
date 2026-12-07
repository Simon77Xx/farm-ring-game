import {
  ALL_DIRS,
  ALL_SIZES,
  ALL_VEHICLE_COLORS,
  FRUIT_ASSET_MAP,
  TRACK_ASSET_URL,
  getCarAssetUrl,
} from '../config/themeConfig';
import type { Dir8, FruitColor, VehicleColor, VehicleSize } from '../core/types';

export interface SpriteRegion {
  img: HTMLImageElement;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

interface AtlasFrameEntry {
  sheet: VehicleSize;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CarsAtlasManifest {
  sheets: Record<VehicleSize, string>;
  frames: Record<string, AtlasFrameEntry>;
}

const ATLAS_JSON_URL = './assets/atlas/cars_atlas.json';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AssetLoader {
  private images = new Map<string, HTMLImageElement>();
  private atlasSheets = new Map<VehicleSize, HTMLImageElement>();
  private atlasFrames = new Map<string, AtlasFrameEntry>();
  private inflightUrls = new Set<string>();
  private failedCooldown = new Map<string, number>();
  private loaded = false;

  private async loadImageOnce(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
      img.src = url;
    });
  }

  private async loadImageWithRetry(url: string, retries = 3): Promise<HTMLImageElement | null> {
    const delays = [200, 500, 1000];
    for (let attempt = 0; attempt <= retries; attempt++) {
      const reqUrl = attempt === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}r=${attempt}`;
      try {
        return await this.loadImageOnce(reqUrl);
      } catch {
        if (attempt < retries) {
          await sleep(delays[Math.min(attempt, delays.length - 1)]);
        }
      }
    }
    return null;
  }

  private async runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>
  ): Promise<void> {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]);
      }
    });
    await Promise.all(runners);
  }

  private async loadAtlasManifest(): Promise<CarsAtlasManifest | null> {
    const delays = [200, 500, 1000];
    for (let attempt = 0; attempt <= 2; attempt++) {
      try {
        const url = attempt === 0 ? ATLAS_JSON_URL : `${ATLAS_JSON_URL}?r=${attempt}`;
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return (await resp.json()) as CarsAtlasManifest;
      } catch {
        if (attempt < 2) await sleep(delays[attempt]);
      }
    }
    return null;
  }

  private async loadSingleCarFallback(size: VehicleSize): Promise<void> {
    const items: Array<{ key: string; url: string }> = [];
    for (const d of ALL_DIRS) {
      for (const c of ALL_VEHICLE_COLORS) {
        items.push({
          key: `car:${size}:${d}:${c}`,
          url: getCarAssetUrl(size, d, c),
        });
      }
    }
    await this.runWithConcurrency(items, 8, async ({ key, url }) => {
      const img = await this.loadImageWithRetry(url, 3);
      if (img) this.images.set(key, img);
    });
  }

  async loadAll(onProgress?: (ratio: number) => void): Promise<void> {
    if (this.loaded) {
      onProgress?.(1);
      return;
    }

    const manifest = await this.loadAtlasManifest();
    const baseEntries: Array<{ key: string; url: string }> = [
      { key: 'track', url: TRACK_ASSET_URL },
    ];
    for (const [color, url] of Object.entries(FRUIT_ASSET_MAP)) {
      baseEntries.push({ key: `fruit:${color}`, url });
    }

    const totalSteps =
      baseEntries.length + (manifest ? ALL_SIZES.length + 1 : ALL_SIZES.length * ALL_DIRS.length * ALL_VEHICLE_COLORS.length);
    let done = 0;
    const tickProgress = () => {
      done++;
      onProgress?.(Math.min(1, done / Math.max(1, totalSteps)));
    };

    if (manifest) {
      for (const [k, frame] of Object.entries(manifest.frames)) {
        this.atlasFrames.set(k, frame);
      }
      tickProgress();
    }

    await this.runWithConcurrency(baseEntries, 6, async ({ key, url }) => {
      const img = await this.loadImageWithRetry(url, 3);
      if (img) this.images.set(key, img);
      tickProgress();
    });

    if (manifest) {
      const missingSizes: VehicleSize[] = [];
      await Promise.all(
        ALL_SIZES.map(async (sz) => {
          const sheetUrl = manifest.sheets[sz];
          const sheetImg = sheetUrl ? await this.loadImageWithRetry(sheetUrl, 3) : null;
          if (sheetImg) {
            this.atlasSheets.set(sz, sheetImg);
          } else {
            missingSizes.push(sz);
          }
          tickProgress();
        })
      );
      for (const sz of missingSizes) {
        await this.loadSingleCarFallback(sz);
      }
    } else {
      for (const sz of ALL_SIZES) {
        await this.loadSingleCarFallback(sz);
      }
    }

    onProgress?.(1);
    this.loaded = true;
  }

  getTrack(): HTMLImageElement | undefined {
    return this.images.get('track');
  }

  getFruit(color: FruitColor): HTMLImageElement | undefined {
    return this.images.get(`fruit:${color}`);
  }

  getCar(size: VehicleSize, dir: Dir8, color: VehicleColor): SpriteRegion | undefined {
    const key = `car:${size}:${dir}:${color}`;
    const frame = this.atlasFrames.get(key);
    if (frame) {
      const sheetImg = this.atlasSheets.get(frame.sheet);
      if (sheetImg) {
        return {
          img: sheetImg,
          sx: frame.x,
          sy: frame.y,
          sw: frame.w,
          sh: frame.h,
        };
      }
    }

    const single = this.images.get(key);
    if (single) {
      return {
        img: single,
        sx: 0,
        sy: 0,
        sw: single.width,
        sh: single.height,
      };
    }

    // 按需懒加载补救（带冷却节流，避免每帧重复发请求）
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastFail = this.failedCooldown.get(key) ?? 0;
    if (!this.inflightUrls.has(key) && now - lastFail > 3000) {
      this.inflightUrls.add(key);
      void this.loadImageWithRetry(getCarAssetUrl(size, dir, color), 2)
        .then((img) => {
          if (img) {
            this.images.set(key, img);
          } else {
            this.failedCooldown.set(key, typeof performance !== 'undefined' ? performance.now() : Date.now());
          }
        })
        .finally(() => {
          this.inflightUrls.delete(key);
        });
    }
    return undefined;
  }
}
