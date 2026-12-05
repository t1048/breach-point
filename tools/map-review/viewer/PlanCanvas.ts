import type { BoxDef, MapData, WindowDef } from '../../../src/core/types';
import {
  collectFloorLevels,
  drawFloorPlan,
  floorLabelAt,
  type FloorPlanAllyState,
  type FloorPlanBreaker,
  type FloorPlanContact,
  type FloorPlanEnemy,
} from '../../../src/ui/Minimap';

const DEG2RAD = Math.PI / 180;
const CANVAS_PAD = 28;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 14;

export type PlanLayerKey =
  | 'windows'
  | 'roomLabels'
  | 'grid'
  | 'covers'
  | 'doors'
  | 'stairs'
  | 'entities'
  | 'breaker'
  | 'spawn';

export type PlanLayers = Record<PlanLayerKey, boolean>;

export function createDefaultLayers(): PlanLayers {
  return {
    windows: true,
    roomLabels: true,
    grid: true,
    covers: true,
    doors: true,
    stairs: true,
    entities: true,
    breaker: true,
    spawn: true,
  };
}

interface Bounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface PlanTransform {
  cw: number;
  ch: number;
  scale: number;
  toX: (wx: number) => number;
  toY: (wz: number) => number;
}

function expandBoxBounds(bounds: Bounds2D, box: BoxDef): void {
  const rad = (box.yaw ?? 0) * DEG2RAD;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hx = (box.width * c + box.depth * s) / 2;
  const hz = (box.width * s + box.depth * c) / 2;
  if (box.x - hx < bounds.minX) bounds.minX = box.x - hx;
  if (box.x + hx > bounds.maxX) bounds.maxX = box.x + hx;
  if (box.z - hz < bounds.minZ) bounds.minZ = box.z - hz;
  if (box.z + hz > bounds.maxZ) bounds.maxZ = box.z + hz;
}

function computeMapBounds(map: MapData): Bounds2D {
  const bounds: Bounds2D = {
    minX: -map.floor.width / 2,
    maxX: map.floor.width / 2,
    minZ: -map.floor.depth / 2,
    maxZ: map.floor.depth / 2,
  };
  for (const w of map.walls) expandBoxBounds(bounds, w);
  for (const c of map.covers) expandBoxBounds(bounds, c);
  for (const r of map.rooms) {
    if (r.x - r.width / 2 < bounds.minX) bounds.minX = r.x - r.width / 2;
    if (r.x + r.width / 2 > bounds.maxX) bounds.maxX = r.x + r.width / 2;
    if (r.z - r.depth / 2 < bounds.minZ) bounds.minZ = r.z - r.depth / 2;
    if (r.z + r.depth / 2 > bounds.maxZ) bounds.maxZ = r.z + r.depth / 2;
  }
  return bounds;
}

function computePlanTransform(map: MapData, cw: number, ch: number, pad: number): PlanTransform {
  const bounds = computeMapBounds(map);
  const worldW = Math.max(0.1, bounds.maxX - bounds.minX);
  const worldD = Math.max(0.1, bounds.maxZ - bounds.minZ);
  const availW = Math.max(1, cw - pad * 2);
  const availH = Math.max(1, ch - pad * 2);
  const scale = Math.min(availW / worldW, availH / worldD);
  const offsetX = (cw - worldW * scale) / 2;
  const offsetY = (ch - worldD * scale) / 2;
  return {
    cw,
    ch,
    scale,
    toX: (wx: number): number => offsetX + (wx - bounds.minX) * scale,
    toY: (wz: number): number => offsetY + (wz - bounds.minZ) * scale,
  };
}

export interface FloorTabInfo {
  floorY: number;
  label: string;
}

export interface PlanCanvasCallbacks {
  onRoomClick?: (roomId: string) => void;
  onZoomChange?: (zoomPercent: number) => void;
}

export class PlanCanvas {
  readonly element = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly zoomBadge = document.createElement('div');
  private readonly resizeObserver: ResizeObserver;

  private map: MapData | null = null;
  private breaker: FloorPlanBreaker | null = null;
  private floorLevels: number[] = [];
  private activeFloorY: number | undefined = undefined;
  private selectedRoomId: string | null = null;
  private layers: PlanLayers = createDefaultLayers();

  private viewW = 640;
  private viewH = 480;
  private dpr = 1;
  private zoom = 1;
  private panX = 0;
  private panY = 0;

  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginPanX = 0;
  private dragOriginPanY = 0;
  private dragMoved = false;

  constructor(private readonly callbacks: PlanCanvasCallbacks = {}) {
    this.element.className = 'mr-canvas-wrap';
    this.canvas.className = 'mr-canvas';
    this.zoomBadge.className = 'mr-zoom-badge';
    this.zoomBadge.textContent = '100%';
    this.element.append(this.canvas, this.zoomBadge);

    this.ctx = this.canvas.getContext('2d');

    this.resizeObserver = new ResizeObserver(() => {
      this.syncCanvasSize();
      this.render();
    });
    this.resizeObserver.observe(this.element);

    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  setMap(map: MapData | null, resetCamera = true, breaker: FloorPlanBreaker | null = null): FloorTabInfo[] {
    this.map = map;
    this.breaker = map ? breaker : null;
    this.selectedRoomId = null;
    if (!map) {
      this.floorLevels = [];
      this.activeFloorY = undefined;
      if (resetCamera) this.resetView();
      else this.render();
      return [];
    }

    this.floorLevels = collectFloorLevels(map);
    if (this.floorLevels.length > 0) {
      // 1F (y=0 に最も近い階) を初期表示にする
      let bestIdx = 0;
      for (let i = 1; i < this.floorLevels.length; i++) {
        if (Math.abs(this.floorLevels[i]!) < Math.abs(this.floorLevels[bestIdx]!)) {
          bestIdx = i;
        }
      }
      this.activeFloorY = this.floorLevels[bestIdx];
    } else {
      this.activeFloorY = undefined;
    }

    if (resetCamera) {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.updateZoomBadge();
    }
    this.syncCanvasSize();
    this.render();
    return this.getFloorTabs();
  }

  getFloorTabs(): FloorTabInfo[] {
    return this.floorLevels.map((fy, idx) => ({
      floorY: fy,
      label: floorLabelAt(idx, this.floorLevels),
    }));
  }

  getActiveFloorY(): number | undefined {
    return this.activeFloorY;
  }

  setFloorY(floorY: number): void {
    if (this.activeFloorY === floorY) return;
    this.activeFloorY = floorY;
    this.render();
  }

  /** 指定した高さに最も近い階へ切り替える */
  snapToFloorY(y: number): number | undefined {
    if (this.floorLevels.length === 0) return undefined;
    let best = this.floorLevels[0]!;
    for (let i = 1; i < this.floorLevels.length; i++) {
      const fy = this.floorLevels[i]!;
      if (Math.abs(fy - y) < Math.abs(best - y)) best = fy;
    }
    this.activeFloorY = best;
    this.render();
    return best;
  }

  setSelectedRoomId(roomId: string | null): void {
    this.selectedRoomId = roomId;
    this.render();
  }

  setLayer(key: PlanLayerKey, enabled: boolean): void {
    this.layers[key] = enabled;
    this.render();
  }

  getLayers(): Readonly<PlanLayers> {
    return this.layers;
  }

  resetView(): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.updateZoomBadge();
    this.render();
  }

  exportPng(filename = 'map-review.png'): void {
    const url = this.canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
  }

  private syncCanvasSize(): void {
    const rect = this.element.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.viewW && h === this.viewH && dpr === this.dpr && this.canvas.width > 0) {
      return;
    }
    this.viewW = w;
    this.viewH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  private updateZoomBadge(): void {
    const pct = Math.round(this.zoom * 100);
    this.zoomBadge.textContent = `${pct}%`;
    this.callbacks.onZoomChange?.(pct);
  }

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.map) return;
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    if (nextZoom === this.zoom) return;

    const ratio = nextZoom / this.zoom;
    this.panX = mx - (mx - this.panX) * ratio;
    this.panY = my - (my - this.panY) * ratio;
    this.zoom = nextZoom;
    this.updateZoomBadge();
    this.render();
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0 || !this.map) return;
    this.dragging = true;
    this.dragMoved = false;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.dragOriginPanX = this.panX;
    this.dragOriginPanY = this.panY;
    this.canvas.classList.add('dragging');
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      this.dragMoved = true;
    }
    this.panX = this.dragOriginPanX + dx;
    this.panY = this.dragOriginPanY + dy;
    this.render();
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.canvas.classList.remove('dragging');
    if (!this.dragMoved && e.button === 0 && this.map) {
      this.handleCanvasClick(e);
    }
  };

  private handleCanvasClick(e: MouseEvent): void {
    if (!this.map || !this.callbacks.onRoomClick) return;
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const cx = (mx - this.panX) / this.zoom;
    const cy = (my - this.panY) / this.zoom;

    const renderMap = this.buildRenderMap(this.map);
    const xf = computePlanTransform(renderMap, this.viewW, this.viewH, CANVAS_PAD);

    let hitId: string | null = null;
    let bestArea = Infinity;
    for (const room of this.map.rooms) {
      if (this.activeFloorY !== undefined && Math.abs((room.floorY ?? 0) - this.activeFloorY) > 1.3) {
        continue;
      }
      const rx = xf.toX(room.x - room.width / 2);
      const ry = xf.toY(room.z - room.depth / 2);
      const rw = room.width * xf.scale;
      const rh = room.depth * xf.scale;
      if (cx >= rx && cx <= rx + rw && cy >= ry && cy <= ry + rh) {
        const area = room.width * room.depth;
        if (area < bestArea) {
          bestArea = area;
          hitId = room.id;
        }
      }
    }
    if (hitId) {
      this.callbacks.onRoomClick(hitId);
    }
  }

  private buildRenderMap(map: MapData): MapData {
    if (this.layers.covers && this.layers.doors && this.layers.stairs) {
      return map;
    }
    return {
      ...map,
      covers: this.layers.covers ? map.covers : [],
      doors: this.layers.doors ? map.doors : [],
      stairs: this.layers.stairs ? map.stairs : [],
    };
  }

  render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const cw = this.viewW;
    const ch = this.viewH;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#0c121a';
    ctx.fillRect(0, 0, cw, ch);

    if (!this.map) return;

    const renderMap = this.buildRenderMap(this.map);
    const xf = computePlanTransform(renderMap, cw, ch, CANVAS_PAD);

    let enemies: FloorPlanEnemy[] | undefined;
    let contacts: FloorPlanContact[] | undefined;
    let allies: FloorPlanAllyState[] | undefined;

    if (this.layers.entities) {
      enemies = this.map.entities
        .filter((e) => e.type === 'suspect')
        .map((e) => ({
          x: e.x,
          y: e.y ?? 0,
          z: e.z,
          kind: 'threat' as const,
        }));
      contacts = this.map.entities
        .filter((e) => e.type === 'civilian')
        .map((c) => ({
          x: c.x,
          y: c.y ?? 0,
          z: c.z,
          kind: 'civilian' as const,
        }));
      allies = this.map.allies.map((a) => ({
        name: a.name,
        x: a.x,
        z: a.z,
        y: a.y ?? 0,
        yawRad: ((a.yaw ?? 0) * Math.PI) / 180,
        down: false,
      }));
    }

    ctx.save();
    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);

    drawFloorPlan(ctx, renderMap, {
      width: cw,
      height: ch,
      padding: CANVAS_PAD,
      floorY: this.activeFloorY,
      showRoomLabels: this.layers.roomLabels,
      showSpawn: this.layers.spawn,
      enemies,
      contacts,
      allies,
      breaker: this.layers.breaker ? (this.breaker ?? undefined) : undefined,
    });

    if (this.layers.grid) {
      this.drawTacticalGridOverlay(ctx, renderMap, xf);
    }

    if (this.layers.windows) {
      this.drawWindowsOverlay(ctx, this.map.windows, xf);
    }

    if (this.selectedRoomId) {
      this.drawSelectedRoomOverlay(ctx, this.map, xf, this.selectedRoomId);
    }

    ctx.restore();
  }

  private drawTacticalGridOverlay(ctx: CanvasRenderingContext2D, map: MapData, xf: PlanTransform): void {
    const fx = xf.toX(-map.floor.width / 2);
    const fy = xf.toY(-map.floor.depth / 2);
    const fw = map.floor.width * xf.scale;
    const fh = map.floor.depth * xf.scale;

    ctx.save();
    ctx.beginPath();
    ctx.rect(fx, fy, fw, fh);
    ctx.clip();

    // 10m メジャーグリッド（Minimap.ts の 2m グリッドに加えて視認性を補強）
    const majorStep = 10;
    const startX = Math.ceil(-map.floor.width / 2 / majorStep) * majorStep;
    const startZ = Math.ceil(-map.floor.depth / 2 / majorStep) * majorStep;

    ctx.strokeStyle = 'rgba(130, 185, 240, 0.16)';
    ctx.lineWidth = Math.max(0.6, 1 / this.zoom);
    ctx.beginPath();
    for (let gx = startX; gx <= map.floor.width / 2; gx += majorStep) {
      const px = xf.toX(gx);
      ctx.moveTo(px, fy);
      ctx.lineTo(px, fy + fh);
    }
    for (let gz = startZ; gz <= map.floor.depth / 2; gz += majorStep) {
      const py = xf.toY(gz);
      ctx.moveTo(fx, py);
      ctx.lineTo(fx + fw, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawWindowsOverlay(ctx: CanvasRenderingContext2D, windows: readonly WindowDef[], xf: PlanTransform): void {
    for (const w of windows) {
      if (this.activeFloorY !== undefined && Math.abs((w.y ?? 0) - this.activeFloorY) > 1.4) {
        continue;
      }
      const yawRad = w.yaw * DEG2RAD;
      const ux = Math.cos(yawRad);
      const uz = -Math.sin(yawRad);
      const hx = w.x - (ux * w.width) / 2;
      const hz = w.z - (uz * w.width) / 2;
      const ex = w.x + (ux * w.width) / 2;
      const ez = w.z + (uz * w.width) / 2;

      const phx = xf.toX(hx);
      const phy = xf.toY(hz);
      const pex = xf.toX(ex);
      const pey = xf.toY(ez);

      const dx = pex - phx;
      const dy = pey - phy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const offset = Math.max(1.4, Math.min(2.8, 0.08 * xf.scale));

      ctx.save();
      ctx.lineCap = 'butt';
      if (w.interior) {
        // 屋内窓（素通し開口・カウンター付き）: 淡い水色破線の二重線
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.9)';
        ctx.lineWidth = Math.max(1.1, 1.4 / Math.sqrt(this.zoom));
        ctx.setLineDash([3, 2]);
      } else {
        // 外壁窓: 鮮やかな水色実線の二重線
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
        ctx.lineWidth = Math.max(1.3, 1.7 / Math.sqrt(this.zoom));
      }

      ctx.beginPath();
      ctx.moveTo(phx + nx * offset, phy + ny * offset);
      ctx.lineTo(pex + nx * offset, pey + ny * offset);
      ctx.moveTo(phx - nx * offset, phy - ny * offset);
      ctx.lineTo(pex - nx * offset, pey - ny * offset);
      ctx.stroke();

      // 窓枠の両端キャップ
      ctx.setLineDash([]);
      ctx.lineWidth = Math.max(1, 1.2 / Math.sqrt(this.zoom));
      ctx.beginPath();
      ctx.moveTo(phx + nx * offset, phy + ny * offset);
      ctx.lineTo(phx - nx * offset, phy - ny * offset);
      ctx.moveTo(pex + nx * offset, pey + ny * offset);
      ctx.lineTo(pex - nx * offset, pey - ny * offset);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawSelectedRoomOverlay(
    ctx: CanvasRenderingContext2D,
    map: MapData,
    xf: PlanTransform,
    roomId: string,
  ): void {
    const room = map.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (this.activeFloorY !== undefined && Math.abs((room.floorY ?? 0) - this.activeFloorY) > 1.3) {
      return;
    }

    const rx = xf.toX(room.x - room.width / 2);
    const ry = xf.toY(room.z - room.depth / 2);
    const rw = room.width * xf.scale;
    const rh = room.depth * xf.scale;

    ctx.save();
    ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
    ctx.fillRect(rx, ry, rw, rh);

    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = Math.max(1.6, 2.4 / Math.sqrt(this.zoom));
    ctx.setLineDash([6 / Math.sqrt(this.zoom), 4 / Math.sqrt(this.zoom)]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
  }
}
