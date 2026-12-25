import { t, tRoomName } from '../core/i18n';
import { ReplayState, type Replay, type ReplayEvent, type ReplayPose, type ReplaySide } from '../rules/ReplayRecorder';
import { collectFloorLevels, computePlanTransform, drawFloorPlan, floorLabelAt, resolveActiveFloor, type PlanTransform } from './Minimap';
import { THEME } from './theme';

/**
 * 突入リプレイ: 間取り図の上で全員の動きと発砲を再生し、動画ファイルにも書き出せる。
 * 階が複数あるときは並べて全階を同時に見せる（誰がどの階にいるか切り替えずに追えるように）。
 * 絵は 1 枚の canvas だけに描き、録画にはその canvas をそのまま使う。
 */

const STYLE_ID = 'replay-screen-style';
const CSS = `
.rpl-overlay{position:fixed;inset:0;z-index:26;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:14px;box-sizing:border-box;background:rgba(3,6,10,.94);color:#e6eef8;font:14px/1.5 'Hiragino Sans','Yu Gothic UI','Segoe UI',system-ui,sans-serif}
.rpl-overlay *{box-sizing:border-box}
.rpl-canvas{display:block;min-height:0;max-width:100%;max-height:calc(100vh - 110px);aspect-ratio:16/9;border:1px solid #2d4159;border-radius:10px;cursor:pointer}
.rpl-bar{display:flex;align-items:center;gap:10px;width:min(1180px,100%);flex-wrap:wrap}
.rpl-btn{padding:8px 13px;border-radius:7px;cursor:pointer;font:bold 13px sans-serif;color:#dce6f2;background:rgba(25,37,52,.95);border:1px solid #3c526b;white-space:nowrap}
.rpl-btn:hover:not(:disabled){background:#213248;border-color:#7fb4ec}
.rpl-btn:disabled{opacity:.55;cursor:default}
.rpl-btn.main{color:${THEME.ctaText};background:${THEME.ctaBg};border:none;min-width:92px}
.rpl-btn:focus-visible,.rpl-seek:focus-visible{outline:2px solid #7fb4ec;outline-offset:2px}
.rpl-seek{flex:1 1 200px;min-width:120px;accent-color:${THEME.select}}
.rpl-time{font:bold 13px monospace;color:#c7d8ea;white-space:nowrap}
`;

/** 論理的な大きさ。実際の画素数は SCALE 倍 */
const W = 1280;
const H = 720;
const SCALE = 1.25;
const HEADER = 54;
const FOOTER = 46;
const SPEEDS = [1, 2, 4, 8, 16] as const;
/** 開いた時に選ぶ速さ: この秒数に収まる最も遅いもの */
const TARGET_SEC = 45;
/** 最後の場面を見せておく秒数（動画の終わりにも付く） */
const OUTRO_SEC = 2;
const TRAIL_SEC = 4;

const SIDE_COLOR: Record<ReplaySide, string> = { swat: '#56c8d8', suspect: '#ff6b6b', civilian: '#ffd24d' };

const VIDEO_TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'] as const;

export interface ReplayScreenOptions {
  /** 見出し（建物名など） */
  title: string;
  seed?: number;
  /** 最後に出す結果（例: RANK A） */
  verdict: string;
  failed: boolean;
  onClose: () => void;
}

interface Panel {
  floorY: number;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  plan: HTMLCanvasElement;
  xf: PlanTransform;
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** この録画形式で書き出せるか。書き出せなければ null */
export function pickVideoType(): string | null {
  if (typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return null;
  return VIDEO_TYPES.find((v) => MediaRecorder.isTypeSupported(v)) ?? null;
}

export class ReplayScreen {
  private readonly root = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly playBtn = document.createElement('button');
  private readonly speedBtn = document.createElement('button');
  private readonly saveBtn = document.createElement('button');
  private readonly seek = document.createElement('input');
  private readonly timeEl = document.createElement('span');
  private readonly panels: Panel[] = [];
  private readonly floors: number[];
  private readonly poses: ReplayPose[] = [];
  private readonly trailPoses: ReplayPose[] = [];
  private time = 0;
  private outro = 0;
  private speed: number;
  private playing = true;
  private raf = 0;
  private last = 0;
  private disposed = false;
  private recorder: MediaRecorder | null = null;

  constructor(
    parent: HTMLElement,
    private readonly replay: Replay,
    private readonly opts: ReplayScreenOptions,
  ) {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this.speed = SPEEDS.find((s) => replay.durationSec / s <= TARGET_SEC) ?? SPEEDS[SPEEDS.length - 1]!;
    this.floors = this.usedFloors();

    this.root.className = 'rpl-overlay';
    this.root.dataset.role = 'replay';
    this.canvas.className = 'rpl-canvas';
    this.canvas.width = W * SCALE;
    this.canvas.height = H * SCALE;
    this.ctx = this.canvas.getContext('2d');
    this.canvas.addEventListener('click', this.toggle);

    const bar = document.createElement('div');
    bar.className = 'rpl-bar';
    const button = (el: HTMLButtonElement, cls: string, action: string, onClick: () => void): HTMLButtonElement => {
      el.type = 'button';
      el.className = cls;
      el.dataset.action = action;
      el.addEventListener('click', onClick);
      return el;
    };
    this.seek.type = 'range';
    this.seek.className = 'rpl-seek';
    this.seek.min = '0';
    this.seek.max = String(replay.durationSec);
    this.seek.step = '0.1';
    this.seek.setAttribute('aria-label', t('再生位置', 'Playback position'));
    this.seek.addEventListener('input', () => this.seekTo(Number(this.seek.value)));
    this.timeEl.className = 'rpl-time';
    const close = button(document.createElement('button'), 'rpl-btn', 'replay-close', () => this.close());
    close.textContent = t('✕ 閉じる (Esc)', '✕ Close (Esc)');
    bar.append(
      button(this.playBtn, 'rpl-btn main', 'replay-play', this.toggle),
      button(this.speedBtn, 'rpl-btn', 'replay-speed', () => this.cycleSpeed()),
      this.seek,
      this.timeEl,
    );
    if (pickVideoType()) bar.append(button(this.saveBtn, 'rpl-btn', 'replay-save', () => this.toggleRecording()));
    bar.append(close);
    this.root.append(this.canvas, bar);
    parent.appendChild(this.root);

    this.layout();
    this.syncControls();
    // リザルト画面のキー操作（Enter = 次の現場など）が裏で動かないよう、先に受け取って止める
    window.addEventListener('keydown', this.onKey, true);
    this.playBtn.focus({ preventScroll: true });
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ---------- 操作 ----------

  private readonly toggle = (): void => {
    if (this.recorder) return;
    if (!this.playing && this.time >= this.replay.durationSec) this.seekTo(0);
    this.playing = !this.playing;
    this.syncControls();
  };

  private cycleSpeed(): void {
    if (this.recorder) return;
    const i = SPEEDS.indexOf(this.speed as (typeof SPEEDS)[number]);
    this.speed = SPEEDS[(i + 1) % SPEEDS.length]!;
    this.syncControls();
  }

  private seekTo(sec: number): void {
    if (this.recorder) return;
    this.time = Math.max(0, Math.min(this.replay.durationSec, sec));
    this.outro = 0;
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    // ボタン上の Enter / Space と Tab 移動はブラウザに任せる
    e.stopImmediatePropagation();
    const onControl = e.target instanceof HTMLButtonElement;
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.code === 'Space' && !onControl) {
      e.preventDefault();
      this.toggle();
    } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
      this.seekTo(this.time + (e.code === 'ArrowLeft' ? -5 : 5));
    }
  };

  private close(): void {
    if (this.disposed) return;
    this.dispose();
    this.opts.onClose();
  }

  private syncControls(): void {
    const rec = this.recorder !== null;
    this.playBtn.textContent = this.playing ? t('⏸ 停止', '⏸ Pause') : t('▶ 再生', '▶ Play');
    this.speedBtn.textContent = t(`速さ ${this.speed}×`, `Speed ${this.speed}×`);
    this.saveBtn.textContent = rec ? t('■ 書き出しを中止', '■ Cancel export') : t('⬇ 動画で保存', '⬇ Save video');
    for (const el of [this.playBtn, this.speedBtn, this.seek]) el.disabled = rec;
  }

  // ---------- 録画 ----------

  private toggleRecording(): void {
    if (this.recorder) {
      const r = this.recorder;
      this.recorder = null;
      r.ondataavailable = null;
      r.onstop = null;
      if (r.state !== 'inactive') r.stop();
      for (const tr of r.stream.getTracks()) tr.stop();
      this.playing = false;
      this.syncControls();
      return;
    }
    const type = pickVideoType();
    if (!type) return;
    this.seekTo(0);
    this.playing = true;
    const rec = new MediaRecorder(this.canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      for (const tr of rec.stream.getTracks()) tr.stop();
      if (this.disposed) return;
      this.recorder = null;
      this.download(new Blob(chunks, { type: type.split(';')[0] }), type.startsWith('video/mp4') ? 'mp4' : 'webm');
      this.syncControls();
    };
    this.recorder = rec;
    rec.start(1000);
    this.syncControls();
  }

  private download(blob: Blob, ext: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `breach-point-${this.opts.seed ?? 'replay'}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  // ---------- 配置 ----------

  /** 誰かが一度でも居た階だけを並べる */
  private usedFloors(): number[] {
    const all = collectFloorLevels(this.replay.map);
    const used = new Set<number>();
    const step = Math.max(1, this.replay.durationSec / 60);
    for (let s = 0; s <= this.replay.durationSec; s += step) {
      for (const p of this.replay.poseAt(s, this.poses)) if (p.state !== ReplayState.Gone) used.add(resolveActiveFloor(p.y, all).floorY);
    }
    return all.filter((f) => used.has(f));
  }

  private layout(): void {
    const { map } = this.replay;
    const all = collectFloorLevels(map);
    const n = Math.max(1, this.floors.length);
    const areaH = H - HEADER - FOOTER;
    // 敷地の縦横比に合わせ、図がいちばん大きくなる並べ方を選ぶ
    const aspect = map.floor.width / map.floor.depth;
    let cols = 1;
    let best = 0;
    for (let c = 1; c <= n; c++) {
      const w = W / c;
      const h = areaH / Math.ceil(n / c);
      const size = Math.min(w, h * aspect);
      if (size > best) {
        best = size;
        cols = c;
      }
    }
    const rows = Math.ceil(n / cols);
    this.floors.forEach((floorY, i) => {
      const w = W / cols;
      const h = areaH / rows;
      const plan = document.createElement('canvas');
      plan.width = Math.round(w * SCALE);
      plan.height = Math.round(h * SCALE);
      const ctx = plan.getContext('2d');
      if (ctx) {
        ctx.scale(SCALE, SCALE);
        drawFloorPlan(ctx, map, { width: w, height: h, padding: 14, compact: true, floorY, showRoomLabels: false });
      }
      this.panels.push({
        floorY,
        label: floorLabelAt(all.indexOf(floorY), all),
        x: (i % cols) * w,
        y: HEADER + Math.floor(i / cols) * h,
        w,
        h,
        plan,
        xf: computePlanTransform(map, w, h, 14),
      });
    });
  }

  private panelAt(y: number): Panel | undefined {
    const f = resolveActiveFloor(y, this.floors).floorY;
    return this.panels.find((p) => p.floorY === f);
  }

  // ---------- 描画 ----------

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.playing) {
      this.time = Math.min(this.replay.durationSec, this.time + dt * this.speed);
      if (this.time >= this.replay.durationSec) {
        this.outro += dt;
        if (this.outro >= OUTRO_SEC) {
          this.playing = false;
          if (this.recorder?.state === 'recording') this.recorder.stop();
          this.syncControls();
        }
      }
    }
    this.seek.value = String(this.time);
    this.timeEl.textContent = `${clock(this.time)} / ${clock(this.replay.durationSec)}`;
    this.draw();
  };

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#0b1118';
    ctx.fillRect(0, 0, W, H);
    for (const p of this.panels) {
      ctx.drawImage(p.plan, p.x, p.y, p.w, p.h);
      if (this.panels.length > 1) {
        ctx.fillStyle = '#7f93a8';
        ctx.font = 'bold 15px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(p.label, p.x + 14, p.y + 10);
      }
    }
    const blackout = this.isBlackout();
    if (blackout) {
      ctx.fillStyle = 'rgba(2,6,16,.45)';
      ctx.fillRect(0, HEADER, W, H - HEADER - FOOTER);
    }
    this.drawTrails(ctx);
    for (const e of this.replay.events) {
      if (e.t > this.time) break;
      this.drawEvent(ctx, e);
    }
    this.replay.poseAt(this.time, this.poses);
    // 倒れた人を下に、プレイヤーをいちばん上に描く
    const order = [...this.poses].sort((a, b) => rank(a) - rank(b));
    for (const p of order) this.drawActor(ctx, p);
    this.drawHeader(ctx, blackout);
    this.drawFeed(ctx);
    if (this.time >= this.replay.durationSec) this.drawVerdict(ctx);
  }

  private isBlackout(): boolean {
    let off = false;
    for (const e of this.replay.events) {
      if (e.t > this.time) break;
      if (e.kind === 'power') off = e.on === false;
    }
    return off;
  }

  private drawTrails(ctx: CanvasRenderingContext2D): void {
    const steps = 8;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    let prev: { x: number; z: number; y: number; on: boolean }[] = [];
    for (let i = 0; i <= steps; i++) {
      const at = this.time - TRAIL_SEC * (1 - i / steps);
      if (at < 0) continue;
      const poses = this.replay.poseAt(at, this.trailPoses);
      const cur = poses.map((p) => ({ x: p.x, z: p.z, y: p.y, on: p.state === ReplayState.Active }));
      poses.forEach((p, k) => {
        const a = prev[k];
        const b = cur[k]!;
        if (!a?.on || !b.on) return;
        const panel = this.panelAt(b.y);
        if (!panel || panel !== this.panelAt(a.y)) return;
        ctx.globalAlpha = (0.5 * i) / steps;
        ctx.strokeStyle = SIDE_COLOR[p.side];
        ctx.beginPath();
        ctx.moveTo(panel.x + panel.xf.toX(a.x), panel.y + panel.xf.toY(a.z));
        ctx.lineTo(panel.x + panel.xf.toX(b.x), panel.y + panel.xf.toY(b.z));
        ctx.stroke();
      });
      prev = cur;
    }
    ctx.globalAlpha = 1;
  }

  /** 早送りでも見えるよう、短い出来事は画面上の時間で一定の長さだけ残す */
  private drawEvent(ctx: CanvasRenderingContext2D, e: ReplayEvent): void {
    const age = this.time - e.t;
    const hold = (sec: number): number => sec * Math.max(1, this.speed * 0.6);
    const panel = this.panelAt(e.y - (e.kind === 'shot' ? 1.4 : 0));
    if (!panel) return;
    const x = panel.x + panel.xf.toX(e.x);
    const y = panel.y + panel.xf.toY(e.z);
    const r = (e.radius ?? 2) * panel.xf.scale;
    if (e.kind === 'shot') {
      const life = hold(0.22);
      if (age > life) return;
      ctx.globalAlpha = 1 - age / life;
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      if (e.to) {
        ctx.strokeStyle = e.side ? SIDE_COLOR[e.side] : '#fff3c4';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(panel.x + panel.xf.toX(e.to.x), panel.y + panel.xf.toY(e.to.z));
        ctx.stroke();
      }
    } else if (e.kind === 'gas') {
      if (age > 20) return;
      ctx.globalAlpha = 0.35 * Math.min(1, (20 - age) / 5);
      ctx.fillStyle = '#c9d68a';
      ctx.beginPath();
      ctx.arc(x, y, r * Math.min(1, 0.3 + age / 3), 0, Math.PI * 2);
      ctx.fill();
    } else if (e.kind === 'flash' || e.kind === 'blast' || e.kind === 'kick') {
      const life = hold(0.6);
      if (age > life) return;
      const k = age / life;
      ctx.globalAlpha = (1 - k) * 0.85;
      ctx.strokeStyle = e.kind === 'flash' ? '#ffffff' : '#ff9d4a';
      ctx.lineWidth = e.kind === 'kick' ? 2 : 4;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(6, (e.kind === 'kick' ? Math.min(r, 22) : r) * (0.2 + 0.8 * k)), 0, Math.PI * 2);
      ctx.stroke();
    } else if (e.kind === 'down') {
      const life = hold(0.9);
      if (age > life) return;
      ctx.globalAlpha = 1 - age / life;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 8 + (18 * age) / life, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private drawActor(ctx: CanvasRenderingContext2D, p: ReplayPose): void {
    if (p.state === ReplayState.Gone) return;
    const panel = this.panelAt(p.y);
    if (!panel) return;
    const x = panel.x + panel.xf.toX(p.x);
    const y = panel.y + panel.xf.toY(p.z);
    const color = SIDE_COLOR[p.side];
    const r = p.isPlayer ? 7.5 : 6;
    ctx.lineWidth = 2;
    if (p.state === ReplayState.Down) {
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x - 5, y - 5);
      ctx.lineTo(x + 5, y + 5);
      ctx.moveTo(x + 5, y - 5);
      ctx.lineTo(x - 5, y + 5);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }
    const active = p.state === ReplayState.Active;
    if (active && p.side !== 'civilian') {
      const hx = -Math.sin(p.yawRad);
      const hy = -Math.cos(p.yawRad);
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + hx * (r + 8), y + hy * (r + 8));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    // 投降・拘束・保護された人は中抜きの丸
    ctx.fillStyle = active ? color : '#0b1118';
    ctx.fill();
    ctx.strokeStyle = p.isPlayer ? '#ffffff' : active ? '#0b1118' : color;
    ctx.stroke();
    if (p.state === ReplayState.Secured) {
      ctx.fillStyle = '#8fe38f';
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawHeader(ctx: CanvasRenderingContext2D, blackout: boolean): void {
    ctx.fillStyle = '#101822';
    ctx.fillRect(0, 0, W, HEADER);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '900 22px Impact, "Arial Black", sans-serif';
    ctx.fillStyle = '#f4f7fb';
    ctx.fillText('BREACH', 18, HEADER / 2);
    const bw = ctx.measureText('BREACH ').width;
    ctx.fillStyle = '#ffd24d';
    ctx.fillText('POINT', 18 + bw, HEADER / 2);
    const left = 18 + bw + ctx.measureText('POINT').width + 18;
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#c7d8ea';
    ctx.fillText(this.opts.seed === undefined ? this.opts.title : `${this.opts.title}   SEED ${this.opts.seed}`, left, HEADER / 2);
    ctx.textAlign = 'right';
    ctx.font = 'bold 22px monospace';
    ctx.fillStyle = '#f4f7fb';
    ctx.fillText(clock(this.time), W - 18, HEADER / 2);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = blackout ? '#8fb4ff' : '#7f93a8';
    ctx.fillText(blackout ? t('停電中', 'BLACKOUT') : `${this.speed}×`, W - 100, HEADER / 2);
  }

  private feedText(e: ReplayEvent): string | null {
    const who = e.actor === undefined ? '' : (this.replay.actors[e.actor]?.label ?? '');
    switch (e.kind) {
      case 'down':
        return t(`${who} が倒れた`, `${who} is down`);
      case 'yield':
        return e.side === 'civilian' ? null : t(`${who} が投降`, `${who} surrendered`);
      case 'secured':
        return e.side === 'civilian' ? t(`${who} を保護`, `${who} secured`) : t(`${who} を拘束`, `${who} restrained`);
      case 'flash':
        return t('閃光弾', 'Flashbang');
      case 'gas':
        return t('CS ガス', 'CS gas');
      case 'blast':
        return t('爆発', 'Explosion');
      case 'kick':
        return t('ドアを突破', 'Door breached');
      case 'power':
        return e.on ? t('電気が戻った', 'Power restored') : t('停電', 'Power cut');
      default:
        return null;
    }
  }

  /** 直近の出来事と凡例 */
  private drawFeed(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#101822';
    ctx.fillRect(0, H - FOOTER, W, FOOTER);
    const y = H - FOOTER / 2;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const lines: string[] = [];
    for (let i = this.replay.events.length - 1; i >= 0 && lines.length < 4; i--) {
      const e = this.replay.events[i]!;
      if (e.t > this.time) continue;
      const text = this.feedText(e);
      if (!text) continue;
      const room = e.kind === 'power' ? '' : this.roomName(e);
      lines.push(`${clock(e.t)} ${text}${room ? t(`（${room}）`, ` (${room})`) : ''}`);
    }
    let x = 18;
    ctx.font = 'bold 14px sans-serif';
    for (const [i, line] of lines.entries()) {
      const w = ctx.measureText(line).width;
      if (x + w > W - 330) break;
      ctx.fillStyle = i === 0 ? '#f4f7fb' : '#7f93a8';
      ctx.fillText(line, x, y);
      x += w + 26;
    }
    x = W - 300;
    ctx.font = 'bold 13px sans-serif';
    for (const [side, label] of [
      ['swat', 'SWAT'],
      ['suspect', t('容疑者', 'Suspects')],
      ['civilian', t('人質', 'Hostages')],
    ] as const) {
      ctx.fillStyle = SIDE_COLOR[side];
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c7d8ea';
      ctx.fillText(label, x + 12, y);
      x += 98;
    }
  }

  private roomName(e: ReplayEvent): string {
    const r = this.replay.map.rooms.find(
      (q) => Math.abs((q.floorY ?? 0) - e.y) < 1.8 && Math.abs(e.x - q.x) <= q.width / 2 && Math.abs(e.z - q.z) <= q.depth / 2,
    );
    return r ? tRoomName(r.name) : '';
  }

  private drawVerdict(ctx: CanvasRenderingContext2D): void {
    ctx.globalAlpha = Math.min(1, this.outro / 0.5 + (this.playing ? 0 : 1));
    ctx.fillStyle = 'rgba(6,10,16,.78)';
    ctx.fillRect(0, H / 2 - 56, W, 112);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 52px Impact, "Arial Black", sans-serif';
    ctx.fillStyle = this.opts.failed ? THEME.bad : THEME.reward;
    ctx.fillText(this.opts.verdict, W / 2, H / 2);
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey, true);
    if (this.recorder) {
      this.recorder.onstop = null;
      if (this.recorder.state !== 'inactive') this.recorder.stop();
      for (const tr of this.recorder.stream.getTracks()) tr.stop();
      this.recorder = null;
    }
    this.root.remove();
  }
}

function rank(p: ReplayPose): number {
  if (p.isPlayer) return 3;
  return p.state === ReplayState.Down ? 0 : p.state === ReplayState.Active ? 2 : 1;
}
