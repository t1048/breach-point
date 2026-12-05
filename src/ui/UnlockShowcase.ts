import * as THREE from 'three';
import { isEn, t } from '../core/i18n';
import { ViewModel } from '../player/ViewModel';
import type { GameMode, UnlockEntry } from '../rules/Progression';
import type { TextureLibrary } from '../world/Materials';
import { TrapModelKit } from '../world/TrapModel';

/**
 * レベルアップ時の「NEW UNLOCK!」演出。
 * リザルト画面の上に全画面オーバーレイを重ね、解放項目ごとに 3D モデル（武器・ガジェット・ベスト・盾・
 * バリケード・建物・交渉カード等）を中央で回転させる。クリック / Space / Enter で次へ、Esc で全スキップ。
 * WebGL が使えない環境（テスト等）ではモデル無しの文字演出だけで動く。
 */

const STYLE_ID = 'cqb-unlock-showcase-style';
const CSS = `
.cqb-us{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;align-items:center;justify-content:center;
  overflow:hidden;color:#fff;font-family:"Arial Black",Impact,sans-serif;cursor:pointer;user-select:none;
  background:radial-gradient(circle at 50% 45%,#3a1460 0%,#140726 55%,#05010c 100%);animation:cqb-us-in .25s ease-out}
.cqb-us-rays{position:absolute;left:50%;top:45%;width:240vmax;height:240vmax;margin:-120vmax 0 0 -120vmax;pointer-events:none;opacity:.32;
  background:repeating-conic-gradient(from 0deg,#ffd24d 0deg 7deg,transparent 7deg 20deg);animation:cqb-us-spin 14s linear infinite;
  -webkit-mask:radial-gradient(circle,#000 0%,transparent 55%);mask:radial-gradient(circle,#000 0%,transparent 55%)}
.cqb-us-head{position:relative;font-size:clamp(30px,7vw,64px);letter-spacing:.06em;text-align:center;
  background:linear-gradient(90deg,#ff3d6e,#ffd24d,#5cff8d,#4dd2ff,#c45cff,#ff3d6e);background-size:300% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-stroke:2px #fff;
  filter:drop-shadow(0 4px 0 #000) drop-shadow(0 0 18px rgba(255,210,77,.7));
  animation:cqb-us-rainbow 1.6s linear infinite,cqb-us-bounce .9s ease-in-out infinite}
.cqb-us-count{position:relative;margin-top:4px;font:bold 14px sans-serif;color:#ffe9a8;letter-spacing:.2em}
.cqb-us-stage{position:relative;width:min(86vw,440px);height:min(48vh,330px);margin:6px 0}
.cqb-us-stage canvas{width:100%!important;height:100%!important;display:block}
.cqb-us-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:120px;animation:cqb-us-spinY 2.4s linear infinite}
.cqb-us-name{position:relative;max-width:90vw;text-align:center;font-size:clamp(22px,4.6vw,38px);color:#ffd24d;
  -webkit-text-stroke:1.5px #000;text-shadow:0 3px 0 #000,0 0 14px rgba(255,140,0,.8)}
.cqb-us-name.pop{animation:cqb-us-pop .55s cubic-bezier(.2,1.8,.4,1)}
.cqb-us-desc{position:relative;max-width:min(90vw,520px);margin-top:8px;text-align:center;font:15px/1.5 sans-serif;color:#f3e9ff;text-shadow:0 2px 0 #000}
.cqb-us-tag{display:inline-block;margin-bottom:6px;padding:2px 10px;border-radius:3px;font:bold 12px sans-serif;letter-spacing:.15em;color:#000}
.cqb-us-btn{position:relative;margin-top:18px;padding:10px 34px;font:bold 18px "Arial Black",sans-serif;letter-spacing:.1em;cursor:pointer;
  color:#2a1400;background:linear-gradient(#ffe680,#ffb300);border:3px solid #fff;border-radius:999px;box-shadow:0 5px 0 #8a5200,0 0 20px rgba(255,200,0,.6);
  animation:cqb-us-blink 1s steps(2) infinite}
.cqb-us-btn:active{transform:translateY(3px);box-shadow:0 2px 0 #8a5200}
.cqb-us-hint{position:relative;margin-top:8px;font:12px sans-serif;color:#b9a7d6}
.cqb-us-spark{position:absolute;width:10px;height:10px;pointer-events:none;border-radius:2px;animation:cqb-us-fall linear forwards}
@keyframes cqb-us-in{from{opacity:0;transform:scale(1.08)}to{opacity:1;transform:none}}
@keyframes cqb-us-spin{to{transform:rotate(360deg)}}
@keyframes cqb-us-spinY{to{transform:rotateY(360deg)}}
@keyframes cqb-us-rainbow{to{background-position:300% 0}}
@keyframes cqb-us-bounce{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-8px) rotate(2deg)}}
@keyframes cqb-us-pop{0%{transform:scale(.2);opacity:0}100%{transform:scale(1);opacity:1}}
@keyframes cqb-us-blink{50%{filter:brightness(1.25)}}
@keyframes cqb-us-fall{from{transform:translate3d(0,-10vh,0) rotate(0)}to{transform:translate3d(var(--dx),110vh,0) rotate(720deg)}}
@media (prefers-reduced-motion:reduce){.cqb-us *,.cqb-us{animation-duration:0s!important;animation-iteration-count:1!important}}
`;

const SPARK_COLORS = ['#ffd24d', '#ff3d6e', '#5cff8d', '#4dd2ff', '#c45cff', '#ffffff'];

/** 解放 ID → 3D の見せ方 */
type ModelKind =
  | { kind: 'weapon'; style: string }
  | { kind: 'vest'; color: number; plates: number }
  | { kind: 'nvg' }
  | { kind: 'shield' }
  | { kind: 'c2' }
  | { kind: 'planks'; oneWay: boolean; window: boolean }
  | { kind: 'trap' }
  | { kind: 'building'; floors: number; width: number }
  | { kind: 'card'; icon: string; color: string };

function modelFor(entry: UnlockEntry): ModelKind {
  const id = entry.id;
  if (id.startsWith('weapon:')) return { kind: 'weapon', style: id.slice('weapon:'.length) };
  if (id === 'gadget:optiwand') return { kind: 'weapon', style: 'optiwand' };
  if (id === 'gadget:teargas') return { kind: 'weapon', style: 'teargas' };
  if (id === 'gadget:nvg') return { kind: 'nvg' };
  if (id === 'vest:light') return { kind: 'vest', color: 0x6b7a5a, plates: 1 };
  if (id === 'vest:standard') return { kind: 'vest', color: 0x3f4a3a, plates: 2 };
  if (id === 'vest:heavy') return { kind: 'vest', color: 0x23282c, plates: 3 };
  if (id === 'squad:shield') return { kind: 'shield' };
  if (id === 'breach:c2') return { kind: 'c2' };
  if (id === 'fortify:window') return { kind: 'planks', oneWay: false, window: true };
  if (id === 'fortify:arch_plank') return { kind: 'planks', oneWay: false, window: false };
  if (id === 'fortify:arch_oneway') return { kind: 'planks', oneWay: true, window: false };
  if (id === 'fortify:trap') return { kind: 'trap' };
  if (id === 'stage:random_house') return { kind: 'building', floors: 2, width: 3 };
  if (id === 'stage:random_embassy') return { kind: 'building', floors: 4, width: 5 };
  if (id === 'motifs:small_all') return { kind: 'building', floors: 1, width: 2 };
  if (id.startsWith('neg:')) return { kind: 'card', icon: '🗣️', color: entry.mode === 'suspect' ? '#c0392b' : '#1f6fb2' };
  if (id === 'mode:suspect') return { kind: 'card', icon: '🎭', color: '#c0392b' };
  if (id === 'entry:stealth') return { kind: 'card', icon: '🤫', color: '#2c3e50' };
  if (id === 'squad:loadout') return { kind: 'card', icon: '🎒', color: '#1f6fb2' };
  if (id === 'squad:gadgets') return { kind: 'card', icon: '💥', color: '#1f6fb2' };
  if (id === 'ally:policy') return { kind: 'card', icon: '🧑‍🤝‍🧑', color: '#c0392b' };
  return { kind: 'card', icon: '★', color: '#7d3cbd' };
}

/** 2D フォールバック表示用の絵文字 */
function fallbackIcon(m: ModelKind): string {
  switch (m.kind) {
    case 'weapon':
      return m.style === 'optiwand' ? '🔭' : m.style === 'teargas' ? '💨' : '🔫';
    case 'vest':
      return '🦺';
    case 'nvg':
      return '🥽';
    case 'shield':
      return '🛡️';
    case 'c2':
      return '🧨';
    case 'planks':
      return '🪵';
    case 'trap':
      return '💣';
    case 'building':
      return '🏢';
    case 'card':
      return m.icon;
  }
}

export class UnlockShowcase {
  private readonly el: HTMLDivElement;
  private readonly stageEl: HTMLDivElement;
  private readonly countEl: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
  private readonly descEl: HTMLDivElement;
  private readonly tagEl: HTMLSpanElement;
  private readonly btn: HTMLButtonElement;
  private index = -1;
  private disposed = false;
  private raf = 0;
  private lastT = 0;
  private itemT = 0;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private readonly pivot = new THREE.Group();
  private ring: THREE.Mesh | null = null;
  /** 現在表示中モデルの後始末 */
  private modelCleanup: (() => void) | null = null;
  private readonly sceneGeos: THREE.BufferGeometry[] = [];
  private readonly sceneMats: THREE.Material[] = [];

  constructor(
    parent: HTMLElement,
    private readonly items: readonly UnlockEntry[],
    private readonly textures: TextureLibrary | undefined,
    private readonly onDone: () => void,
    /** 項目表示ごとに鳴らす SE（first=true で最初の「デデーン」） */
    private readonly playSound?: (first: boolean) => void,
  ) {
    injectStyle();
    const el = document.createElement('div');
    el.className = 'cqb-us';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', t('新規解放', 'New unlock'));
    const rays = document.createElement('div');
    rays.className = 'cqb-us-rays';
    const head = document.createElement('div');
    head.className = 'cqb-us-head';
    head.textContent = '★ NEW UNLOCK! ★';
    this.countEl = document.createElement('div');
    this.countEl.className = 'cqb-us-count';
    this.stageEl = document.createElement('div');
    this.stageEl.className = 'cqb-us-stage';
    const nameWrap = document.createElement('div');
    nameWrap.style.cssText = 'position:relative;text-align:center';
    this.tagEl = document.createElement('span');
    this.tagEl.className = 'cqb-us-tag';
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'cqb-us-name';
    nameWrap.append(this.tagEl, this.nameEl);
    this.descEl = document.createElement('div');
    this.descEl.className = 'cqb-us-desc';
    this.btn = document.createElement('button');
    this.btn.type = 'button';
    this.btn.className = 'cqb-us-btn';
    const hint = document.createElement('div');
    hint.className = 'cqb-us-hint';
    hint.textContent = t('クリック / Space で次へ ・ Esc でスキップ', 'Click / Space for next · Esc to skip');
    el.append(rays, head, this.countEl, this.stageEl, nameWrap, this.descEl, this.btn, hint);
    el.addEventListener('click', this.onClick);
    parent.appendChild(el);
    this.el = el;
    // リザルト画面の R / Enter（リトライ）より先に拾うため capture で登録
    window.addEventListener('keydown', this.onKey, true);
    this.initThree();
    this.next();
    this.btn.focus();
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  get active(): boolean {
    return !this.disposed;
  }

  private initThree(): void {
    try {
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.25;
      this.stageEl.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
      camera.position.set(0, 0.55, 4.2);
      camera.lookAt(0, 0.05, 0);
      scene.add(new THREE.HemisphereLight(0xfff2d0, 0x30104a, 1.4));
      const key = new THREE.DirectionalLight(0xffffff, 2.6);
      key.position.set(2.5, 3, 3);
      const rimA = new THREE.DirectionalLight(0xff3d9a, 2.2);
      rimA.position.set(-3, 1, -2);
      const rimB = new THREE.DirectionalLight(0x3dd2ff, 2.0);
      rimB.position.set(3, -1, -2.5);
      scene.add(key, rimA, rimB, this.pivot);
      // 足元で回る光る台座リング（アーケード感）
      const ringGeo = new THREE.TorusGeometry(1.05, 0.035, 10, 64);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd24d });
      this.sceneGeos.push(ringGeo);
      this.sceneMats.push(ringMat);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -0.82;
      scene.add(ring);
      this.ring = ring;
      this.renderer = renderer;
      this.scene = scene;
      this.camera = camera;
      this.resize();
    } catch {
      this.renderer = null;
    }
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(1, this.stageEl.clientWidth);
    const h = Math.max(1, this.stageEl.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private next(): void {
    if (this.disposed) return;
    this.index++;
    if (this.index >= this.items.length) {
      this.finish();
      return;
    }
    const item = this.items[this.index]!;
    const last = this.index === this.items.length - 1;
    this.countEl.textContent = this.items.length > 1 ? `${this.index + 1} / ${this.items.length}` : '';
    this.tagEl.textContent = item.mode === 'suspect' ? `SUSPECT Lv.${item.level}` : `SWAT Lv.${item.level}`;
    this.tagEl.style.background = item.mode === 'suspect' ? '#ff7b7b' : '#56c8d8';
    this.nameEl.textContent = isEn() ? item.labelEn : item.labelJa;
    this.nameEl.classList.remove('pop');
    void this.nameEl.offsetWidth; // アニメーション再始動
    this.nameEl.classList.add('pop');
    this.descEl.textContent = isEn() ? item.descEn : item.descJa;
    this.btn.textContent = last ? 'OK!' : 'NEXT ▶';
    this.burst();
    this.playSound?.(this.index === 0);
    this.showModel(item);
  }

  private showModel(item: UnlockEntry): void {
    this.modelCleanup?.();
    this.modelCleanup = null;
    this.pivot.clear();
    this.stageEl.querySelector('.cqb-us-fallback')?.remove();
    const kind = modelFor(item);
    this.itemT = 0;
    if (!this.renderer) {
      const fb = document.createElement('div');
      fb.className = 'cqb-us-fallback';
      fb.textContent = fallbackIcon(kind);
      this.stageEl.appendChild(fb);
      return;
    }
    const built = this.buildModel(kind, item);
    // 大きさを揃えて中央に置く
    const box = new THREE.Box3().setFromObject(built.object);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const holder = new THREE.Group();
    built.object.position.sub(center);
    holder.add(built.object);
    const maxDim = Math.max(size.x, size.y, size.z, 1e-3);
    holder.scale.setScalar(1.75 / maxDim);
    this.pivot.add(holder);
    this.pivot.rotation.set(0, kind.kind === 'weapon' ? Math.PI / 2 : 0, 0);
    this.modelCleanup = built.dispose;
  }

  private buildModel(kind: ModelKind, item: UnlockEntry): { object: THREE.Object3D; dispose: () => void } {
    if (kind.kind === 'weapon' && this.textures) {
      const vm = new ViewModel(this.textures);
      const gun = vm.buildShowcase(kind.style);
      gun.removeFromParent();
      gun.position.set(0, 0, 0);
      gun.rotation.set(0, 0, 0);
      return { object: gun, dispose: () => vm.dispose() };
    }
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const texs: THREE.Texture[] = [];
    const extraDispose: (() => void)[] = [];
    const g = new THREE.Group();
    const mat = (color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1, ...opts });
      mats.push(m);
      return m;
    };
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = g): THREE.Mesh => {
      geos.push(geo);
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    switch (kind.kind) {
      case 'weapon':
      case 'card': {
        const icon = kind.kind === 'card' ? kind.icon : fallbackIcon(kind);
        const color = kind.kind === 'card' ? kind.color : '#555';
        const front = makeCardTexture(icon, isEn() ? item.labelEn : item.labelJa, color, item.mode);
        texs.push(front);
        const back = makeCardBackTexture(color);
        texs.push(back);
        const edge = mat(0xf5e6b8, { metalness: 0.6, roughness: 0.3 });
        const fm = new THREE.MeshStandardMaterial({ map: front, roughness: 0.45 });
        const bm = new THREE.MeshStandardMaterial({ map: back, roughness: 0.45 });
        mats.push(fm, bm);
        const geo = new THREE.BoxGeometry(1.0, 1.4, 0.03);
        geos.push(geo);
        // BoxGeometry 面順: +x, -x, +y, -y, +z(表), -z(裏)
        g.add(new THREE.Mesh(geo, [edge, edge, edge, edge, fm, bm]));
        break;
      }
      case 'vest': {
        const fabric = mat(kind.color, { roughness: 0.9 });
        const strap = mat(0x15181a, { roughness: 0.8 });
        add(new THREE.BoxGeometry(0.9, 1.0, 0.28), fabric, 0, 0, 0);
        add(new THREE.BoxGeometry(0.22, 0.32, 0.26), fabric, -0.3, 0.62, 0);
        add(new THREE.BoxGeometry(0.22, 0.32, 0.26), fabric, 0.3, 0.62, 0);
        const plateMat = mat(0x2b2f33, { metalness: 0.4, roughness: 0.4 });
        for (let i = 0; i < kind.plates; i++) {
          add(new THREE.BoxGeometry(0.6 - i * 0.08, 0.5 - i * 0.06, 0.05), plateMat, 0, 0.12, 0.16 + i * 0.04);
        }
        for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.2, 0.22, 0.12), strap, -0.27 + i * 0.27, -0.32, 0.18);
        if (kind.plates >= 3) {
          add(new THREE.BoxGeometry(0.4, 0.3, 0.3), fabric, 0, 0.82, -0.02); // 首プロテクター
        }
        break;
      }
      case 'nvg': {
        const body = mat(0x22262a, { roughness: 0.5 });
        const lens = mat(0x30ff6a, { emissive: 0x20ff60, emissiveIntensity: 1.4, roughness: 0.2 });
        add(new THREE.BoxGeometry(0.9, 0.32, 0.4), body, 0, 0, 0);
        for (const x of [-0.24, 0.24]) {
          const tube = add(new THREE.CylinderGeometry(0.14, 0.15, 0.5, 20).rotateX(Math.PI / 2), body, x, 0, 0.35);
          add(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 20).rotateX(Math.PI / 2), lens, 0, 0, 0.26, tube);
        }
        add(new THREE.BoxGeometry(0.16, 0.5, 0.14), body, 0, 0.36, -0.1);
        add(new THREE.TorusGeometry(0.55, 0.04, 8, 32, Math.PI), mat(0x3b3020), 0, 0.2, -0.35);
        break;
      }
      case 'shield': {
        const face = mat(0x1d2126, { metalness: 0.5, roughness: 0.35 });
        add(new THREE.BoxGeometry(0.95, 1.5, 0.08), face, 0, 0, 0);
        add(new THREE.BoxGeometry(0.6, 0.16, 0.1), mat(0x7fd6ff, { transparent: true, opacity: 0.55, roughness: 0.05 }), 0, 0.45, 0.02);
        const label = makeLabelTexture('POLICE', '#ffffff', '#1d2126');
        texs.push(label);
        const lm = new THREE.MeshBasicMaterial({ map: label, transparent: true });
        mats.push(lm);
        add(new THREE.PlaneGeometry(0.8, 0.22), lm, 0, -0.1, 0.045);
        add(new THREE.BoxGeometry(0.08, 0.3, 0.12), mat(0x111111), 0, 0, -0.1);
        break;
      }
      case 'c2': {
        add(new THREE.BoxGeometry(0.9, 0.5, 0.3), mat(0xd9cfa5, { roughness: 0.95 }), 0, 0, 0);
        add(new THREE.BoxGeometry(0.92, 0.08, 0.32), mat(0x2b2b2b), 0, 0.12, 0);
        add(new THREE.BoxGeometry(0.92, 0.08, 0.32), mat(0x2b2b2b), 0, -0.12, 0);
        add(new THREE.BoxGeometry(0.25, 0.14, 0.12), mat(0x333a40, { metalness: 0.5 }), 0.1, 0.32, 0);
        add(new THREE.SphereGeometry(0.035, 10, 8), mat(0xff2020, { emissive: 0xff0000, emissiveIntensity: 2 }), 0.17, 0.4, 0.04);
        const wire = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.02, 0.32, 0),
          new THREE.Vector3(-0.3, 0.55, 0.1),
          new THREE.Vector3(-0.55, 0.3, 0.05),
        ]);
        add(new THREE.TubeGeometry(wire, 20, 0.015, 6), mat(0xe03030), 0, 0, 0);
        break;
      }
      case 'planks': {
        const frame = mat(kind.window ? 0xe8e4da : 0x8a7a66, { roughness: 0.8 });
        const w = kind.window ? 1.1 : 1.0;
        const h = kind.window ? 1.0 : 1.6;
        add(new THREE.BoxGeometry(0.1, h, 0.16), frame, -w / 2, 0, 0);
        add(new THREE.BoxGeometry(0.1, h, 0.16), frame, w / 2, 0, 0);
        add(new THREE.BoxGeometry(w + 0.1, 0.1, 0.16), frame, 0, h / 2, 0);
        if (kind.window) add(new THREE.BoxGeometry(w + 0.1, 0.1, 0.16), frame, 0, -h / 2, 0);
        const wood = mat(0xa0723f, { roughness: 0.85 });
        const n = kind.window ? 3 : 5;
        for (let i = 0; i < n; i++) {
          const y = -h / 2 + ((i + 0.5) * h) / n;
          const p = add(new THREE.BoxGeometry(w + 0.25, 0.16, 0.05), wood, 0, y, 0.11);
          p.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.12;
        }
        if (kind.oneWay) {
          const arrow = mat(0x5cff8d, { emissive: 0x30ff70, emissiveIntensity: 1.2 });
          add(new THREE.ConeGeometry(0.16, 0.3, 3).rotateX(Math.PI / 2), arrow, 0, 0, 0.35);
          add(new THREE.BoxGeometry(0.1, 0.1, 0.3), arrow, 0, 0, 0.12);
        }
        break;
      }
      case 'trap': {
        // ゲーム内と同じ共通モデル（TrapModel.ts）を、ドア下部・床・ラッチ側の壁と一緒に見せる
        const w = 0.9;
        const h = 0.62;
        add(new THREE.BoxGeometry(w + 1.0, 0.04, 0.9), mat(0x6b665e, { roughness: 0.9 }), 0.2, -0.02, 0);
        add(new THREE.BoxGeometry(w - 0.03, h, 0.05), mat(0xbfa68a, { roughness: 0.7 }), 0, h / 2, 0);
        add(new THREE.BoxGeometry(0.05, 0.05, 0.06), mat(0xc8b078, { metalness: 0.7, roughness: 0.35 }), w / 2 - 0.08, h - 0.05, 0.03);
        add(new THREE.BoxGeometry(0.5, h, 0.16), mat(0xd8cfc0, { roughness: 0.85 }), w / 2 + 0.25, h / 2, 0);
        const kit = new TrapModelKit();
        g.add(kit.build({ width: w, side: 1 }));
        extraDispose.push(() => kit.dispose());
        break;
      }
      case 'building': {
        const wall = mat(0xd8cfc0, { roughness: 0.85 });
        const roof = mat(0x6b3b2a, { roughness: 0.7 });
        const glass = mat(0x8fd8ff, { emissive: 0xffd77a, emissiveIntensity: 0.6, roughness: 0.15 });
        const fh = 0.42;
        const bw = 0.42 * kind.width;
        const depth = 0.9;
        add(new THREE.BoxGeometry(bw, fh * kind.floors, depth), wall, 0, (fh * kind.floors) / 2, 0);
        if (kind.floors <= 2) {
          const r = add(new THREE.ConeGeometry(Math.max(bw, depth) * 0.75, 0.45, 4), roof, 0, fh * kind.floors + 0.22, 0);
          r.rotation.y = Math.PI / 4;
          r.scale.set(bw / Math.max(bw, depth), 1, depth / Math.max(bw, depth));
        } else {
          add(new THREE.BoxGeometry(bw + 0.06, 0.06, depth + 0.06), roof, 0, fh * kind.floors + 0.03, 0);
          add(new THREE.CylinderGeometry(0.015, 0.015, 0.5, 6), mat(0xcccccc), bw / 2 - 0.1, fh * kind.floors + 0.28, 0);
        }
        for (let f = 0; f < kind.floors; f++) {
          for (let c = 0; c < kind.width; c++) {
            const x = -bw / 2 + 0.21 + c * 0.42;
            add(new THREE.BoxGeometry(0.2, 0.2, 0.02), glass, x, f * fh + fh / 2, depth / 2 + 0.005);
            add(new THREE.BoxGeometry(0.2, 0.2, 0.02), glass, x, f * fh + fh / 2, -depth / 2 - 0.005);
          }
        }
        break;
      }
    }
    return {
      object: g,
      dispose: () => {
        for (const geo of geos) geo.dispose();
        for (const m of mats) m.dispose();
        for (const tx of texs) tx.dispose();
        for (const f of extraDispose) f();
      },
    };
  }

  private tick = (now: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    this.itemT += dt;
    if (this.renderer && this.scene && this.camera) {
      // ぐるぐる回転＋上下ふわふわ＋登場時の弾むスケール
      this.pivot.rotation.y += dt * 1.7;
      this.pivot.rotation.x = Math.sin(now / 900) * 0.12;
      this.pivot.position.y = Math.sin(now / 420) * 0.06;
      this.pivot.scale.setScalar(elasticOut(Math.min(1, this.itemT / 0.7)));
      if (this.ring) {
        this.ring.rotation.z += dt * 2.5;
        const s = 1 + Math.sin(now / 180) * 0.04;
        this.ring.scale.set(s, s, 1);
      }
      if (this.renderer.domElement.width !== Math.round(this.stageEl.clientWidth * this.renderer.getPixelRatio())) this.resize();
      this.renderer.render(this.scene, this.camera);
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  /** 紙吹雪を散らす */
  private burst(): void {
    for (let i = 0; i < 36; i++) {
      const s = document.createElement('div');
      s.className = 'cqb-us-spark';
      s.style.left = `${Math.random() * 100}%`;
      s.style.top = '0';
      s.style.background = SPARK_COLORS[i % SPARK_COLORS.length]!;
      s.style.setProperty('--dx', `${(Math.random() - 0.5) * 30}vw`);
      s.style.animationDuration = `${1.6 + Math.random() * 1.6}s`;
      s.style.animationDelay = `${Math.random() * 0.4}s`;
      s.addEventListener('animationend', () => s.remove());
      this.el.appendChild(s);
    }
  }

  private onClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.next();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (this.disposed) return;
    // 演出中はリザルト画面のショートカット（R / Enter でリトライ）を奪う
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Escape') this.finish();
    else if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'ArrowRight') this.next();
  };

  private finish(): void {
    if (this.disposed) return;
    this.dispose();
    this.onDone();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey, true);
    this.modelCleanup?.();
    this.modelCleanup = null;
    this.pivot.clear();
    for (const g of this.sceneGeos) g.dispose();
    for (const m of this.sceneMats) m.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer = null;
    }
    this.scene = null;
    this.camera = null;
    this.el.remove();
  }
}

function elasticOut(x: number): number {
  if (x <= 0) return 0.001;
  if (x >= 1) return 1;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
}

function injectStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

function canvasTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 交渉カード等の表面: 枠＋大アイコン＋名前 */
function makeCardTexture(icon: string, label: string, color: string, mode: GameMode): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 716;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, color);
  grad.addColorStop(1, '#0b0b14');
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#ffd24d';
  g.lineWidth = 18;
  g.strokeRect(14, 14, c.width - 28, c.height - 28);
  g.strokeStyle = 'rgba(255,255,255,.5)';
  g.lineWidth = 3;
  g.strokeRect(38, 38, c.width - 76, c.height - 76);
  g.fillStyle = 'rgba(255,255,255,.9)';
  g.font = 'bold 34px sans-serif';
  g.textAlign = 'center';
  g.fillText(mode === 'suspect' ? 'SUSPECT' : 'SWAT', c.width / 2, 92);
  g.font = '220px sans-serif';
  g.textBaseline = 'middle';
  g.fillText(icon, c.width / 2, 320);
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#fff';
  g.font = 'bold 40px sans-serif';
  wrapText(g, label, c.width / 2, 540, c.width - 100, 50);
  return canvasTexture(c);
}

function makeCardBackTexture(color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 358;
  const g = c.getContext('2d')!;
  g.fillStyle = '#120a20';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = color;
  g.lineWidth = 6;
  for (let i = -c.height; i < c.width; i += 24) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + c.height, c.height);
    g.stroke();
  }
  g.strokeStyle = '#ffd24d';
  g.lineWidth = 10;
  g.strokeRect(8, 8, c.width - 16, c.height - 16);
  g.fillStyle = '#ffd24d';
  g.font = 'bold 64px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('★', c.width / 2, c.height / 2);
  return canvasTexture(c);
}

function makeLabelTexture(text: string, fg: string, bg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 140;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = fg;
  g.font = 'bold 96px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 4);
  return canvasTexture(c);
}

/** 日本語（空白なし）にも効くよう 1 文字ずつ折り返す */
function wrapText(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number): void {
  const lines: string[] = [];
  let cur = '';
  for (const ch of Array.from(text)) {
    if (g.measureText(cur + ch).width > maxW && cur) {
      lines.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) lines.push(cur);
  const shown = lines.slice(0, 3);
  const y0 = y - ((shown.length - 1) * lineH) / 2;
  shown.forEach((l, i) => g.fillText(l, x, y0 + i * lineH));
}
