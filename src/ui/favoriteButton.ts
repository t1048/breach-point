import { onLocaleChange, t } from '../core/i18n';
import { isFavorite, subscribeFavorites, toggleFavorite, type SeedRef } from '../rules/SeedFavorites';

export interface FavoriteButton {
  readonly el: HTMLButtonElement;
  dispose(): void;
}

/**
 * 現在のマップシードをお気に入りに登録 / 解除するトグルボタン。
 * ブリーフィング・ポーズ・リザルトで共用し、どこで押しても全ボタンの表示が揃う。
 */
export function createFavoriteButton(ref: SeedRef, opts?: { className?: string; style?: string; compact?: boolean }): FavoriteButton {
  const el = document.createElement('button');
  el.type = 'button';
  el.dataset.action = 'favorite-seed';
  if (opts?.className) el.className = opts.className;
  if (opts?.style) el.style.cssText = opts.style;
  let disposed = false;

  const render = (): void => {
    const on = isFavorite(ref);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
    el.textContent = on
      ? opts?.compact
        ? t('★ お気に入り済み', '★ Favorited')
        : t('★ お気に入り登録済み', '★ Saved to Favorites')
      : opts?.compact
        ? t('☆ お気に入り', '☆ Favorite')
        : t('☆ このマップをお気に入りに追加', '☆ Add Map to Favorites');
    el.title = on
      ? t('クリックでお気に入りから外す', 'Click to remove from favorites')
      : t('タイトル画面の「お気に入りマップ」からいつでも同じ間取りで遊べます', 'Replay this exact layout anytime from "Favorite Maps" on the title screen');
    el.style.color = on ? '#ffd24d' : '';
  };
  const onClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (disposed) return;
    toggleFavorite(ref);
  };
  el.addEventListener('click', onClick);
  const unsubFav = subscribeFavorites(() => {
    if (!disposed) render();
  });
  const unsubLocale = onLocaleChange(() => {
    if (!disposed) render();
  });
  render();

  return {
    el,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      el.removeEventListener('click', onClick);
      unsubFav();
      unsubLocale();
    },
  };
}
