import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

interface UseResizableWidthOptions {
  /** 幅を保存する localStorage キー */
  storageKey: string;
  /** 保存値が無いとき・リセット時の幅（px） */
  defaultWidth: number;
  /** 最小幅（px） */
  minWidth: number;
  /** 最大幅のビューポート比（例: 0.7 でビューポート幅の 7 割まで） */
  maxViewportRatio: number;
  /** 反対側のペインに最低限残す幅（px）。containerRef の幅から差し引いて最大幅を決める */
  minOppositeWidth: number;
  /** 分割している 2 ペインの親要素 */
  containerRef: RefObject<HTMLElement | null>;
  /** ペインがスプリッタの右側にある（右へ動かすと縮む）なら true */
  anchorRight: boolean;
  /** ドラッグ・キー操作で幅が確定したとき（xterm の再フィット等に使う） */
  onCommit?: () => void;
}

interface UseResizableWidthResult {
  width: number;
  isDragging: boolean;
  /** スプリッタ要素の onPointerDown。内側の button から始まった操作はドラッグにしない */
  handlePointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  /** スプリッタ要素の onKeyDown（左右キーで幅を調整） */
  handleKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
  /** 既定幅に戻す（ダブルクリック用） */
  reset: () => void;
  minWidth: number;
  maxWidth: number;
}

const KEY_STEP = 16;

function readStoredWidth(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeStoredWidth(key: string, width: number): void {
  try {
    localStorage.setItem(key, String(Math.round(width)));
  } catch {
    /* noop */
  }
}

/**
 * スプリッタのドラッグでペイン幅を変える。pointer events + setPointerCapture で
 * マウス・タッチ両対応し、幅は最小・最大でクランプして localStorage に保存する。
 */
export function useResizableWidth({
  storageKey,
  defaultWidth,
  minWidth,
  maxViewportRatio,
  minOppositeWidth,
  containerRef,
  anchorRight,
  onCommit,
}: UseResizableWidthOptions): UseResizableWidthResult {
  const [width, setWidth] = useState<number>(
    () => readStoredWidth(storageKey) ?? defaultWidth
  );
  const [isDragging, setIsDragging] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => {
    const handleResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const getMaxWidth = useCallback((): number => {
    const byViewport = viewportWidth * maxViewportRatio;
    const containerWidth = containerRef.current?.clientWidth ?? 0;
    const byContainer =
      containerWidth > 0 ? containerWidth - minOppositeWidth : byViewport;
    return Math.max(minWidth, Math.min(byViewport, byContainer));
  }, [containerRef, maxViewportRatio, minOppositeWidth, minWidth, viewportWidth]);

  const clampWidth = useCallback(
    (w: number) => Math.min(getMaxWidth(), Math.max(minWidth, w)),
    [getMaxWidth, minWidth]
  );

  const commit = useCallback(
    (w: number) => {
      writeStoredWidth(storageKey, w);
      onCommitRef.current?.();
    },
    [storageKey]
  );

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      // 開閉ボタンなど内側の操作はドラッグとして扱わない
      if ((e.target as HTMLElement).closest('button')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();

      const el = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startWidth = width;
      let latest = startWidth;
      el.setPointerCapture(pointerId);
      setIsDragging(true);

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        latest = clampWidth(anchorRight ? startWidth - dx : startWidth + dx);
        setWidth(latest);
      };
      const onEnd = () => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onEnd);
        el.removeEventListener('pointercancel', onEnd);
        if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
        setIsDragging(false);
        commit(latest);
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onEnd);
      el.addEventListener('pointercancel', onEnd);
    },
    [anchorRight, clampWidth, commit, width]
  );

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      let delta = 0;
      if (e.key === 'ArrowLeft') delta = -KEY_STEP;
      else if (e.key === 'ArrowRight') delta = KEY_STEP;
      else return;
      e.preventDefault();
      const next = clampWidth(width + (anchorRight ? -delta : delta));
      setWidth(next);
      commit(next);
    },
    [anchorRight, clampWidth, commit, width]
  );

  const reset = useCallback(() => {
    const next = clampWidth(defaultWidth);
    setWidth(next);
    commit(next);
  }, [clampWidth, commit, defaultWidth]);

  // ドラッグ中はテキスト選択とカーソルを全体で固定する
  useEffect(() => {
    if (!isDragging) return;
    const { style } = document.body;
    const prevCursor = style.cursor;
    const prevUserSelect = style.userSelect;
    style.cursor = 'col-resize';
    style.userSelect = 'none';
    return () => {
      style.cursor = prevCursor;
      style.userSelect = prevUserSelect;
    };
  }, [isDragging]);

  // ウィンドウ縮小時は viewportWidth の更新で再描画され、最大幅が詰め直される
  const maxWidth = getMaxWidth();

  return {
    width: Math.min(maxWidth, Math.max(minWidth, width)),
    isDragging,
    handlePointerDown,
    handleKeyDown,
    reset,
    minWidth,
    maxWidth,
  };
}
