import { t } from '../core/i18n';

/**
 * 初回プレイ時だけ出す「Z キーで仲間に指示」ツアー（SWAT モード）。
 * 照準・字幕・画面下の「Z : 〜」を隠さないよう、左の列（ミニマップと分隊パネルの間）に出す。Z を押すたびに次の段階へ進む。
 * それ以外の操作は後から覚えればよいので、ここでは Z（と呼び戻しの X）だけ教える。
 */
const STYLE_ID = 'squad-tour-style';
const CSS = `
.sqt-tip{position:fixed;left:16px;top:232px;z-index:12;width:min(370px,30vw);box-sizing:border-box;background:rgba(18,38,60,.94);border:2px solid #8fd3ff;border-radius:10px;padding:8px 12px;color:#eaf4ff;font:13px/1.5 sans-serif;pointer-events:none;box-shadow:0 10px 30px rgba(0,0,0,.55);transition:opacity .4s}
.sqt-step{font:bold 11px monospace;letter-spacing:.1em;color:#8fd3ff;margin-bottom:2px}
.sqt-title{font:bold 14.5px sans-serif;margin-bottom:2px}
.sqt-tip kbd{display:inline-block;min-width:1.4em;padding:0 6px;margin:0 2px;font:bold 13px monospace;text-align:center;color:#0a121a;background:#ffe28a;border-radius:4px}
.sqt-sub{font-size:12px;color:#a9bfd6;margin-top:4px}
.sqt-pulse{animation:sqt-pulse 1.4s ease-in-out infinite}
@keyframes sqt-pulse{0%,100%{box-shadow:0 0 0 0 rgba(143,211,255,.6)}50%{box-shadow:0 0 0 8px rgba(143,211,255,0)}}
`;

const STEP_COUNT = 3;

function getStep(index: number): { title: string; body: string; sub?: string } {
  const steps: { title: string; body: string; sub?: string }[] = [
    {
      title: t('仲間への指示は <kbd>Z</kbd>（段階を踏んで進める）', 'Command your squad with <kbd>Z</kbd> (step by step)'),
      body: t(
        'ドアを見て <kbd>Z</kbd> を押すたびに、<b>扉脇で待機 → ドアチェック（鍵と罠）→ 開けて突入</b> と進みます。',
        'Look at a door. Each <kbd>Z</kbd> moves your squad on: <b>stack up → check the door (lock & traps) → open & clear</b>.',
      ),
      sub: t(
        '確認せずに開けると罠が爆発することも。右クリックの「ミラー確認」で先に中を見ると、画面下に「推奨」が出ます',
        'Opening unchecked can set off a trap. Use the right-click "Mirror" to look inside first and get a recommendation at the bottom of the screen',
      ),
    },
    {
      title: t('いいね！ 閃光・ガスは<b>右クリックメニュー</b>から', 'Nice! Flash & gas come from the <b>right-click menu</b>'),
      body: t(
        '人質がいる部屋は <b>閃光クリア</b>、容疑者だけなら <b>ガス突入</b>（解放後）。どちらも数に限りがあり、閃光は容疑者の<b>警戒度</b>を大きく上げます。',
        "Hostages inside: <b>Flash & Clear</b>. Suspects only: <b>Gas & Clear</b> (once unlocked). Both are limited, and flashbangs sharply raise the suspects' <b>alert level</b>.",
      ),
    },
    {
      title: t('これで指揮はバッチリ', 'You have got the basics!'),
      body: t(
        '仲間を呼び戻すときは <kbd>X</kbd>。ほかの操作は、慣れてから少しずつで大丈夫です。',
        'Press <kbd>X</kbd> to recall your squad. You can pick up the rest of the controls as you go.',
      ),
      sub: t(
        '階段は待ち伏せの名所です。<b>階段を見て</b> <kbd>Z</kbd>（階段クリア）で仲間に先に上らせましょう',
        'Stairs are a favorite ambush spot. <b>Look at the stairs</b> and press <kbd>Z</kbd> (Clear Stairs) to send the squad up first',
      ),
    },
  ];
  return steps[index]!;
}

/** 最終段階を表示しておく秒数 */
const LAST_STEP_SEC = 6;

export class SquadTour {
  private readonly root = document.createElement('div');
  private step = 0;
  private lastTimer = 0;
  private finished = false;

  constructor(
    parent: HTMLElement,
    private readonly onDone: () => void,
  ) {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this.root.className = 'sqt-tip sqt-pulse';
    this.root.style.display = 'none';
    parent.appendChild(this.root);
    this.render();
  }

  get done(): boolean {
    return this.finished;
  }

  setVisible(v: boolean): void {
    if (this.finished) return;
    if (v) this.render();
    this.root.style.display = v ? 'block' : 'none';
  }

  /** 毎フレーム。zPressed: このフレームで Z（クイック指示）が押されたか。 */
  update(dt: number, zPressed: boolean): void {
    if (this.finished) return;
    if (this.step < STEP_COUNT - 1) {
      if (zPressed) {
        this.step++;
        if (this.step === STEP_COUNT - 1) {
          this.lastTimer = LAST_STEP_SEC;
          this.root.classList.remove('sqt-pulse');
          // 最後まで見せたら既読（途中でページを閉じても最低限は覚えている）
          this.onDone();
        }
        this.render();
      }
      return;
    }
    this.lastTimer -= dt;
    if (this.lastTimer <= 0.4) this.root.style.opacity = String(Math.max(0, this.lastTimer / 0.4));
    if (this.lastTimer <= 0) this.finish();
  }

  /** ミッション終了時など。表示済みなら既読にして片付ける。 */
  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.root.remove();
    this.onDone();
  }

  dispose(): void {
    this.finished = true;
    this.root.remove();
  }

  private render(): void {
    const s = getStep(this.step);
    this.root.innerHTML =
      `<div class="sqt-step">TUTORIAL ${this.step + 1}/${STEP_COUNT}</div>` +
      `<div class="sqt-title">${s.title}</div><div>${s.body}</div>` +
      (s.sub ? `<div class="sqt-sub">${s.sub}</div>` : '');
  }
}
