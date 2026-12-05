import { tRoomName } from '../../../src/core/i18n';
import type { RoomDef } from '../../../src/core/types';
import type { MapReviewBundle, MapReviewIssue, MapReviewRecord, MapReviewStats } from '../types';
import {
  createDefaultLayers,
  PlanCanvas,
  type FloorTabInfo,
  type PlanLayerKey,
  type PlanLayers,
} from './PlanCanvas';

export type ReviewVerdict = 'ok' | 'check' | 'ng';

export interface ReviewEntry {
  verdict?: ReviewVerdict;
  note: string;
  updatedAt: string;
}

const STORAGE_KEY = 'cqb.mapReview.v1';
const STYLE_ID = 'cqb-map-review-styles';

const LAYER_LABELS: ReadonlyArray<{ key: PlanLayerKey; label: string }> = [
  { key: 'windows', label: '窓' },
  { key: 'roomLabels', label: '部屋名' },
  { key: 'grid', label: 'グリッド' },
  { key: 'covers', label: '遮蔽物' },
  { key: 'doors', label: 'ドア' },
  { key: 'stairs', label: '階段' },
  { key: 'entities', label: 'エンティティ' },
  { key: 'breaker', label: '配電盤' },
  { key: 'spawn', label: 'スポーン' },
];

const STATS_ROWS: ReadonlyArray<{ key: keyof MapReviewStats; label: string; format?: (v: MapReviewStats[keyof MapReviewStats]) => string }> = [
  { key: 'floorCount', label: '階数' },
  {
    key: 'floorLevels',
    label: '階層高さ (m)',
    format: (v) => (Array.isArray(v) ? v.map((n) => `${n}m`).join(', ') : String(v)),
  },
  { key: 'roomCount', label: '部屋数' },
  { key: 'outdoorRoomCount', label: '屋外区画数' },
  {
    key: 'totalRoomArea',
    label: '総部屋面積',
    format: (v) => `${Number(v).toFixed(1)} m²`,
  },
  {
    key: 'footprintWidth',
    label: '建物幅 (X)',
    format: (v) => `${Number(v).toFixed(1)} m`,
  },
  {
    key: 'footprintDepth',
    label: '建物奥行 (Z)',
    format: (v) => `${Number(v).toFixed(1)} m`,
  },
  { key: 'doorCount', label: 'ドア数' },
  { key: 'lockedDoorCount', label: '施錠ドア数' },
  { key: 'doubleDoorCount', label: '両開きドア数' },
  { key: 'windowCount', label: '窓数' },
  { key: 'stairCount', label: '階段数' },
  { key: 'coverCount', label: '遮蔽物数' },
  { key: 'suspectCount', label: '容疑者数' },
  { key: 'civilianCount', label: '民間人数' },
  { key: 'allyCount', label: '隊員数' },
  { key: 'itemCount', label: 'アイテム数' },
];

const STYLES = `
:root {
  --bg-root: #0b1017;
  --bg-panel: #101722;
  --bg-card: #151f2e;
  --bg-card-hover: #1b283b;
  --bg-input: #0d141e;
  --border: #243449;
  --border-strong: #354c69;
  --text-main: #dbe6f2;
  --text-dim: #8ca0b8;
  --text-muted: #5f748d;
  --accent: #38bdf8;
  --accent-dim: rgba(56, 189, 248, 0.16);
  --ok: #4ade80;
  --ok-bg: rgba(74, 222, 128, 0.14);
  --warn: #facc15;
  --warn-bg: rgba(250, 204, 21, 0.14);
  --err: #f87171;
  --err-bg: rgba(248, 113, 113, 0.16);
  --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

* {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  background: var(--bg-root);
  color: var(--text-main);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif;
  font-size: 13px;
  overflow: hidden;
}

.mr-app {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
  position: relative;
}

.mr-header {
  height: 50px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px;
  background: #0d141e;
  border-bottom: 1px solid var(--border);
  gap: 12px;
}

.mr-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mr-title {
  font-weight: 700;
  letter-spacing: 0.08em;
  font-size: 14px;
  color: #e6f0fa;
}

.mr-bundle-meta {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-dim);
}

.mr-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mr-btn {
  appearance: none;
  border: 1px solid var(--border-strong);
  background: var(--bg-card);
  color: var(--text-main);
  border-radius: 6px;
  padding: 6px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-decoration: none;
  transition: background 0.12s, border-color 0.12s;
}

.mr-btn:hover {
  background: var(--bg-card-hover);
  border-color: var(--accent);
}

.mr-btn-primary {
  background: rgba(56, 189, 248, 0.18);
  border-color: rgba(56, 189, 248, 0.55);
  color: #bae6fd;
}

.mr-btn-primary:hover {
  background: rgba(56, 189, 248, 0.28);
}

.mr-btn-sm {
  padding: 4px 8px;
  font-size: 11px;
}

.mr-main {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 320px 1fr 370px;
}

.mr-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg-panel);
}

.mr-pane-left {
  border-right: 1px solid var(--border);
}

.mr-pane-center {
  background: #090e14;
  position: relative;
}

.mr-pane-right {
  border-left: 1px solid var(--border);
  overflow-y: auto;
}

.mr-summary {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  background: #0e1520;
}

.mr-stat-pill {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 4px 2px;
  border-radius: 5px;
  background: var(--bg-card);
  border: 1px solid var(--border);
}

.mr-stat-pill strong {
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.2;
}

.mr-stat-pill span {
  font-size: 10px;
  color: var(--text-dim);
}

.mr-filters {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mr-filter-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.mr-input, .mr-select, .mr-textarea {
  width: 100%;
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-main);
  border-radius: 5px;
  padding: 5px 8px;
  font-size: 12px;
  font-family: inherit;
}

.mr-input:focus, .mr-select:focus, .mr-textarea:focus {
  outline: none;
  border-color: var(--accent);
}

.mr-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mr-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mr-card:hover {
  background: var(--bg-card-hover);
}

.mr-card.active {
  border-color: var(--accent);
  background: rgba(56, 189, 248, 0.1);
}

.mr-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.mr-card-title {
  font-weight: 600;
  color: #edf4fc;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mr-card-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-dim);
  gap: 6px;
}

.mr-mono {
  font-family: var(--mono);
}

.mr-badges {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.mr-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.03em;
  border: 1px solid transparent;
}

.mr-badge-ok {
  color: var(--ok);
  background: var(--ok-bg);
  border-color: rgba(74, 222, 128, 0.35);
}

.mr-badge-warning {
  color: var(--warn);
  background: var(--warn-bg);
  border-color: rgba(250, 204, 21, 0.35);
}

.mr-badge-error {
  color: var(--err);
  background: var(--err-bg);
  border-color: rgba(248, 113, 113, 0.4);
}

.mr-badge-check {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.14);
  border-color: rgba(251, 191, 36, 0.35);
}

.mr-badge-none {
  color: var(--text-muted);
  background: rgba(95, 116, 141, 0.14);
  border-color: rgba(95, 116, 141, 0.3);
}

.mr-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: #0e1520;
  border-bottom: 1px solid var(--border);
}

.mr-toolbar-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.mr-floor-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
}

.mr-tab {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-dim);
  border-radius: 5px;
  padding: 4px 10px;
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.mr-tab.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: #e0f2fe;
}

.mr-layer-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  font-size: 11px;
  color: var(--text-dim);
  cursor: pointer;
  user-select: none;
}

.mr-layer-pill.on {
  border-color: rgba(56, 189, 248, 0.45);
  color: var(--text-main);
  background: rgba(56, 189, 248, 0.1);
}

.mr-layer-pill input {
  margin: 0;
  accent-color: var(--accent);
}

.mr-canvas-stage {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
}

.mr-canvas-wrap {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
}

.mr-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.mr-canvas.dragging {
  cursor: grabbing;
}

.mr-zoom-badge {
  position: absolute;
  right: 12px;
  bottom: 12px;
  padding: 3px 8px;
  border-radius: 4px;
  background: rgba(12, 18, 26, 0.85);
  border: 1px solid var(--border);
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-dim);
  pointer-events: none;
}

.mr-empty-state, .mr-error-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: #0b1017;
  text-align: center;
  gap: 12px;
}

.mr-error-box {
  width: 100%;
  max-width: 720px;
  text-align: left;
  background: #140f14;
  border: 1px solid rgba(248, 113, 113, 0.45);
  border-radius: 8px;
  padding: 16px;
}

.mr-error-box h3 {
  margin: 0 0 8px 0;
  color: var(--err);
  font-size: 14px;
}

.mr-error-box pre {
  margin: 8px 0 0 0;
  padding: 10px;
  background: #0b090c;
  border-radius: 5px;
  overflow-x: auto;
  font-family: var(--mono);
  font-size: 11px;
  color: #fca5a5;
  white-space: pre-wrap;
  word-break: break-word;
}

.mr-section {
  padding: 12px;
  border-bottom: 1px solid var(--border);
}

.mr-section-title {
  margin: 0 0 8px 0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-dim);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mr-meta-grid {
  display: grid;
  grid-template-columns: 92px 1fr;
  gap: 4px 8px;
  font-size: 12px;
  margin-bottom: 10px;
}

.mr-meta-label {
  color: var(--text-dim);
}

.mr-meta-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.mr-issue-list, .mr-room-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 220px;
  overflow-y: auto;
}

.mr-issue-item {
  padding: 6px 8px;
  border-radius: 5px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mr-issue-item:hover {
  border-color: var(--accent);
}

.mr-room-item {
  padding: 5px 8px;
  border-radius: 5px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.mr-room-item:hover {
  background: var(--bg-card-hover);
}

.mr-room-item.active {
  border-color: var(--warn);
  background: rgba(250, 204, 21, 0.1);
}

.mr-stats-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.mr-stats-table tr {
  border-bottom: 1px solid rgba(36, 52, 73, 0.5);
}

.mr-stats-table td {
  padding: 4px 2px;
}

.mr-stats-table td:first-child {
  color: var(--text-dim);
}

.mr-stats-table td:last-child {
  text-align: right;
  font-family: var(--mono);
}

.mr-verdict-group {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-bottom: 8px;
}

.mr-verdict-btn {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-dim);
  border-radius: 5px;
  padding: 7px 6px;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
}

.mr-verdict-btn.active-ok {
  border-color: var(--ok);
  background: var(--ok-bg);
  color: var(--ok);
}

.mr-verdict-btn.active-check {
  border-color: var(--warn);
  background: var(--warn-bg);
  color: var(--warn);
}

.mr-verdict-btn.active-ng {
  border-color: var(--err);
  background: var(--err-bg);
  color: var(--err);
}

.mr-textarea {
  min-height: 76px;
  resize: vertical;
  margin-bottom: 8px;
}

.mr-drop-overlay {
  position: fixed;
  inset: 0;
  background: rgba(11, 16, 23, 0.84);
  border: 3px dashed var(--accent);
  display: none;
  align-items: center;
  justify-content: center;
  z-index: 50;
  font-size: 18px;
  font-weight: 700;
  color: #bae6fd;
  pointer-events: none;
}

.mr-drop-overlay.visible {
  display: flex;
}

::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
::-webkit-scrollbar-track {
  background: #0d141e;
}
::-webkit-scrollbar-thumb {
  background: #283a52;
  border-radius: 4px;
}
::-webkit-scrollbar-thumb:hover {
  background: #3a5272;
}
`;

export class ReviewApp {
  private readonly root: HTMLElement;
  private readonly planCanvas: PlanCanvas;
  private readonly layers: PlanLayers = createDefaultLayers();

  private bundle: MapReviewBundle | null = null;
  private filteredRecords: MapReviewRecord[] = [];
  private selectedRecordId: string | null = null;
  private selectedRoomId: string | null = null;
  private reviews: Record<string, ReviewEntry> = {};
  private memoryFallback: Record<string, ReviewEntry> = {};

  // Filter state
  private filterKind: 'all' | 'fixed' | 'random' = 'all';
  private filterStage = 'all';
  private filterMotif = 'all';
  private filterStatus: 'all' | 'ok' | 'warning' | 'error' = 'all';
  private filterVerdict: 'all' | 'unreviewed' | ReviewVerdict = 'all';
  private filterQuery = '';

  // DOM refs
  private bundleMetaEl!: HTMLElement;
  private fileInputEl!: HTMLInputElement;
  private summaryEl!: HTMLElement;
  private stageSelectEl!: HTMLSelectElement;
  private motifSelectEl!: HTMLSelectElement;
  private listEl!: HTMLElement;
  private floorTabsEl!: HTMLElement;
  private layerBarEl!: HTMLElement;
  private canvasStageEl!: HTMLElement;
  private emptyStateEl!: HTMLElement;
  private errorStateEl!: HTMLElement;
  private rightPaneEl!: HTMLElement;
  private dropOverlayEl!: HTMLElement;

  constructor(container: HTMLElement) {
    this.root = container;
    this.injectStyles();
    this.loadReviews();

    this.planCanvas = new PlanCanvas({
      onRoomClick: (roomId) => {
        this.selectRoom(roomId);
      },
    });

    this.buildLayout();
    this.bindGlobalEvents();
    this.tryLoadEmbeddedPayload();
    this.refreshAll();
  }

  private injectStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLES;
    document.head.appendChild(style);
  }

  private buildLayout(): void {
    const app = document.createElement('div');
    app.className = 'mr-app';

    // Header
    const header = document.createElement('header');
    header.className = 'mr-header';

    const brand = document.createElement('div');
    brand.className = 'mr-brand';
    const title = document.createElement('span');
    title.className = 'mr-title';
    title.textContent = 'CQB-FPS MAP REVIEW';
    this.bundleMetaEl = document.createElement('span');
    this.bundleMetaEl.className = 'mr-bundle-meta';
    this.bundleMetaEl.textContent = 'データ未読込';
    brand.append(title, this.bundleMetaEl);

    const actions = document.createElement('div');
    actions.className = 'mr-header-actions';

    this.fileInputEl = document.createElement('input');
    this.fileInputEl.type = 'file';
    this.fileInputEl.accept = '.json,application/json';
    this.fileInputEl.style.display = 'none';
    this.fileInputEl.addEventListener('change', () => {
      const file = this.fileInputEl.files?.[0];
      if (file) void this.loadFromFile(file);
      this.fileInputEl.value = '';
    });

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'mr-btn mr-btn-primary';
    loadBtn.textContent = 'JSON を読み込む';
    loadBtn.addEventListener('click', () => this.fileInputEl.click());

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'mr-btn';
    exportBtn.textContent = 'レビュー結果 JSON エクスポート';
    exportBtn.addEventListener('click', () => this.exportReviewsJson());

    actions.append(this.fileInputEl, loadBtn, exportBtn);
    header.append(brand, actions);

    // 3-Pane Main
    const main = document.createElement('div');
    main.className = 'mr-main';

    // Left Pane
    const leftPane = document.createElement('aside');
    leftPane.className = 'mr-pane mr-pane-left';

    this.summaryEl = document.createElement('div');
    this.summaryEl.className = 'mr-summary';

    const filters = this.buildFilters();

    this.listEl = document.createElement('div');
    this.listEl.className = 'mr-list';

    leftPane.append(this.summaryEl, filters, this.listEl);

    // Center Pane
    const centerPane = document.createElement('main');
    centerPane.className = 'mr-pane mr-pane-center';

    const toolbar = document.createElement('div');
    toolbar.className = 'mr-toolbar';

    this.floorTabsEl = document.createElement('div');
    this.floorTabsEl.className = 'mr-floor-tabs';

    this.layerBarEl = document.createElement('div');
    this.layerBarEl.className = 'mr-toolbar-group';
    this.buildLayerToggles();

    const viewActions = document.createElement('div');
    viewActions.className = 'mr-toolbar-group';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'mr-btn mr-btn-sm';
    resetBtn.textContent = '全体表示リセット';
    resetBtn.addEventListener('click', () => this.planCanvas.resetView());

    const pngBtn = document.createElement('button');
    pngBtn.type = 'button';
    pngBtn.className = 'mr-btn mr-btn-sm';
    pngBtn.textContent = 'PNG 保存';
    pngBtn.addEventListener('click', () => {
      const rec = this.getSelectedRecord();
      const name = rec ? `map-${rec.stageId}-${rec.seed}.png` : 'map-review.png';
      this.planCanvas.exportPng(name);
    });

    viewActions.append(resetBtn, pngBtn);
    toolbar.append(this.floorTabsEl, this.layerBarEl, viewActions);

    this.canvasStageEl = document.createElement('div');
    this.canvasStageEl.className = 'mr-canvas-stage';

    this.emptyStateEl = document.createElement('div');
    this.emptyStateEl.className = 'mr-empty-state';
    const emptyTitle = document.createElement('div');
    emptyTitle.style.fontSize = '16px';
    emptyTitle.style.fontWeight = '700';
    emptyTitle.textContent = 'マップレビューデータ (MapReviewBundle JSON) を読み込んでください';
    const emptyDesc = document.createElement('div');
    emptyDesc.style.color = 'var(--text-dim)';
    emptyDesc.textContent = '画面全体へのドラッグ＆ドロップ、または右上の「JSON を読み込む」から選択できます。';
    const emptyBtn = document.createElement('button');
    emptyBtn.type = 'button';
    emptyBtn.className = 'mr-btn mr-btn-primary';
    emptyBtn.textContent = 'JSON ファイルを選択';
    emptyBtn.addEventListener('click', () => this.fileInputEl.click());
    this.emptyStateEl.append(emptyTitle, emptyDesc, emptyBtn);

    this.errorStateEl = document.createElement('div');
    this.errorStateEl.className = 'mr-error-state';
    this.errorStateEl.style.display = 'none';

    this.canvasStageEl.append(this.planCanvas.element, this.emptyStateEl, this.errorStateEl);
    centerPane.append(toolbar, this.canvasStageEl);

    // Right Pane
    this.rightPaneEl = document.createElement('aside');
    this.rightPaneEl.className = 'mr-pane mr-pane-right';

    main.append(leftPane, centerPane, this.rightPaneEl);

    // Drop Overlay
    this.dropOverlayEl = document.createElement('div');
    this.dropOverlayEl.className = 'mr-drop-overlay';
    this.dropOverlayEl.textContent = 'ここに MapReviewBundle JSON をドロップして読み込み';

    app.append(header, main, this.dropOverlayEl);
    this.root.replaceChildren(app);
  }

  private buildFilters(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'mr-filters';

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'mr-input';
    search.placeholder = '検索 (シード / ラベル / ステージ / 部屋名)...';
    search.addEventListener('input', () => {
      this.filterQuery = search.value.trim().toLowerCase();
      this.applyFiltersAndRenderList();
    });

    const row1 = document.createElement('div');
    row1.className = 'mr-filter-grid';

    const kindSelect = this.createSelect(
      [
        { value: 'all', label: '種別: すべて' },
        { value: 'fixed', label: '固定シード' },
        { value: 'random', label: 'ランダム' },
      ],
      (val) => {
        this.filterKind = val as 'all' | 'fixed' | 'random';
        this.applyFiltersAndRenderList();
      },
    );

    const statusSelect = this.createSelect(
      [
        { value: 'all', label: '状態: すべて' },
        { value: 'ok', label: '正常' },
        { value: 'warning', label: '警告' },
        { value: 'error', label: 'エラー' },
      ],
      (val) => {
        this.filterStatus = val as 'all' | 'ok' | 'warning' | 'error';
        this.applyFiltersAndRenderList();
      },
    );

    row1.append(kindSelect, statusSelect);

    const row2 = document.createElement('div');
    row2.className = 'mr-filter-grid';

    this.stageSelectEl = this.createSelect([{ value: 'all', label: 'ステージ: すべて' }], (val) => {
      this.filterStage = val;
      this.applyFiltersAndRenderList();
    });

    this.motifSelectEl = this.createSelect([{ value: 'all', label: 'モチーフ: すべて' }], (val) => {
      this.filterMotif = val;
      this.applyFiltersAndRenderList();
    });

    row2.append(this.stageSelectEl, this.motifSelectEl);

    const verdictSelect = this.createSelect(
      [
        { value: 'all', label: '判定: すべて' },
        { value: 'unreviewed', label: '未確認のみ' },
        { value: 'ok', label: '判定: OK' },
        { value: 'check', label: '判定: 要確認' },
        { value: 'ng', label: '判定: NG' },
      ],
      (val) => {
        this.filterVerdict = val as 'all' | 'unreviewed' | ReviewVerdict;
        this.applyFiltersAndRenderList();
      },
    );

    wrap.append(search, row1, row2, verdictSelect);
    return wrap;
  }

  private createSelect(
    options: ReadonlyArray<{ value: string; label: string }>,
    onChange: (value: string) => void,
  ): HTMLSelectElement {
    const sel = document.createElement('select');
    sel.className = 'mr-select';
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }

  private buildLayerToggles(): void {
    this.layerBarEl.replaceChildren();
    for (const item of LAYER_LABELS) {
      const label = document.createElement('label');
      label.className = `mr-layer-pill${this.layers[item.key] ? ' on' : ''}`;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this.layers[item.key];
      cb.addEventListener('change', () => {
        this.layers[item.key] = cb.checked;
        label.classList.toggle('on', cb.checked);
        this.planCanvas.setLayer(item.key, cb.checked);
      });
      const text = document.createElement('span');
      text.textContent = item.label;
      label.append(cb, text);
      this.layerBarEl.appendChild(label);
    }
  }

  private bindGlobalEvents(): void {
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth++;
      this.dropOverlayEl.classList.add('visible');
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.dropOverlayEl.classList.remove('visible');
      }
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.dropOverlayEl.classList.remove('visible');
      const file = e.dataTransfer?.files?.[0];
      if (file) void this.loadFromFile(file);
    });
  }

  private tryLoadEmbeddedPayload(): void {
    const el = document.getElementById('map-review-data');
    if (!el) return;
    const raw = el.textContent?.trim() ?? '';
    if (!raw || raw === '__MAP_REVIEW_PAYLOAD__') return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (this.isValidBundle(parsed)) {
        this.setBundle(parsed);
      }
    } catch {
      // プレースホルダや不正JSON時は空状態のままにする
    }
  }

  private async loadFromFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (!this.isValidBundle(parsed)) {
        window.alert('有効な MapReviewBundle JSON ではありません。');
        return;
      }
      this.setBundle(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      window.alert(`JSON の読み込みに失敗しました: ${msg}`);
    }
  }

  private isValidBundle(data: unknown): data is MapReviewBundle {
    if (!data || typeof data !== 'object') return false;
    const obj = data as Partial<MapReviewBundle>;
    return Array.isArray(obj.records);
  }

  setBundle(bundle: MapReviewBundle): void {
    this.bundle = bundle;
    this.selectedRecordId = bundle.records[0]?.id ?? null;
    this.selectedRoomId = null;
    this.populateDynamicFilterOptions();
    this.refreshAll();
  }

  private populateDynamicFilterOptions(): void {
    const records = this.bundle?.records ?? [];
    const stages = new Map<string, string>();
    const motifs = new Set<string>();
    for (const r of records) {
      stages.set(r.stageId, r.stageName);
      if (r.motifId) motifs.add(r.motifId);
    }

    this.stageSelectEl.replaceChildren();
    const allStage = document.createElement('option');
    allStage.value = 'all';
    allStage.textContent = 'ステージ: すべて';
    this.stageSelectEl.appendChild(allStage);
    for (const [id, name] of stages) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = `${name} (${id})`;
      this.stageSelectEl.appendChild(o);
    }
    this.filterStage = 'all';

    this.motifSelectEl.replaceChildren();
    const allMotif = document.createElement('option');
    allMotif.value = 'all';
    allMotif.textContent = 'モチーフ: すべて';
    this.motifSelectEl.appendChild(allMotif);
    for (const m of Array.from(motifs).sort()) {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = m;
      this.motifSelectEl.appendChild(o);
    }
    this.filterMotif = 'all';
  }

  private refreshAll(): void {
    this.updateHeaderMeta();
    this.applyFiltersAndRenderList();
    this.renderSelectedRecord();
  }

  private updateHeaderMeta(): void {
    if (!this.bundle) {
      this.bundleMetaEl.textContent = 'データ未読込';
      return;
    }
    const dt = this.bundle.generatedAt ? new Date(this.bundle.generatedAt).toLocaleString() : '-';
    this.bundleMetaEl.textContent = `v${this.bundle.version} · ${this.bundle.records.length}件 · ${dt}`;
  }

  private applyFiltersAndRenderList(): void {
    const records = this.bundle?.records ?? [];
    this.renderSummary(records);

    this.filteredRecords = records.filter((rec) => {
      if (this.filterKind !== 'all' && rec.kind !== this.filterKind) return false;
      if (this.filterStage !== 'all' && rec.stageId !== this.filterStage) return false;
      if (this.filterMotif !== 'all' && (rec.motifId ?? '') !== this.filterMotif) return false;
      if (this.filterStatus !== 'all' && rec.status !== this.filterStatus) return false;

      const verdict = this.reviews[rec.id]?.verdict;
      if (this.filterVerdict === 'unreviewed' && verdict !== undefined) return false;
      if (
        this.filterVerdict !== 'all' &&
        this.filterVerdict !== 'unreviewed' &&
        verdict !== this.filterVerdict
      ) {
        return false;
      }

      if (this.filterQuery) {
        const q = this.filterQuery;
        const roomHit =
          rec.map?.rooms.some(
            (rm) =>
              rm.name.toLowerCase().includes(q) ||
              tRoomName(rm.name).toLowerCase().includes(q) ||
              rm.id.toLowerCase().includes(q),
          ) ?? false;
        const textHit =
          String(rec.seed).includes(q) ||
          rec.label.toLowerCase().includes(q) ||
          rec.stageId.toLowerCase().includes(q) ||
          rec.stageName.toLowerCase().includes(q) ||
          (rec.motifId ?? '').toLowerCase().includes(q);
        if (!roomHit && !textHit) return false;
      }
      return true;
    });

    this.renderRecordList();
  }

  private renderSummary(records: readonly MapReviewRecord[]): void {
    let okCount = 0;
    let warnCount = 0;
    let errCount = 0;
    let reviewedCount = 0;
    for (const r of records) {
      if (r.status === 'ok') okCount++;
      else if (r.status === 'warning') warnCount++;
      else errCount++;
      if (this.reviews[r.id]?.verdict) reviewedCount++;
    }

    const items: Array<{ label: string; value: number; color?: string }> = [
      { label: '総件数', value: records.length },
      { label: '正常', value: okCount, color: 'var(--ok)' },
      { label: '警告', value: warnCount, color: 'var(--warn)' },
      { label: 'エラー', value: errCount, color: 'var(--err)' },
      { label: '確認済', value: reviewedCount, color: 'var(--accent)' },
    ];

    this.summaryEl.replaceChildren();
    for (const it of items) {
      const pill = document.createElement('div');
      pill.className = 'mr-stat-pill';
      const strong = document.createElement('strong');
      strong.textContent = String(it.value);
      if (it.color) strong.style.color = it.color;
      const span = document.createElement('span');
      span.textContent = it.label;
      pill.append(strong, span);
      this.summaryEl.appendChild(pill);
    }
  }

  private renderRecordList(): void {
    this.listEl.replaceChildren();
    if (this.filteredRecords.length === 0) {
      const empty = document.createElement('div');
      empty.style.padding = '16px';
      empty.style.color = 'var(--text-dim)';
      empty.style.textAlign = 'center';
      empty.textContent = this.bundle ? '条件に一致するマップがありません' : 'マップ未読込';
      this.listEl.appendChild(empty);
      return;
    }

    for (const rec of this.filteredRecords) {
      const card = document.createElement('div');
      card.className = `mr-card${rec.id === this.selectedRecordId ? ' active' : ''}`;
      card.addEventListener('click', () => {
        this.selectedRecordId = rec.id;
        this.selectedRoomId = null;
        this.renderRecordList();
        this.renderSelectedRecord();
      });

      const top = document.createElement('div');
      top.className = 'mr-card-top';

      const title = document.createElement('span');
      title.className = 'mr-card-title';
      title.textContent = rec.label || `${rec.stageName} #${rec.seed}`;

      const badges = document.createElement('div');
      badges.className = 'mr-badges';
      badges.appendChild(this.createStatusBadge(rec.status));
      badges.appendChild(this.createVerdictBadge(this.reviews[rec.id]?.verdict));

      top.append(title, badges);

      const sub1 = document.createElement('div');
      sub1.className = 'mr-card-sub';
      const stageSpan = document.createElement('span');
      stageSpan.textContent = `${rec.stageName}${rec.motifId ? ` / ${rec.motifId}` : ''}`;
      const seedSpan = document.createElement('span');
      seedSpan.className = 'mr-mono';
      seedSpan.textContent = `seed:${rec.seed}`;
      sub1.append(stageSpan, seedSpan);

      const sub2 = document.createElement('div');
      sub2.className = 'mr-card-sub';
      const roomsFloors = rec.stats
        ? `${rec.stats.roomCount}部屋 · ${rec.stats.floorCount}階`
        : rec.map
          ? `${rec.map.rooms.length}部屋`
          : '生成失敗';
      const kindLabel = rec.kind === 'fixed' ? '固定' : 'ランダム';
      const leftMeta = document.createElement('span');
      leftMeta.textContent = `${kindLabel} · ${roomsFloors}`;
      const issueMeta = document.createElement('span');
      issueMeta.className = 'mr-mono';
      issueMeta.textContent = rec.issues.length > 0 ? `指摘:${rec.issues.length}` : `${rec.durationMs.toFixed(0)}ms`;
      sub2.append(leftMeta, issueMeta);

      card.append(top, sub1, sub2);
      this.listEl.appendChild(card);
    }
  }

  private createStatusBadge(status: MapReviewRecord['status']): HTMLElement {
    const b = document.createElement('span');
    if (status === 'ok') {
      b.className = 'mr-badge mr-badge-ok';
      b.textContent = '正常';
    } else if (status === 'warning') {
      b.className = 'mr-badge mr-badge-warning';
      b.textContent = '警告';
    } else {
      b.className = 'mr-badge mr-badge-error';
      b.textContent = 'エラー';
    }
    return b;
  }

  private createVerdictBadge(verdict: ReviewVerdict | undefined): HTMLElement {
    const b = document.createElement('span');
    if (verdict === 'ok') {
      b.className = 'mr-badge mr-badge-ok';
      b.textContent = 'OK';
    } else if (verdict === 'check') {
      b.className = 'mr-badge mr-badge-check';
      b.textContent = '要確認';
    } else if (verdict === 'ng') {
      b.className = 'mr-badge mr-badge-error';
      b.textContent = 'NG';
    } else {
      b.className = 'mr-badge mr-badge-none';
      b.textContent = '未確認';
    }
    return b;
  }

  private getSelectedRecord(): MapReviewRecord | null {
    if (!this.bundle || !this.selectedRecordId) return null;
    return this.bundle.records.find((r) => r.id === this.selectedRecordId) ?? null;
  }

  private renderSelectedRecord(): void {
    const rec = this.getSelectedRecord();
    if (!rec) {
      this.emptyStateEl.style.display = this.bundle ? 'none' : 'flex';
      this.errorStateEl.style.display = 'none';
      this.floorTabsEl.replaceChildren();
      this.planCanvas.setMap(null);
      this.renderRightPane(null);
      return;
    }

    this.emptyStateEl.style.display = 'none';

    if (rec.status === 'error' || !rec.map) {
      this.planCanvas.setMap(null);
      this.floorTabsEl.replaceChildren();
      this.renderErrorOverlay(rec);
    } else {
      this.errorStateEl.style.display = 'none';
      const breaker = rec.breaker
        ? { x: rec.breaker.x, z: rec.breaker.z, floorY: rec.breaker.floorY, on: true }
        : null;
      const tabs = this.planCanvas.setMap(rec.map, true, breaker);
      this.renderFloorTabs(tabs);
    }

    this.renderRightPane(rec);
  }

  private renderErrorOverlay(rec: MapReviewRecord): void {
    this.errorStateEl.style.display = 'flex';
    this.errorStateEl.replaceChildren();

    const box = document.createElement('div');
    box.className = 'mr-error-box';

    const h3 = document.createElement('h3');
    h3.textContent = `マップ生成エラー (seed: ${rec.seed})`;

    const msg = document.createElement('div');
    msg.textContent = rec.errorMessage || '不明なエラーによりマップが生成されませんでした。';

    box.append(h3, msg);
    if (rec.errorStack) {
      const pre = document.createElement('pre');
      pre.textContent = rec.errorStack;
      box.appendChild(pre);
    }
    this.errorStateEl.appendChild(box);
  }

  private renderFloorTabs(tabs: readonly FloorTabInfo[]): void {
    this.floorTabsEl.replaceChildren();
    const activeFloorY = this.planCanvas.getActiveFloorY();
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mr-tab${activeFloorY === tab.floorY ? ' active' : ''}`;
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        this.planCanvas.setFloorY(tab.floorY);
        this.renderFloorTabs(tabs);
      });
      this.floorTabsEl.appendChild(btn);
    }
  }

  private selectRoom(roomId: string | null): void {
    this.selectedRoomId = roomId;
    const rec = this.getSelectedRecord();
    if (rec?.map && roomId) {
      const room = rec.map.rooms.find((r) => r.id === roomId);
      if (room) {
        this.planCanvas.snapToFloorY(room.floorY ?? 0);
        this.renderFloorTabs(this.planCanvas.getFloorTabs());
      }
    }
    this.planCanvas.setSelectedRoomId(roomId);
    this.syncRoomListHighlight();
  }

  private focusIssue(issue: MapReviewIssue): void {
    const rec = this.getSelectedRecord();
    if (!rec?.map) return;

    if (issue.roomId) {
      this.selectRoom(issue.roomId);
      return;
    }
    if (issue.floorY !== undefined) {
      this.planCanvas.snapToFloorY(issue.floorY);
      this.renderFloorTabs(this.planCanvas.getFloorTabs());
    }
  }

  private syncRoomListHighlight(): void {
    const items = this.rightPaneEl.querySelectorAll<HTMLElement>('[data-room-id]');
    for (const el of items) {
      el.classList.toggle('active', el.dataset.roomId === this.selectedRoomId);
    }
  }

  private resolveGameUrl(rec: MapReviewRecord): string {
    const rel = window.location.pathname.includes('/viewer/')
      ? `../../../index.html?seed=${rec.seed}&unlockAll=1`
      : `../index.html?seed=${rec.seed}&unlockAll=1`;
    return rel;
  }

  private renderRightPane(rec: MapReviewRecord | null): void {
    this.rightPaneEl.replaceChildren();
    if (!rec) {
      const empty = document.createElement('div');
      empty.className = 'mr-section';
      empty.style.color = 'var(--text-dim)';
      empty.textContent = '左ペインからマップを選択してください。';
      this.rightPaneEl.appendChild(empty);
      return;
    }

    // 1. メタ情報
    const metaSec = document.createElement('section');
    metaSec.className = 'mr-section';
    const metaTitle = document.createElement('h2');
    metaTitle.className = 'mr-section-title';
    metaTitle.textContent = 'メタ情報';

    const metaGrid = document.createElement('div');
    metaGrid.className = 'mr-meta-grid';
    const metaPairs: Array<[string, string]> = [
      ['Seed', String(rec.seed)],
      ['Stage', `${rec.stageName} (${rec.stageId})`],
      ['Generator', rec.generatorId],
      ['Motif', rec.motifId ?? '-'],
      ['生成時間', `${rec.durationMs.toFixed(1)} ms`],
    ];
    for (const [k, v] of metaPairs) {
      const kl = document.createElement('div');
      kl.className = 'mr-meta-label';
      kl.textContent = k;
      const vl = document.createElement('div');
      vl.className = 'mr-mono';
      vl.textContent = v;
      metaGrid.append(kl, vl);
    }

    const metaActions = document.createElement('div');
    metaActions.className = 'mr-meta-actions';

    const gameUrl = this.resolveGameUrl(rec);
    const openLink = document.createElement('a');
    openLink.className = 'mr-btn mr-btn-primary mr-btn-sm';
    openLink.href = gameUrl;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = '3D本編で開く';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'mr-btn mr-btn-sm';
    copyBtn.textContent = 'URL コピー';
    copyBtn.addEventListener('click', () => {
      const absUrl = new URL(gameUrl, window.location.href).toString();
      void navigator.clipboard?.writeText(absUrl).then(() => {
        copyBtn.textContent = 'コピー済み';
        window.setTimeout(() => {
          copyBtn.textContent = 'URL コピー';
        }, 1200);
      });
    });

    metaActions.append(openLink, copyBtn);
    metaSec.append(metaTitle, metaGrid, metaActions);

    // 2. レビュー記録パネル
    const reviewSec = this.buildReviewSection(rec);

    // 3. 自動チェック結果 (issues)
    const issueSec = document.createElement('section');
    issueSec.className = 'mr-section';
    const issueTitle = document.createElement('h2');
    issueTitle.className = 'mr-section-title';
    issueTitle.textContent = `自動チェック結果 (${rec.issues.length})`;
    issueSec.appendChild(issueTitle);

    if (rec.issues.length === 0) {
      const okMsg = document.createElement('div');
      okMsg.style.color = 'var(--ok)';
      okMsg.style.fontSize = '12px';
      okMsg.textContent = '指摘事項はありません。';
      issueSec.appendChild(okMsg);
    } else {
      const list = document.createElement('div');
      list.className = 'mr-issue-list';
      for (const issue of rec.issues) {
        const item = document.createElement('div');
        item.className = 'mr-issue-item';
        item.addEventListener('click', () => this.focusIssue(issue));

        const top = document.createElement('div');
        top.style.display = 'flex';
        top.style.justifyContent = 'space-between';
        top.style.alignItems = 'center';
        const badge = document.createElement('span');
        badge.className = issue.severity === 'error' ? 'mr-badge mr-badge-error' : 'mr-badge mr-badge-warning';
        badge.textContent = issue.code;
        const loc = document.createElement('span');
        loc.className = 'mr-mono';
        loc.style.fontSize = '10px';
        loc.style.color = 'var(--text-dim)';
        loc.textContent = [
          issue.floorY !== undefined ? `y=${issue.floorY}` : '',
          issue.roomId ?? '',
        ]
          .filter(Boolean)
          .join(' ');
        top.append(badge, loc);

        const msg = document.createElement('div');
        msg.style.fontSize = '12px';
        msg.textContent = issue.message;

        item.append(top, msg);
        list.appendChild(item);
      }
      issueSec.appendChild(list);
    }

    // 4. 統計テーブル
    const statsSec = document.createElement('section');
    statsSec.className = 'mr-section';
    const statsTitle = document.createElement('h2');
    statsTitle.className = 'mr-section-title';
    statsTitle.textContent = '統計';
    statsSec.appendChild(statsTitle);

    if (rec.stats) {
      const table = document.createElement('table');
      table.className = 'mr-stats-table';
      for (const row of STATS_ROWS) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.textContent = row.label;
        const td2 = document.createElement('td');
        const raw = rec.stats[row.key];
        td2.textContent = row.format ? row.format(raw) : String(raw);
        tr.append(td1, td2);
        table.appendChild(tr);
      }
      statsSec.appendChild(table);
    } else {
      const noStats = document.createElement('div');
      noStats.style.color = 'var(--text-dim)';
      noStats.textContent = '統計データなし';
      statsSec.appendChild(noStats);
    }

    // 5. 部屋一覧
    const roomsSec = document.createElement('section');
    roomsSec.className = 'mr-section';
    const rooms = rec.map?.rooms ?? [];
    const roomsTitle = document.createElement('h2');
    roomsTitle.className = 'mr-section-title';
    roomsTitle.textContent = `部屋一覧 (${rooms.length})`;
    roomsSec.appendChild(roomsTitle);

    if (rooms.length === 0) {
      const noRooms = document.createElement('div');
      noRooms.style.color = 'var(--text-dim)';
      noRooms.textContent = '部屋データなし';
      roomsSec.appendChild(noRooms);
    } else {
      const rList = document.createElement('div');
      rList.className = 'mr-room-list';
      for (const room of rooms) {
        rList.appendChild(this.buildRoomItem(room));
      }
      roomsSec.appendChild(rList);
    }

    this.rightPaneEl.append(metaSec, reviewSec, issueSec, statsSec, roomsSec);
  }

  private buildRoomItem(room: RoomDef): HTMLElement {
    const item = document.createElement('div');
    item.className = `mr-room-item${room.id === this.selectedRoomId ? ' active' : ''}`;
    item.dataset.roomId = room.id;
    item.addEventListener('click', () => {
      this.selectRoom(room.id);
    });

    const left = document.createElement('div');
    left.style.display = 'flex';
    left.style.flexDirection = 'column';
    const nameEl = document.createElement('span');
    nameEl.style.fontWeight = '600';
    nameEl.textContent = `${tRoomName(room.name)}${room.outdoor ? ' [屋外]' : ''}`;
    const idEl = document.createElement('span');
    idEl.className = 'mr-mono';
    idEl.style.fontSize = '10px';
    idEl.style.color = 'var(--text-dim)';
    idEl.textContent = room.id;
    left.append(nameEl, idEl);

    const right = document.createElement('span');
    right.className = 'mr-mono';
    right.style.fontSize = '11px';
    right.style.color = 'var(--text-dim)';
    right.textContent = `${room.width.toFixed(1)}×${room.depth.toFixed(1)}m · y=${room.floorY ?? 0}`;

    item.append(left, right);
    return item;
  }

  private buildReviewSection(rec: MapReviewRecord): HTMLElement {
    const sec = document.createElement('section');
    sec.className = 'mr-section';

    const title = document.createElement('h2');
    title.className = 'mr-section-title';
    title.textContent = 'レビュー記録';

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'mr-btn mr-btn-sm';
    exportBtn.textContent = '結果 JSON 保存';
    exportBtn.addEventListener('click', () => this.exportReviewsJson());
    title.appendChild(exportBtn);

    const current = this.reviews[rec.id] ?? { note: '', updatedAt: '' };

    const btnGroup = document.createElement('div');
    btnGroup.className = 'mr-verdict-group';

    const verdictDefs: Array<{ verdict: ReviewVerdict; label: string; activeClass: string }> = [
      { verdict: 'ok', label: 'OK', activeClass: 'active-ok' },
      { verdict: 'check', label: '要確認', activeClass: 'active-check' },
      { verdict: 'ng', label: 'NG', activeClass: 'active-ng' },
    ];

    const buttons: HTMLButtonElement[] = [];
    const syncButtons = (active: ReviewVerdict | undefined): void => {
      verdictDefs.forEach((def, idx) => {
        const b = buttons[idx]!;
        b.classList.remove('active-ok', 'active-check', 'active-ng');
        if (active === def.verdict) b.classList.add(def.activeClass);
      });
    };

    for (const def of verdictDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mr-verdict-btn';
      btn.textContent = def.label;
      btn.addEventListener('click', () => {
        const prev = this.reviews[rec.id]?.verdict;
        const nextVerdict = prev === def.verdict ? undefined : def.verdict;
        this.updateReview(rec.id, { verdict: nextVerdict, note: textarea.value });
        syncButtons(nextVerdict);
      });
      buttons.push(btn);
      btnGroup.appendChild(btn);
    }
    syncButtons(current.verdict);

    const textarea = document.createElement('textarea');
    textarea.className = 'mr-textarea';
    textarea.placeholder = '気づいた点・修正メモを入力...';
    textarea.value = current.note;
    textarea.addEventListener('input', () => {
      this.updateReview(rec.id, {
        verdict: this.reviews[rec.id]?.verdict,
        note: textarea.value,
      });
    });

    sec.append(title, btnGroup, textarea);
    return sec;
  }

  private updateReview(recordId: string, patch: { verdict?: ReviewVerdict; note: string }): void {
    if (!patch.verdict && !patch.note.trim()) {
      delete this.reviews[recordId];
    } else {
      this.reviews[recordId] = {
        verdict: patch.verdict,
        note: patch.note,
        updatedAt: new Date().toISOString(),
      };
    }
    this.saveReviews();
    this.renderSummary(this.bundle?.records ?? []);
    this.renderRecordList();
  }

  private loadReviews(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object') {
          this.reviews = parsed as Record<string, ReviewEntry>;
          return;
        }
      }
    } catch {
      // プライベートモード等ではメモリフォールバック
    }
    this.reviews = { ...this.memoryFallback };
  }

  private saveReviews(): void {
    this.memoryFallback = { ...this.reviews };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.reviews));
    } catch {
      // プライベートモード等では無視
    }
  }

  private exportReviewsJson(): void {
    const records = this.bundle?.records ?? [];
    const recordMap = new Map(records.map((r) => [r.id, r]));
    const entries = Object.entries(this.reviews).map(([id, review]) => {
      const rec = recordMap.get(id);
      return {
        id,
        label: rec?.label,
        stageId: rec?.stageId,
        generatorId: rec?.generatorId,
        motifId: rec?.motifId,
        seed: rec?.seed,
        verdict: review.verdict ?? null,
        note: review.note,
        updatedAt: review.updatedAt,
      };
    });

    const payload = {
      exportedAt: new Date().toISOString(),
      totalReviewed: entries.length,
      entries,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cqb-map-review-results-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  destroy(): void {
    this.planCanvas.destroy();
  }
}
