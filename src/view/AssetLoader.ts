import {
  ALL_DIRS,
  ALL_SIZES,
  ALL_VEHICLE_COLORS,
  FRUIT_ASSET_MAP,
  TRACK_ASSET_URL,
  getCarAssetUrl,
} from '../config/themeConfig';
import type { Dir8, FruitColor, VehicleColor, VehicleSize } from '../core/types';

export class AssetLoader {
  private images = new Map<string, HTMLImageElement>();
  private loaded = false;

  async loadAll(onProgress?: (ratio: number) => void): Promise<void> {
    if (this.loaded) {
      onProgress?.(1);
      return;
    }

    const entries: Array<{ key: string; url: string }> = [
      { key: 'track', url: TRACK_ASSET_URL },
    ];
    for (const [color, url] of Object.entries(FRUIT_ASSET_MAP)) {
      entries.push({ key: `fruit:${color}`, url });
    }
    for (const s of ALL_SIZES) {
      for (const d of ALL_DIRS) {
        for (const c of ALL_VEHICLE_COLORS) {
          entries.push({
            key: `car:${s}:${d}:${c}`,
            url: getCarAssetUrl(s, d, c),
          });
        }
      }
    }

    let done = 0;
    const total = entries.length;
    await Promise.all(
      entries.map(
        ({ key, url }) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              this.images.set(key, img);
              done++;
              onProgress?.(done / total);
              resolve();
            };
            img.onerror = () => {
              done++;
              onProgress?.(done / total);
              resolve();
            };
            img.src = url;
          })
      )
    );
    this.loaded = true;
  }

  getTrack(): HTMLImageElement | undefined {
    return this.images.get('track');
  }

  getFruit(color: FruitColor): HTMLImageElement | undefined {
    return this.images.get(`fruit:${color}`);
  }

  getCar(size: VehicleSize, dir: Dir8, color: VehicleColor): HTMLImageElement | undefined {
    return this.images.get(`car:${size}:${dir}:${color}`);
  }
}
