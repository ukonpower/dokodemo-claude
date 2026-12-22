import React, { useCallback, useEffect } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Copy as CopyIcon,
  Check,
  Trash2,
  Download,
  Pencil,
  ExternalLink,
} from 'lucide-react';
import { useMediaGestures } from '@/shared/hooks/useMediaGestures';
import { useOverlayClose } from '@/shared/hooks/useOverlayClose';
import s from './ImageLightbox.module.scss';

export interface LightboxItem {
  id: string;
  filename: string;
  /** ライトボックスに表示する URL（画像は縮小版のことがある） */
  imageUrl: string;
  /** 原寸の URL。imageUrl と異なれば「オリジナルを表示」ボタンを出し、ダウンロードにも使う */
  originalUrl?: string;
  copyPath: string;
  type?: 'image' | 'video';
  title?: string;
  description?: string;
  labels?: string[];
}

interface ImageLightboxProps {
  items: LightboxItem[];
  currentIndex: number;
  isOpen: boolean;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  onCopyPath: (path: string) => void;
  onDelete?: (filename: string) => void;
  /** 表示中の画像に赤入れする（画像のみ） */
  onAnnotate?: (item: LightboxItem) => void;
  copiedPath: string | null;
}

const ImageLightbox: React.FC<ImageLightboxProps> = ({
  items,
  currentIndex,
  isOpen,
  onClose,
  onIndexChange,
  onCopyPath,
  onDelete,
  onAnnotate,
  copiedPath,
}) => {
  const currentItem = items[currentIndex];

  const goToPrevious = useCallback(() => {
    if (currentIndex > 0) {
      onIndexChange(currentIndex - 1);
    }
  }, [currentIndex, onIndexChange]);

  const goToNext = useCallback(() => {
    if (currentIndex < items.length - 1) {
      onIndexChange(currentIndex + 1);
    }
  }, [currentIndex, items.length, onIndexChange]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'Escape':
          onClose();
          break;
        case 'ArrowLeft':
          goToPrevious();
          break;
        case 'ArrowRight':
          goToNext();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, goToPrevious, goToNext]);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  const handleDownload = useCallback(async () => {
    if (!currentItem) return;
    const url = currentItem.originalUrl ?? currentItem.imageUrl;
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = currentItem.filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(objectUrl);
    } catch {
      window.open(url, '_blank');
    }
  }, [currentItem]);

  const handleDelete = useCallback(() => {
    if (currentItem && onDelete && window.confirm('このファイルを削除しますか？')) {
      onDelete(currentItem.filename);
      if (items.length === 1) {
        onClose();
      } else if (currentIndex === items.length - 1) {
        onIndexChange(currentIndex - 1);
      }
    }
  }, [
    currentItem,
    items.length,
    currentIndex,
    onDelete,
    onClose,
    onIndexChange,
  ]);

  const overlayProps = useOverlayClose(onClose);
  const {
    stageRef,
    mediaRef,
    isZoomed,
    overlayGestureProps,
    stageGestureProps,
  } = useMediaGestures({
    isOpen,
    itemId: currentItem?.id,
    zoomable: currentItem?.type !== 'video',
    canGoPrevious: currentIndex > 0,
    canGoNext: currentIndex < items.length - 1,
    onPrevious: goToPrevious,
    onNext: goToNext,
  });

  if (!isOpen || !currentItem) return null;

  const originalUrl =
    currentItem.originalUrl && currentItem.originalUrl !== currentItem.imageUrl
      ? currentItem.originalUrl
      : null;

  return (
    <div
      {...overlayProps}
      {...overlayGestureProps}
      className={s.backdrop}
    >
      {/* ヘッダー */}
      <div className={s.header}>
        <div className={s.headerLeft}>
          <span className={s.counter}>
            {currentIndex + 1} / {items.length}
          </span>
        </div>
        <div className={s.headerRight}>
          {originalUrl && (
            <a
              href={originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={s.originalButton}
              aria-label="オリジナルを表示"
              title="オリジナル画像を別タブで表示"
            >
              <ExternalLink size={16} strokeWidth={2.25} />
              <span>オリジナル</span>
            </a>
          )}
          <button
            onClick={onClose}
            className={s.closeButton}
            aria-label="閉じる"
            title="閉じる (Esc)"
          >
            <X size={20} strokeWidth={2.25} />
          </button>
        </div>
      </div>

      {/* メインコンテンツ */}
      <div
        ref={stageRef}
        {...stageGestureProps}
        className={`${s.mainContent} ${isZoomed ? s.mainContentZoomed : ''}`}
      >
        {currentIndex > 0 && (
          <button
            onClick={goToPrevious}
            className={s.prevButton}
            aria-label="前の画像"
          >
            <ChevronLeft className={s.navIcon} strokeWidth={2.25} />
          </button>
        )}

        <div className={s.mediaFrame}>
          {currentItem.type === 'video' ? (
            <video
              key={currentItem.id}
              ref={(el) => {
                mediaRef.current = el;
              }}
              src={currentItem.imageUrl}
              controls
              autoPlay
              muted
              loop
              className={s.mediaContent}
            />
          ) : (
            <img
              key={currentItem.id}
              ref={(el) => {
                mediaRef.current = el;
              }}
              src={currentItem.imageUrl}
              alt={currentItem.title || currentItem.filename}
              className={s.mediaContent}
              draggable={false}
            />
          )}
        </div>

        {currentIndex < items.length - 1 && (
          <button
            onClick={goToNext}
            className={s.nextButton}
            aria-label="次の画像"
          >
            <ChevronRight className={s.navIcon} strokeWidth={2.25} />
          </button>
        )}
      </div>

      {/* メタデータパネル */}
      {(currentItem.title || currentItem.description || (currentItem.labels && currentItem.labels.length > 0)) && (
        <div className={s.metaPanel}>
          {currentItem.title && (
            <h3 className={s.metaTitle}>
              {currentItem.title}
            </h3>
          )}
          {currentItem.description && (
            <p className={s.metaDescription}>
              {currentItem.description}
            </p>
          )}
          {currentItem.labels && currentItem.labels.length > 0 && (
            <div className={s.labelList}>
              {currentItem.labels.map((label) => (
                <span
                  key={label}
                  className={s.labelTag}
                >
                  {label}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* アクションバー */}
      <div className={s.actionBar}>
        <button
          onClick={() => onCopyPath(currentItem.copyPath)}
          className={`${s.copyPathButton} ${
            copiedPath === currentItem.copyPath
              ? s.copyPathCopied
              : s.copyPathDefault
          }`}
        >
          {copiedPath === currentItem.copyPath ? (
            <>
              <Check size={14} strokeWidth={2.5} />
              <span>Copied</span>
            </>
          ) : (
            <>
              <CopyIcon size={14} strokeWidth={2} />
              <span>Copy Path</span>
            </>
          )}
        </button>
        {onAnnotate && currentItem.type !== 'video' && (
          <button
            onClick={() => onAnnotate(currentItem)}
            className={s.downloadButton}
            aria-label="赤入れ"
            title="この画像に赤入れして添付"
          >
            <Pencil size={14} strokeWidth={2} />
          </button>
        )}
        <button
          onClick={handleDownload}
          className={s.downloadButton}
          aria-label="ダウンロード"
          title="ダウンロード"
        >
          <Download size={14} strokeWidth={2} />
        </button>
        {onDelete && (
          <button
            onClick={handleDelete}
            className={s.deleteFileButton}
            aria-label="削除"
            title="削除"
          >
            <Trash2 size={14} strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  );
};

export default ImageLightbox;
