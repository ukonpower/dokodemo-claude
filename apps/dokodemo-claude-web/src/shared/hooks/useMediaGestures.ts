import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';

/** 最低限ここまでは拡大できる倍率（等倍 = 画面に収めた大きさ） */
const MIN_MAX_SCALE = 4;
/** ダブルタップ／ダブルクリックで拡大する最低倍率 */
const DOUBLE_TAP_SCALE = 2.5;
/** ピンチの終わりがこの倍率以下なら等倍へ戻す */
const SNAP_TO_FIT_SCALE = 1.05;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 30;
/** これ以上動いたらタップではなくドラッグとみなす */
const TOUCH_SLOP = 8;
const MOUSE_SLOP = 4;
const SWIPE_DISTANCE = 50;
/** 動画の標準コントロール（シークバー等）が並ぶ下端の高さ。ここから始まる操作には触らない */
const VIDEO_CONTROLS_HEIGHT = 80;
const ANIMATION = 'transform 200ms ease-out';

interface Point {
  x: number;
  y: number;
}

interface Pinch {
  distance: number;
  scale: number;
  /** 指の中心の下にある、画像側の位置（画像中心が原点・等倍換算） */
  anchor: Point;
}

/** pending: まだタップかドラッグか未確定 / ignore: 指が全部離れるまで何もしない */
type GestureMode = 'pending' | 'pan' | 'swipe' | 'pinch' | 'ignore';

interface UseMediaGesturesOptions {
  isOpen: boolean;
  /** 変わったら等倍に戻す（表示中アイテムの ID） */
  itemId: string | undefined;
  /** 拡大できるか（動画は false。スワイプでの送りだけ有効） */
  zoomable: boolean;
  canGoPrevious: boolean;
  canGoNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

/**
 * ライトボックスの画像・動画に対するジェスチャ（拡大・移動・横スワイプでの送り）。
 *
 * 指やマウスの動きに追従させるため、transform は React の state を通さず
 * mediaRef の要素へ直接書く。呼び出し側は mediaRef の要素に transform を指定しないこと。
 */
export function useMediaGestures({
  isOpen,
  itemId,
  zoomable,
  canGoPrevious,
  canGoNext,
  onPrevious,
  onNext,
}: UseMediaGesturesOptions) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLElement | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);

  /** x / y は stage の中心から画像の中心までのずれ */
  const viewRef = useRef({ scale: 1, x: 0, y: 0 });
  const pointersRef = useRef(new Map<number, Point>());
  const modeRef = useRef<GestureMode>('ignore');
  const startRef = useRef<Point>({ x: 0, y: 0 });
  const pinchRef = useRef<Pinch | null>(null);
  const lastTapRef = useRef<(Point & { time: number }) | null>(null);
  const suppressClickRef = useRef(false);

  const setTransform = useCallback(
    (x: number, y: number, scale: number, animate: boolean) => {
      const media = mediaRef.current;
      if (!media) return;
      media.style.transition = animate ? ANIMATION : 'none';
      media.style.transform =
        x === 0 && y === 0 && scale === 1
          ? ''
          : `translate(${x}px, ${y}px) scale(${scale})`;
    },
    []
  );

  /** 画像の端が stage の内側へ入り込まない範囲に収めて反映する */
  const applyView = useCallback(
    (next: { scale: number; x: number; y: number }, animate = false) => {
      const stage = stageRef.current;
      const media = mediaRef.current;
      if (!stage || !media) return;
      // offsetWidth / offsetHeight は transform の影響を受けない（＝等倍の大きさ）
      const limitX = Math.max(
        0,
        (media.offsetWidth * next.scale - stage.clientWidth) / 2
      );
      const limitY = Math.max(
        0,
        (media.offsetHeight * next.scale - stage.clientHeight) / 2
      );
      const view = {
        scale: next.scale,
        x: clamp(next.x, -limitX, limitX),
        y: clamp(next.y, -limitY, limitY),
      };
      viewRef.current = view;
      setTransform(view.x, view.y, view.scale, animate);
      setIsZoomed(view.scale > 1);
    },
    [setTransform]
  );

  const getMaxScale = useCallback(() => {
    const media = mediaRef.current;
    if (!(media instanceof HTMLImageElement) || !media.offsetWidth) return 1;
    // 縦長のスクショ等は等倍だとごく小さくなるため、原寸までは必ず拡大できるようにする
    return Math.max(MIN_MAX_SCALE, media.naturalWidth / media.offsetWidth);
  }, []);

  const toStagePoint = useCallback((clientX: number, clientY: number): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: clientX - rect.left - rect.width / 2,
      y: clientY - rect.top - rect.height / 2,
    };
  }, []);

  /** point（stage 中心が原点）の下にある部分を動かさずに倍率を変える */
  const zoomAt = useCallback(
    (point: Point, scale: number, animate = false) => {
      const view = viewRef.current;
      const nextScale = clamp(scale, 1, getMaxScale());
      const ratio = nextScale / view.scale;
      applyView(
        {
          scale: nextScale,
          x: point.x - (point.x - view.x) * ratio,
          y: point.y - (point.y - view.y) * ratio,
        },
        animate
      );
    },
    [applyView, getMaxScale]
  );

  const toggleZoom = useCallback(
    (point: Point) => {
      const stage = stageRef.current;
      const media = mediaRef.current;
      if (!stage || !media || !media.offsetWidth || !media.offsetHeight) return;
      if (viewRef.current.scale > 1) {
        applyView({ scale: 1, x: 0, y: 0 }, true);
        return;
      }
      // 余白が残らない倍率まで寄せる。縦長なら幅いっぱい、横長なら高さいっぱいになる
      const fillScale = Math.max(
        stage.clientWidth / media.offsetWidth,
        stage.clientHeight / media.offsetHeight
      );
      zoomAt(point, Math.max(DOUBLE_TAP_SCALE, fillScale), true);
    },
    [applyView, zoomAt]
  );

  // 別の画像へ移ったとき・開閉したときは、途中の操作も捨てて等倍に戻す
  useLayoutEffect(() => {
    pointersRef.current.clear();
    pinchRef.current = null;
    lastTapRef.current = null;
    modeRef.current = 'ignore';
    viewRef.current = { scale: 1, x: 0, y: 0 };
    setTransform(0, 0, 1, false);
    setIsZoomed(false);
  }, [isOpen, itemId, setTransform]);

  const hasItem = itemId !== undefined;

  // 画面の回転などで stage の大きさが変わったら、移動範囲を取り直す
  useEffect(() => {
    const stage = stageRef.current;
    if (!isOpen || !hasItem || !stage) return;
    const observer = new ResizeObserver(() => {
      if (viewRef.current.scale > 1) applyView(viewRef.current);
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [isOpen, hasItem, applyView]);

  // ホイールと Safari の gesture イベント。ブラウザのページズームを止めるには
  // preventDefault が要るが、React の onWheel は passive なので native で張る
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!isOpen || !hasItem || !overlay) return;

    const isOnStage = (e: Event) =>
      zoomable && !!stageRef.current?.contains(e.target as Node);

    const handleWheel = (e: WheelEvent) => {
      // 説明文など、stage の外の通常スクロールは妨げない
      if (!e.ctrlKey && !stageRef.current?.contains(e.target as Node)) return;
      e.preventDefault();
      if (!isOnStage(e) || pointersRef.current.size > 0) return;
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16;
      const delta = clamp(e.deltaY * unit, -100, 100);
      // トラックパッドのピンチは ctrlKey 付きの細かい wheel として届く
      const speed = e.ctrlKey ? 0.01 : 0.002;
      zoomAt(
        toStagePoint(e.clientX, e.clientY),
        viewRef.current.scale * Math.exp(-delta * speed)
      );
    };

    // macOS Safari のトラックパッドのピンチ。iOS ではタッチ操作でも発火するが、
    // そちらは pointer イベントで処理するのでページズームの抑止だけ行う
    let gestureStartScale: number | null = null;
    const handleGestureStart = (e: Event) => {
      e.preventDefault();
      gestureStartScale =
        isOnStage(e) && pointersRef.current.size === 0
          ? viewRef.current.scale
          : null;
    };
    const handleGestureChange = (e: Event) => {
      e.preventDefault();
      if (gestureStartScale === null || pointersRef.current.size > 0) return;
      const { scale, clientX, clientY } = e as unknown as {
        scale: number;
        clientX: number;
        clientY: number;
      };
      zoomAt(toStagePoint(clientX, clientY), gestureStartScale * scale);
    };

    overlay.addEventListener('wheel', handleWheel, { passive: false });
    overlay.addEventListener('gesturestart', handleGestureStart);
    overlay.addEventListener('gesturechange', handleGestureChange);
    return () => {
      overlay.removeEventListener('wheel', handleWheel);
      overlay.removeEventListener('gesturestart', handleGestureStart);
      overlay.removeEventListener('gesturechange', handleGestureChange);
    };
  }, [isOpen, hasItem, zoomable, toStagePoint, zoomAt]);

  /** ドラッグ・ピンチと確定したら、stage の外へ出ても追い続け、後続の click を無効にする */
  const beginDrag = (mode: GestureMode) => {
    modeRef.current = mode;
    suppressClickRef.current = true;
    lastTapRef.current = null;
    for (const id of pointersRef.current.keys()) {
      try {
        stageRef.current?.setPointerCapture(id);
      } catch {
        // すでに離れたポインタは捕捉できないだけなので無視してよい
      }
    }
  };

  const getPinchPoints = () => {
    const [a, b] = [...pointersRef.current.values()];
    return {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      center: toStagePoint((a.x + b.x) / 2, (a.y + b.y) / 2),
    };
  };

  const beginPinch = () => {
    beginDrag('pinch');
    const { distance, center } = getPinchPoints();
    const view = viewRef.current;
    pinchRef.current = {
      distance,
      scale: view.scale,
      anchor: {
        x: (center.x - view.x) / view.scale,
        y: (center.y - view.y) / view.scale,
      },
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && (e.button !== 0 || !zoomable)) return;
    const pointers = pointersRef.current;
    // 最初の指が降りたときに残っているポインタは、終了を取りこぼしたもの
    if (e.isPrimary) pointers.clear();

    if (e.target instanceof HTMLVideoElement) {
      const { bottom } = e.target.getBoundingClientRect();
      if (e.clientY > bottom - VIDEO_CONTROLS_HEIGHT) return;
    }

    const point = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, point);
    if (pointers.size === 1) {
      modeRef.current = 'pending';
      startRef.current = point;
    } else if (!zoomable) {
      setTransform(0, 0, 1, true);
      beginDrag('ignore');
    } else {
      // 3 本目以降が増えても、最初の 2 本で続ける
      beginPinch();
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const pointers = pointersRef.current;
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      pointers.delete(e.pointerId);
      return;
    }
    const point = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, point);

    const dx = point.x - startRef.current.x;
    const dy = point.y - startRef.current.y;

    if (modeRef.current === 'pending') {
      const slop = e.pointerType === 'mouse' ? MOUSE_SLOP : TOUCH_SLOP;
      if (Math.hypot(dx, dy) < slop) return;
      if (viewRef.current.scale > 1) {
        beginDrag('pan');
      } else if (e.pointerType !== 'mouse' && Math.abs(dx) > Math.abs(dy)) {
        beginDrag('swipe');
      } else {
        beginDrag('ignore');
      }
    }

    switch (modeRef.current) {
      case 'pinch': {
        const pinch = pinchRef.current;
        if (!pinch || pointers.size < 2) return;
        const { distance, center } = getPinchPoints();
        const scale = clamp(
          (pinch.scale * distance) / pinch.distance,
          1,
          getMaxScale()
        );
        applyView({
          scale,
          x: center.x - pinch.anchor.x * scale,
          y: center.y - pinch.anchor.y * scale,
        });
        break;
      }
      case 'pan': {
        const view = viewRef.current;
        applyView({
          scale: view.scale,
          x: view.x + point.x - previous.x,
          y: view.y + point.y - previous.y,
        });
        break;
      }
      case 'swipe': {
        const isAtEnd = dx > 0 ? !canGoPrevious : !canGoNext;
        setTransform(isAtEnd ? dx * 0.3 : dx, 0, 1, false);
        break;
      }
    }
  };

  const handleTap = (e: React.PointerEvent) => {
    // 前後ボタンの連打をダブルタップと取り違えない
    if (!zoomable || (e.target as Element).closest('button')) {
      lastTapRef.current = null;
      return;
    }
    const last = lastTapRef.current;
    const isDoubleTap =
      last !== null &&
      e.timeStamp - last.time < DOUBLE_TAP_MS &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) < DOUBLE_TAP_DISTANCE;
    if (isDoubleTap) {
      lastTapRef.current = null;
      toggleZoom(toStagePoint(e.clientX, e.clientY));
    } else {
      lastTapRef.current = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    }
  };

  const endPointer = (e: React.PointerEvent, cancelled: boolean) => {
    const pointers = pointersRef.current;
    if (!pointers.delete(e.pointerId)) return;
    const mode = modeRef.current;

    if (mode === 'pinch') {
      if (pointers.size >= 2) {
        beginPinch();
        return;
      }
      pinchRef.current = null;
      if (viewRef.current.scale <= SNAP_TO_FIT_SCALE) {
        applyView({ scale: 1, x: 0, y: 0 }, true);
      }
      // 残った 1 本で拡大中なら移動を続ける。等倍ならスワイプ扱いにしない
      modeRef.current = viewRef.current.scale > 1 ? 'pan' : 'ignore';
      return;
    }
    if (pointers.size > 0) return;

    modeRef.current = 'ignore';
    if (mode === 'pending' && !cancelled) {
      handleTap(e);
    } else if (mode === 'swipe') {
      const dx = e.clientX - startRef.current.x;
      if (!cancelled && dx > SWIPE_DISTANCE && canGoPrevious) {
        onPrevious();
      } else if (!cancelled && dx < -SWIPE_DISTANCE && canGoNext) {
        onNext();
      } else {
        setTransform(0, 0, 1, true);
      }
    }
  };

  return {
    stageRef,
    mediaRef,
    isZoomed,
    /** モーダルの最背面の要素に付ける */
    overlayGestureProps: {
      ref: overlayRef,
      onPointerDownCapture: (e: React.PointerEvent) => {
        if (e.isPrimary) suppressClickRef.current = false;
      },
      // ドラッグの終わりに発火する click で、閉じる・送りなどが動かないようにする
      // （detail が 0 の click はキーボード操作なので通す）
      onClickCapture: (e: React.MouseEvent) => {
        if (!suppressClickRef.current || e.detail === 0) return;
        suppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
    },
    /** 画像を表示する領域に付ける */
    stageGestureProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: React.PointerEvent) => endPointer(e, false),
      onPointerCancel: (e: React.PointerEvent) => endPointer(e, true),
    },
  };
}
