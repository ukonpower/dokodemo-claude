import {
  useRef,
  useCallback,
  useState,
  useEffect,
  type CSSProperties,
} from 'react';
import {
  LayoutDashboard,
  ChevronLeft,
  ChevronRight,
  Terminal,
  AlertTriangle,
  CircleStop,
  Loader2,
} from 'lucide-react';
import Button from '@/shared/components/Button';
import { useResizableWidth } from '@/shared/hooks/useResizableWidth';
import { repositoryIdMap } from '@/shared/utils/repository-id-map';
import { useSocketContext } from '@/app/providers/SocketProvider';
import { useRepositoryContext } from '@/features/repo/providers/RepositoryProvider';
import { useAppSettingsContext } from '@/app/providers/AppSettingsProvider';
import { useAiContext } from '@/features/ai/providers/AiProvider';
import { useTerminalContext } from '@/features/terminal/providers/TerminalProvider';
import { useWorktreeContext } from '@/features/worktree/providers/WorktreeProvider';
import { useQueueContext } from '@/features/ai/providers/QueueProvider';
import { useFileManagerContext } from '@/features/files/providers/FilesProvider';
import { useEditorLauncherContext } from '@/features/repo/providers/EditorLauncherProvider';
import { useNavigationContext } from '@/app/providers/NavigationProvider';

import AiOutput, { AiOutputRef } from '@/features/ai/components/AiOutput';
import TextInput, { TextInputRef } from '@/features/ai/components/CommandInput';
import { KeyboardButtons } from '@/features/ai/components/KeyboardButtons';
import TerminalManager from '@/features/terminal/components/TerminalManager';
import BranchSelector from '@/features/git/components/BranchSelector';
import NpmScripts from '@/features/terminal/components/NpmScripts';
import { PopupBlockedModal } from '@/shared/components/PopupBlockedModal';
import RepoHeader from '@/features/repo/components/RepoHeader';
import RepositorySwitcher from '@/features/repo/components/RepositorySwitcher';
import WorktreeTabs from '@/features/worktree/components/WorktreeTabs';
import WorktreeOperations from '@/features/worktree/components/WorktreeOperations';
import PromptQueue from '@/features/ai/components/PromptQueue';
import SidePanel from '@/features/files/components/SidePanel';
import AiInstanceTabs from '@/features/ai/components/AiInstanceTabs';
import DrawingCanvas from '@/features/ai/components/DrawingCanvas';
import s from './ProjectView.module.scss';
import type { AutoCommitMode } from '@/app/hooks/useAppSettings';

// SidePanel（右列：送信/受信/MD/Git）の折りたたみ状態をリポジトリ単位で保存する。
// PC（lg 以上・右列配置時）でのみ意味を持ち、CLI を横幅いっぱいに広げるための設定。
const SIDECOL_COLLAPSE_KEY_PREFIX = 'dokodemo-sidecol-collapsed';

function getSideColCollapseKey(repo: string): string {
  return repo
    ? `${SIDECOL_COLLAPSE_KEY_PREFIX}-${repo}`
    : SIDECOL_COLLAPSE_KEY_PREFIX;
}

// 右列の幅（px）。ドラッグで変えた幅を全リポジトリ共通で保存する
const SIDECOL_WIDTH_KEY = 'dokodemo-sidecol-width';
const SIDECOL_DEFAULT_WIDTH = 340;
const SIDECOL_MIN_WIDTH = 240;
// 右列はビューポートの 7 割まで。かつ CLI 側に最低これだけ残す
const SIDECOL_MAX_VIEWPORT_RATIO = 0.7;
const CLI_MIN_WIDTH = 360;

function getStoredSideColCollapsed(repo: string): boolean {
  try {
    return localStorage.getItem(getSideColCollapseKey(repo)) === '1';
  } catch {
    return false;
  }
}

export function ProjectView() {
  // 接続状態
  const { isConnected } = useSocketContext();

  // リポジトリ関連（repositories はサーバー側でソート済み）
  const { repository } = useRepositoryContext();
  const {
    repositories,
    currentRepo,
    // プロセス停止
    showStopProcessConfirm,
    stoppingProcesses,
    stopProcessTargetRid,
    confirmStopProcesses: onConfirmStopProcesses,
    cancelStopProcesses: onCancelStopProcesses,
  } = repository;

  // 設定関連
  const { sendSettings, setSendSettings: onSendSettingsChange } =
    useAppSettingsContext();

  // AI CLI関連
  const { aiCli } = useAiContext();
  const {
    activeInstance,
    // AIアクション（active instance に対する操作）
    sendCommand: onSendCommand,
    sendEscape: onSendEscape,
  } = aiCli;

  // ターミナル関連（ターミナル数はセクションの高さ切替に使用）
  const { terminal } = useTerminalContext();
  const { terminals } = terminal;

  // ワークツリー関連（削除エラートースト表示・BranchSelector への受け渡し用）
  const { worktreeDeleteError, clearWorktreeDeleteError, worktrees } =
    useWorktreeContext();

  // ワークツリー削除エラーのトーストは一定時間で自動的に消す
  useEffect(() => {
    if (!worktreeDeleteError) return;
    const timer = setTimeout(clearWorktreeDeleteError, 5000);
    return () => clearTimeout(timer);
  }, [worktreeDeleteError, clearWorktreeDeleteError]);

  // プロンプトキュー関連（キューの有無はキューリストの表示切替に使用）
  const {
    promptQueue,
    addToQueue: onAddToQueue,
    loopEndInfo,
  } = useQueueContext();

  // ファイル管理関連
  const {
    isUploadingFile,
    uploadProgress,
    cancelUpload: onCancelUpload,
    uploadFile: onPasteFile,
  } = useFileManagerContext();

  // エディタ関連（ポップアップブロックモーダル用）
  const {
    showPopupBlockedModal,
    blockedCodeServerUrl,
    setShowPopupBlockedModal,
    openBlockedUrl: onOpenBlockedUrl,
  } = useEditorLauncherContext();

  // ダッシュボード切替・プロジェクト設定
  const { setDashboardModeAndPersist, openProjectSettings: onOpenProjectSettings } =
    useNavigationContext();
  const onOpenDashboard = () => setDashboardModeAndPersist(true);

  // Refs
  const textInputRef = useRef<TextInputRef>(null);
  const aiOutputRef = useRef<AiOutputRef>(null);

  // AI CLI パネルの全画面表示状態。xterm 単体ではなく、入力欄（CommandInput）と
  // 操作ボタン（KeyboardButtons）を含む cliInnerRow ごと全画面化することで、
  // 拡大中もスマホと同じプロンプト入力・補助キー操作を維持する
  const [isCliFullscreen, setIsCliFullscreen] = useState(false);

  const handleToggleCliFullscreen = useCallback(() => {
    setIsCliFullscreen((prev) => !prev);
    // 全画面 ON/OFF で送信・受信パネル（右列）の表示が切り替わり CLI 列の幅が
    // 変わるため、レイアウト確定後に xterm を再フィットさせる
    requestAnimationFrame(() => aiOutputRef.current?.resize());
  }, []);

  // SidePanel（右列）の折りたたみ状態。リポジトリ単位で localStorage に保存し、
  // PC（lg 以上）で送信・受信エリアを畳んで CLI を横幅いっぱいに広げられるようにする。
  const [isSideColCollapsed, setIsSideColCollapsed] = useState(() =>
    getStoredSideColCollapsed(currentRepo)
  );

  // リポジトリ切り替え時に保存済みの折りたたみ状態を復元する
  useEffect(() => {
    setIsSideColCollapsed(getStoredSideColCollapsed(currentRepo));
  }, [currentRepo]);

  const handleToggleSideCol = useCallback(() => {
    setIsSideColCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(
          getSideColCollapseKey(currentRepo),
          next ? '1' : '0'
        );
      } catch {
        // ignore
      }
      return next;
    });
    // 右列の表示切替でメイン列の横幅が変わるため xterm を再フィットさせる
    requestAnimationFrame(() => aiOutputRef.current?.resize());
  }, [currentRepo]);

  // 右列の幅（CLI との境目のスプリッタをドラッグして変える）
  const cliInnerRowRef = useRef<HTMLDivElement>(null);
  const handleSideColResizeCommit = useCallback(() => {
    requestAnimationFrame(() => aiOutputRef.current?.resize());
  }, []);
  const sideColResize = useResizableWidth({
    storageKey: SIDECOL_WIDTH_KEY,
    defaultWidth: SIDECOL_DEFAULT_WIDTH,
    minWidth: SIDECOL_MIN_WIDTH,
    maxViewportRatio: SIDECOL_MAX_VIEWPORT_RATIO,
    minOppositeWidth: CLI_MIN_WIDTH,
    containerRef: cliInnerRowRef,
    anchorRight: true,
    onCommit: handleSideColResizeCommit,
  });

  // ESC キーで全画面解除。ただし textarea / input フォーカス中の ESC は
  // CLI への ESC 送信（プロンプト中断等）に使われるため対象外にする
  // （xterm のヘルパー textarea もここで除外される）
  useEffect(() => {
    if (!isCliFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')
      ) {
        return;
      }
      setIsCliFullscreen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isCliFullscreen]);

  // ハンドラ
  const handleSendCommand = useCallback(
    (command: string) => {
      onSendCommand(command);
      aiOutputRef.current?.scrollToBottom();
    },
    [onSendCommand]
  );

  // AI ターミナル上にドロップされたファイルをテキストエリアへルーティング
  const handleAiTerminalFileDrop = useCallback((files: File[]) => {
    void textInputRef.current?.insertFiles(files);
  }, []);

  // 赤入れ対象の画像URL（null なら閉じる）
  const [annotateImageUrl, setAnnotateImageUrl] = useState<string | null>(
    null
  );

  const handleAnnotateImage = useCallback((imageUrl: string) => {
    setAnnotateImageUrl(imageUrl);
  }, []);

  // 赤入れ完了：合成PNGをアップロードしてプロンプト入力欄にパスを挿入
  const handleAnnotateComplete = useCallback((file: File) => {
    setAnnotateImageUrl(null);
    void textInputRef.current?.insertFiles([file]);
  }, []);

  const handleAddToQueue = useCallback(
    (
      command: string,
      sendClearBefore: boolean,
      autoCommit: AutoCommitMode,
      model?: string,
      loop?: {
        judge: 'ai' | 'user' | 'none';
        judgeEveryN: number;
        intervalSec: number;
        judgeCriteria?: string;
        planning?: { everyN: number; model: string; prompt: string };
      }
    ) => {
      onAddToQueue(command, sendClearBefore, autoCommit, model, loop);
      aiOutputRef.current?.scrollToBottom();
    },
    [onAddToQueue]
  );

  const currentRid = repositoryIdMap.getRid(currentRepo);

  return (
    <div className={s.root}>
      {/* ヘッダー */}
      <RepoHeader />

      {/* メインコンテンツ */}
      <main className={s.main}>
        {/* 縦並びレイアウト: AI CLI & ターミナル */}
        <div className={s.topLayout}>
          {/* ブランチセレクター + ワークツリータブ（Claude CLIの上） */}
          <div className={s.branchBar}>
            {/* ブランチセレクター */}
            <div className={s.branchSelectorWrap}>
              <BranchSelector worktrees={worktrees} />
            </div>
            {/* ワークツリータブ */}
            {currentRepo && (
              <>
                <WorktreeTabs compact={true} />
                <button
                  type="button"
                  onClick={onOpenDashboard}
                  className={s.dashboardButton}
                  title="ワークツリーダッシュボードを開く"
                  aria-label="ワークツリーダッシュボードを開く"
                >
                  <LayoutDashboard
                    size={16}
                    className={s.dashboardButtonIcon}
                    aria-hidden
                  />
                </button>
              </>
            )}
          </div>

          {/* ワークツリー操作セクション（メモ＋全worktreeの開発サーバー一覧） */}
          <WorktreeOperations />

          {/* AI CLI セクション */}
          <section className={s.cliSection}>
            <div className={s.cliTabBar}>
              <div className={s.cliTabsScroll}>
                <AiInstanceTabs />
              </div>
            </div>

            <div className={s.cliBody}>
              <div
                ref={cliInnerRowRef}
                className={`${s.cliInnerRow} ${isCliFullscreen ? s.cliInnerRowFullscreen : ''}`}
              >
                <div className={s.cliMainCol}>
                  <div className={s.cliOutputWrapper}>
                    <AiOutput
                      ref={aiOutputRef}
                      key={activeInstance?.instanceId ?? 'no-instance'}
                      onFileDrop={handleAiTerminalFileDrop}
                      isFullscreen={isCliFullscreen}
                      onToggleFullscreen={handleToggleCliFullscreen}
                    />
                  </div>

                  <div className={s.cliInputWrapper}>
                    <TextInput
                      ref={textInputRef}
                      onSendCommand={handleSendCommand}
                      onSendEscape={onSendEscape}
                      onAddToQueue={handleAddToQueue}
                      currentProvider={activeInstance?.provider ?? 'claude'}
                      currentRepository={currentRepo}
                      isPrimary={activeInstance?.isPrimary ?? false}
                      disabled={!isConnected || !currentRepo || !activeInstance}
                      inputDisabled={!currentRepo || !activeInstance}
                      autoFocus={false}
                      sendSettings={sendSettings}
                      onSendSettingsChange={onSendSettingsChange}
                      onPasteFile={onPasteFile}
                      isUploadingFile={isUploadingFile}
                      uploadProgress={uploadProgress}
                      onCancelUpload={onCancelUpload}
                    />
                  </div>

                  {/* キーボードボタン（入力欄の下・メイン列内） */}
                  <div className={s.keyboardArea}>
                    <KeyboardButtons
                      onSendEnter={() => textInputRef.current?.submit()}
                      onExecuteCustomButton={handleSendCommand}
                    />
                  </div>

                  {/* キューリスト（デスクトップ: プライマリ時のみ。ループ終了バナーがある間も表示） */}
                  {activeInstance?.isPrimary &&
                    (promptQueue.length > 0 || loopEndInfo) && (
                    <div className={s.desktopQueue}>
                      <PromptQueue />
                    </div>
                  )}

                  {/* キューリスト（モバイル: プライマリ時のみ。ループ終了バナーがある間も表示） */}
                  {activeInstance?.isPrimary &&
                    (promptQueue.length > 0 || loopEndInfo) && (
                    <div className={s.mobileQueue}>
                      <PromptQueue />
                    </div>
                  )}
                </div>

                {/* 右列の開閉と幅変更。開いている間は CLI と右列の境目がスプリッタ
                    （ドラッグで幅変更・ダブルクリックで既定幅）で、その縦中央に畳む取っ手を置く。
                    畳んでいる間は右端に帯を置く。どちらも PC（lg 以上）だけの機能なので lg 未満では隠す */}
                {isSideColCollapsed && (
                  <button
                    type="button"
                    className={s.sideColStrip}
                    onClick={handleToggleSideCol}
                    title="右列を開く"
                    aria-label="右列を開く"
                    aria-expanded={false}
                  >
                    <ChevronLeft size={14} aria-hidden />
                  </button>
                )}
                {!isSideColCollapsed && (
                  <div
                    className={`${s.sideColBoundary} ${sideColResize.isDragging ? s.sideColBoundaryDragging : ''}`}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="右列の幅"
                    aria-valuenow={Math.round(sideColResize.width)}
                    aria-valuemin={sideColResize.minWidth}
                    aria-valuemax={Math.round(sideColResize.maxWidth)}
                    tabIndex={0}
                    title="ドラッグで幅を変更 / ダブルクリックで元の幅に戻す"
                    onPointerDown={sideColResize.handlePointerDown}
                    onKeyDown={sideColResize.handleKeyDown}
                    onDoubleClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      sideColResize.reset();
                    }}
                  >
                    <button
                      type="button"
                      className={s.sideColHandle}
                      onClick={handleToggleSideCol}
                      title="右列を畳む"
                      aria-label="右列を畳む"
                      aria-expanded={true}
                    >
                      <ChevronRight size={12} aria-hidden />
                    </button>
                  </div>
                )}

                {/* 右列：SidePanel（lg 未満では縦積み最下部・全幅） */}
                <div
                  className={`${s.sideCol} ${isSideColCollapsed ? s.sideColCollapsed : ''}`}
                  style={
                    {
                      '--side-col-width': `${sideColResize.width}px`,
                    } as CSSProperties
                  }
                >
                  {currentRepo && currentRid && (
                    <SidePanel onAnnotateImage={handleAnnotateImage} />
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* スプリッタのドラッグ中だけ全面に被せ、xterm や iframe にポインタを吸われないようにする */}
          {sideColResize.isDragging && <div className={s.resizeOverlay} />}

          {/* ターミナルエリア */}
          <section className={`${s.terminalSection} ${terminals.length > 0 ? s.terminalSectionExpanded : ''}`}>
            <div className={s.sectionHeader}>
              <h2 className={s.sectionTitle}>
                <Terminal className={s.sectionTitleIcon} />
                ターミナル
              </h2>
            </div>
            <div className={s.terminalBody}>
              <TerminalManager />
            </div>
          </section>
        </div>

        {/* 下部セクション */}
        <div className={s.bottomGrid}>
          <section className={s.bottomSection}>
            <NpmScripts />
          </section>
        </div>

        {/* プロジェクト設定への導線。削除などの破壊的操作はこの先に集約している */}
        <div className={s.deleteCenter}>
          <button
            onClick={onOpenProjectSettings}
            disabled={!isConnected}
            className={s.projectSettingsButton}
          >
            プロジェクト設定...
          </button>
        </div>
      </main>

      {/* プロセス停止確認ダイアログ */}
      {showStopProcessConfirm && stopProcessTargetRid && (
        <div className={s.dialogOverlay}>
          <div className={s.dialogCard}>
            <div className={s.dialogHeader}>
              <div className={s.dialogIconShrink}>
                <CircleStop className={s.dialogIconOrange} />
              </div>
              <div>
                <h3 className={s.dialogTitle}>
                  プロセスを停止しますか？
                </h3>
              </div>
            </div>
            <div className={s.dialogBody}>
              <div className={s.warningBox}>
                <div className={s.warningFlex}>
                  <div className={s.warningIconShrink}>
                    <AlertTriangle className={s.warningIcon} />
                  </div>
                  <div className={s.warningContent}>
                    <h4 className={s.warningTitle}>
                      以下のプロセスが停止されます
                    </h4>
                    <div className={s.warningList}>
                      <ul className={s.warningListUl}>
                        <li>AI CLI セッション</li>
                        <li>実行中のターミナル</li>
                        <li>差分チェックサーバー</li>
                        <li>プロンプトキュー（一時停止）</li>
                      </ul>
                    </div>
                    <p className={s.warningNote}>
                      ※ リポジトリとデータは保持されます
                    </p>
                  </div>
                </div>
              </div>
              <div className={s.repoInfoBox}>
                <p className={s.repoInfoName}>
                  {(() => {
                    const repoPath =
                      repositoryIdMap.getPath(stopProcessTargetRid);
                    const repoInfo = repositories.find(
                      (r) => r.path === repoPath
                    );
                    if (
                      repoInfo?.isWorktree &&
                      repoInfo?.parentRepoName &&
                      repoInfo?.worktreeBranch
                    ) {
                      return `${repoInfo.parentRepoName} / ${repoInfo.worktreeBranch}`;
                    }
                    return repoInfo?.name || repoPath?.split('/').pop() || '';
                  })()}
                </p>
                <p className={s.repoInfoPath}>
                  {repositoryIdMap.getPath(stopProcessTargetRid)}
                </p>
              </div>
            </div>
            <div className={s.dialogActions}>
              <Button
                variant="ghost"
                className={s.dialogActionButton}
                onClick={onCancelStopProcesses}
                disabled={stoppingProcesses}
              >
                キャンセル
              </Button>
              <Button
                variant="primary"
                className={s.dialogActionButton}
                onClick={onConfirmStopProcesses}
                disabled={stoppingProcesses}
              >
                {stoppingProcesses ? (
                  <>
                    <Loader2 className={s.stopSpinner} />
                    停止中...
                  </>
                ) : (
                  '停止する'
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ポップアップブロックモーダル */}
      <PopupBlockedModal
        isOpen={showPopupBlockedModal}
        url={blockedCodeServerUrl}
        onClose={() => setShowPopupBlockedModal(false)}
        onOpenInNewTab={onOpenBlockedUrl}
      />

      {/* リポジトリ切り替えメニュー */}
      <RepositorySwitcher />

      {/* ワークツリー削除エラートースト（クリックでも閉じられる） */}
      {worktreeDeleteError && (
        <div
          className={s.deleteErrorToast}
          role="alert"
          onClick={clearWorktreeDeleteError}
        >
          {worktreeDeleteError.message}
        </div>
      )}

      {/* 赤入れキャンバス（Lightbox の赤入れボタンから開く） */}
      <DrawingCanvas
        isOpen={annotateImageUrl !== null}
        backgroundImageUrl={annotateImageUrl}
        onClose={() => setAnnotateImageUrl(null)}
        onComplete={handleAnnotateComplete}
      />
    </div>
  );
}
