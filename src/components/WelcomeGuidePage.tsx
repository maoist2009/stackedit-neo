import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Columns,
  ExternalLink,
  Eye,
  FilePlus2,
  FolderOpen,
  Github,
  Keyboard,
  Layers,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
  Wand2,
} from 'lucide-react';
import { AppTheme, EditorMode } from '../types';
import {
  OnboardingState,
  TUTORIAL_LESSONS,
  TUTORIAL_TRACKS,
  TutorialLesson,
  TutorialQuickAction,
  TutorialTrackId,
} from '../data/tutorialFramework';

type GuideTab = 'overview' | 'curriculum' | 'quickstart';
type BlueprintZone = 'left' | 'center' | 'right';

interface WelcomeGuidePageProps {
  isOpen: boolean;
  mode: EditorMode;
  theme: AppTheme;
  onboardingState: OnboardingState;
  onUpdateOnboardingState: (next: OnboardingState) => void;
  onChangeMode: (mode: EditorMode) => void;
  onToggleTheme: () => void;
  onClose: (dontShowAgain: boolean) => void;
  onOpenTutorialDoc: (lesson: TutorialLesson) => void;
  onRestoreAllTutorials: () => number;
  onRunQuickAction: (action: TutorialQuickAction, lesson?: TutorialLesson) => void;
}

const BLUEPRINT_DESCRIPTIONS: Record<BlueprintZone, { title: string; desc: string }> = {
  left: {
    title: '左侧资源管理器',
    desc: '多级文件夹树、标星收藏、回收站、跨文档全局搜索与目录总览。按 Ctrl/Cmd+Shift+E 可随时收起。',
  },
  center: {
    title: '中间写作画布',
    desc: '即时渲染、所见即所得与分屏双栏三种模式无缝切换，内置 KaTeX 公式、Mermaid 图表与 TikZ 矢量编译。',
  },
  right: {
    title: '右侧大纲与菜单',
    desc: '自动生成层级目录并统计分节字数；集合 Git 提交历史、本地增量快照、导出打印与编辑器偏好设置。',
  },
};

export const WelcomeGuidePage: React.FC<WelcomeGuidePageProps> = ({
  isOpen,
  mode,
  theme,
  onboardingState,
  onUpdateOnboardingState,
  onChangeMode,
  onToggleTheme,
  onClose,
  onOpenTutorialDoc,
  onRestoreAllTutorials,
  onRunQuickAction,
}) => {
  const [activeTab, setActiveTab] = useState<GuideTab>('overview');
  const [selectedLessonId, setSelectedLessonId] = useState<string>(TUTORIAL_LESSONS[0].id);
  const [activeZone, setActiveZone] = useState<BlueprintZone>('center');
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(true);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) setDontShowAgain(true);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(dontShowAgain);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, dontShowAgain, onClose]);

  const selectedLesson = useMemo(
    () => TUTORIAL_LESSONS.find((l) => l.id === selectedLessonId) || TUTORIAL_LESSONS[0],
    [selectedLessonId]
  );

  const selectedIndex = useMemo(
    () => TUTORIAL_LESSONS.findIndex((l) => l.id === selectedLesson.id),
    [selectedLesson.id]
  );

  const prevLesson = selectedIndex > 0 ? TUTORIAL_LESSONS[selectedIndex - 1] : null;
  const nextLesson =
    selectedIndex >= 0 && selectedIndex < TUTORIAL_LESSONS.length - 1
      ? TUTORIAL_LESSONS[selectedIndex + 1]
      : null;

  const completedLessonsSet = useMemo(
    () => new Set(onboardingState.completedLessons),
    [onboardingState.completedLessons]
  );
  const completedChecklistSet = useMemo(
    () => new Set(onboardingState.completedChecklist),
    [onboardingState.completedChecklist]
  );

  if (!isOpen) return null;

  const toggleLessonComplete = (lessonId: string) => {
    const nextSet = new Set(onboardingState.completedLessons);
    if (nextSet.has(lessonId)) nextSet.delete(lessonId);
    else nextSet.add(lessonId);
    onUpdateOnboardingState({
      ...onboardingState,
      completedLessons: Array.from(nextSet),
    });
  };

  const toggleChecklistStep = (stepId: string) => {
    const nextSet = new Set(onboardingState.completedChecklist);
    if (nextSet.has(stepId)) nextSet.delete(stepId);
    else nextSet.add(stepId);
    onUpdateOnboardingState({
      ...onboardingState,
      completedChecklist: Array.from(nextSet),
    });
  };

  const markAndRunAction = (stepId: string, action: TutorialQuickAction) => {
    if (!completedChecklistSet.has(stepId)) {
      onUpdateOnboardingState({
        ...onboardingState,
        completedChecklist: [...onboardingState.completedChecklist, stepId],
      });
    }
    onRunQuickAction(action);
  };

  const jumpToTrack = (trackId: TutorialTrackId) => {
    const first = TUTORIAL_LESSONS.find((l) => l.trackId === trackId);
    if (first) setSelectedLessonId(first.id);
    setActiveTab('curriculum');
  };

  const handleRestoreClick = () => {
    const added = onRestoreAllTutorials();
    setRestoreNotice(
      added > 0
        ? `已恢复 ${added} 篇缺失的教程文档（已有文档未受影响）`
        : '所有教程文档均已存在，无需恢复'
    );
    window.setTimeout(() => setRestoreNotice(null), 2600);
  };

  const activeTrack = TUTORIAL_TRACKS.find((t) => t.id === selectedLesson.trackId);

  return (
    <div
      id="welcome-guide-page"
      role="dialog"
      aria-modal="true"
      aria-label="欢迎使用与教程指引"
      className="fixed inset-0 z-[120] flex flex-col bg-slate-950 theme-light:bg-slate-50 text-slate-100 theme-light:text-slate-900 select-text"
    >
      {/* Top Bar: strict 3-zone single-row contract */}
      <header className="h-14 px-5 sm:px-8 border-b border-slate-800/90 theme-light:border-slate-200 bg-slate-950/95 theme-light:bg-white/95 backdrop-blur-xs flex items-center justify-between gap-8 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className="text-base font-semibold tracking-tight text-slate-100 theme-light:text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
        >
          StackEdit MD
        </button>

        <nav aria-label="指引导航" className="flex items-center gap-5 sm:gap-7 text-sm">
          {(
            [
              ['overview', '概览'],
              ['curriculum', '教程目录'],
              ['quickstart', '快速开始'],
            ] as const
          ).map(([id, label]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded ${
                  active
                    ? 'text-slate-100 theme-light:text-slate-950 font-semibold'
                    : 'text-slate-400 theme-light:text-slate-500 hover:text-slate-200 theme-light:hover:text-slate-900'
                }`}
              >
                {label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[17px] h-0.5 bg-sky-500" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => onClose(dontShowAgain)}
            className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 theme-light:bg-sky-600 theme-light:hover:bg-sky-700 theme-light:text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 theme-light:focus-visible:ring-offset-white"
          >
            进入编辑器
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-y-auto">
        {activeTab === 'overview' && (
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-10 sm:py-14 space-y-14">
            {/* Split-column Hero */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-between gap-8">
                <div className="space-y-5">
                  <div className="text-xs text-slate-400 theme-light:text-slate-500 flex items-center gap-2 flex-wrap">
                    <span>本地优先</span>
                    <span aria-hidden="true">·</span>
                    <span>离线可用</span>
                    <span aria-hidden="true">·</span>
                    <span>Git 多工作区同步</span>
                  </div>

                  <h1
                    className="text-3xl sm:text-4xl lg:text-[42px] font-semibold leading-[1.18] tracking-tight text-slate-50 theme-light:text-slate-950"
                    style={{ textWrap: 'balance' }}
                  >
                    安静写作，清晰掌控每一份 Markdown
                  </h1>

                  <p className="text-[15px] leading-relaxed text-slate-400 theme-light:text-slate-600 max-w-[54ch]">
                    延续 StackEdit 经典的三栏工作流，内置即时渲染、数学公式、Mermaid 与 TikZ 矢量绘图；文档保存在本机 IndexedDB，支持加密同步与精准 AI 修订。
                  </p>

                  <div className="flex items-center gap-4 pt-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onClose(dontShowAgain)}
                      className="px-5 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 theme-light:bg-sky-600 theme-light:hover:bg-sky-700 theme-light:text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors duration-150"
                    >
                      <span>开始写作</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('curriculum')}
                      className="px-2 py-2.5 text-sm font-medium text-slate-300 theme-light:text-slate-700 hover:text-sky-400 theme-light:hover:text-sky-600 inline-flex items-center gap-1.5 whitespace-nowrap underline underline-offset-4 decoration-slate-700 theme-light:decoration-slate-300 hover:decoration-sky-400 transition-colors"
                    >
                      <BookOpen className="w-4 h-4" />
                      <span>浏览教程目录（{TUTORIAL_LESSONS.length} 课）</span>
                    </button>
                  </div>
                </div>

                {/* Live Writing Preference Switch */}
                <div className="pt-6 border-t border-slate-800/80 theme-light:border-slate-200 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="text-xs text-slate-400 theme-light:text-slate-500">
                      默认编辑模式
                    </div>
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-900 theme-light:bg-slate-200/75 border border-slate-800 theme-light:border-slate-200">
                      {(
                        [
                          ['ir', '即时渲染', Sparkles],
                          ['wysiwyg', '所见所得', Eye],
                          ['sv', '分屏预览', Columns],
                        ] as const
                      ).map(([val, label, Icon]) => {
                        const active = mode === val;
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => onChangeMode(val)}
                            className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                              active
                                ? 'bg-slate-800 theme-light:bg-white text-slate-50 theme-light:text-slate-900 shadow-xs'
                                : 'text-slate-400 theme-light:text-slate-600 hover:text-slate-200 theme-light:hover:text-slate-900'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs text-slate-400 theme-light:text-slate-500">
                      界面外观
                    </div>
                    <button
                      type="button"
                      onClick={onToggleTheme}
                      className="px-3 py-2 rounded-lg bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 hover:border-slate-700 theme-light:hover:border-slate-300 text-xs font-medium text-slate-200 theme-light:text-slate-800 inline-flex items-center gap-2 whitespace-nowrap transition-colors"
                    >
                      {theme === 'dark' ? (
                        <>
                          <Moon className="w-3.5 h-3.5 text-sky-400" />
                          <span>深色（切至浅色）</span>
                        </>
                      ) : (
                        <>
                          <Sun className="w-3.5 h-3.5 text-amber-500" />
                          <span>浅色（切至深色）</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right: Interactive StackEdit 3-Pane Workspace Blueprint */}
              <div className="lg:col-span-6 flex flex-col justify-between rounded-2xl border border-slate-800 theme-light:border-slate-200 bg-slate-900/60 theme-light:bg-white p-5 sm:p-6 gap-4">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-400 theme-light:text-slate-500">
                  <span>点击任意区域查看说明</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {mode === 'ir' ? '即时渲染' : mode === 'wysiwyg' ? '所见即所得' : '分屏双栏'}
                  </span>
                </div>

                {/* Schematic 3-column mini editor */}
                <div className="flex-1 min-h-[248px] rounded-xl border border-slate-800 theme-light:border-slate-200 bg-slate-950 theme-light:bg-slate-50 overflow-hidden flex flex-col">
                  {/* Mock mini top bar */}
                  <div className="h-8 px-3 border-b border-slate-800/90 theme-light:border-slate-200 flex items-center justify-between bg-slate-900/80 theme-light:bg-white">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 theme-light:text-slate-500">
                      <FolderOpen className="w-3 h-3 text-sky-400" />
                      <span>01 · 快速上手</span>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-500">
                      <span>Git 同步</span>
                      <span>分享</span>
                      <span>菜单</span>
                    </div>
                  </div>

                  {/* 3 interactive columns */}
                  <div className="flex-1 grid grid-cols-12 divide-x divide-slate-800/80 theme-light:divide-slate-200">
                    {/* Left sidebar zone */}
                    <button
                      type="button"
                      onClick={() => setActiveZone('left')}
                      aria-label="了解左侧资源管理器"
                      className={`col-span-3 p-2.5 text-left transition-colors flex flex-col gap-2 focus-visible:outline-none ${
                        activeZone === 'left'
                          ? 'bg-sky-500/12 text-slate-100 theme-light:text-slate-900'
                          : 'text-slate-500 hover:bg-slate-900/60 theme-light:hover:bg-slate-100/80'
                      }`}
                    >
                      <div className="text-[10px] font-medium flex items-center gap-1">
                        <FolderOpen className="w-3 h-3 shrink-0" />
                        <span className="truncate">入门与教程</span>
                      </div>
                      <div className="space-y-1.5 pl-2">
                        <div className="h-2 rounded-xs bg-sky-500/45 w-5/6" />
                        <div className="h-2 rounded-xs bg-slate-700/70 theme-light:bg-slate-300/80 w-4/5" />
                        <div className="h-2 rounded-xs bg-slate-700/50 theme-light:bg-slate-300/60 w-3/4" />
                      </div>
                      <div className="text-[10px] font-medium pt-1 flex items-center gap-1 opacity-80">
                        <FolderOpen className="w-3 h-3 shrink-0" />
                        <span className="truncate">排版与绘图</span>
                      </div>
                      <div className="space-y-1.5 pl-2">
                        <div className="h-2 rounded-xs bg-slate-700/50 theme-light:bg-slate-300/60 w-4/5" />
                        <div className="h-2 rounded-xs bg-slate-700/40 theme-light:bg-slate-300/50 w-2/3" />
                      </div>
                    </button>

                    {/* Center editor zone */}
                    <button
                      type="button"
                      onClick={() => setActiveZone('center')}
                      aria-label="了解中间写作画布"
                      className={`col-span-6 p-3.5 text-left transition-colors flex flex-col focus-visible:outline-none ${
                        activeZone === 'center'
                          ? 'bg-sky-500/10 text-slate-100 theme-light:text-slate-900'
                          : 'text-slate-400 hover:bg-slate-900/50 theme-light:hover:bg-slate-100/70'
                      }`}
                    >
                      {mode === 'sv' ? (
                        <div className="flex-1 grid grid-cols-2 gap-3 h-full">
                          <div className="space-y-2 border-r border-slate-800/80 theme-light:border-slate-200 pr-2.5 font-mono text-[10px] text-slate-400 theme-light:text-slate-600">
                            <div className="text-sky-400 theme-light:text-sky-600"># 标题</div>
                            <div className="text-slate-500">**重点内容**</div>
                            <div className="text-slate-500">$E = mc^2$</div>
                            <div className="text-slate-600">```mermaid</div>
                          </div>
                          <div className="space-y-2">
                            <div className="text-xs font-semibold text-slate-100 theme-light:text-slate-900">
                              标题
                            </div>
                            <div className="h-1.5 rounded-xs bg-slate-600/80 theme-light:bg-slate-400/70 w-5/6" />
                            <div className="text-[11px] font-serif italic text-slate-300 theme-light:text-slate-700">
                              E = mc²
                            </div>
                            <div className="h-9 rounded-md border border-dashed border-slate-700 theme-light:border-slate-300 flex items-center justify-center text-[10px] text-slate-500">
                              矢量图表预览
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5 w-full">
                          <div className="text-sm font-semibold text-slate-100 theme-light:text-slate-900">
                            {mode === 'ir' ? (
                              <span>
                                <span className="text-sky-400/70 font-mono mr-1">#</span>
                                章节标题
                              </span>
                            ) : (
                              '章节标题'
                            )}
                          </div>
                          <div className="space-y-1.5">
                            <div className="h-2 rounded-xs bg-slate-700/80 theme-light:bg-slate-300 w-full" />
                            <div className="h-2 rounded-xs bg-slate-700/65 theme-light:bg-slate-300/80 w-11/12" />
                            <div className="h-2 rounded-xs bg-slate-700/50 theme-light:bg-slate-300/65 w-3/4" />
                          </div>
                          <div className="mt-2 py-2 px-3 rounded-lg border border-slate-800 theme-light:border-slate-200 bg-slate-900/70 theme-light:bg-white font-serif text-xs text-slate-200 theme-light:text-slate-800 text-center">
                            ∫ e⁻ˣ² dx = √π
                          </div>
                          {mode === 'ir' && (
                            <div className="text-[10px] font-mono text-slate-500 pt-0.5">
                              光标所在行即时显现语法标记
                            </div>
                          )}
                        </div>
                      )}
                    </button>

                    {/* Right sidebar zone */}
                    <button
                      type="button"
                      onClick={() => setActiveZone('right')}
                      aria-label="了解右侧大纲与菜单"
                      className={`col-span-3 p-2.5 text-left transition-colors flex flex-col gap-2 focus-visible:outline-none ${
                        activeZone === 'right'
                          ? 'bg-sky-500/12 text-slate-100 theme-light:text-slate-900'
                          : 'text-slate-500 hover:bg-slate-900/60 theme-light:hover:bg-slate-100/80'
                      }`}
                    >
                      <div className="text-[10px] font-medium flex items-center gap-1">
                        <Layers className="w-3 h-3 shrink-0" />
                        <span>大纲 · 历史</span>
                      </div>
                      <div className="space-y-1.5 text-[10px] font-mono">
                        <div className="text-sky-400/90 theme-light:text-sky-600 truncate">
                          H1 概述
                        </div>
                        <div className="pl-2 opacity-80 truncate">H2 排版</div>
                        <div className="pl-2 opacity-70 truncate">H2 同步</div>
                        <div className="pl-2 opacity-60 truncate">H2 备份</div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Explanation for selected blueprint region */}
                <div className="flex items-start justify-between gap-4 pt-1">
                  <div className="space-y-1 min-w-0">
                    <div className="text-sm font-semibold text-slate-100 theme-light:text-slate-900">
                      {BLUEPRINT_DESCRIPTIONS[activeZone].title}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-400 theme-light:text-slate-600">
                      {BLUEPRINT_DESCRIPTIONS[activeZone].desc}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* 3-Chapter Tutorial Framework Strip */}
            <section className="pt-10 border-t border-slate-800/80 theme-light:border-slate-200 space-y-6">
              <div className="flex items-baseline justify-between gap-4 flex-wrap">
                <h2 className="text-xl font-semibold tracking-tight text-slate-100 theme-light:text-slate-900">
                  教程框架
                </h2>
                <span className="text-xs text-slate-400 theme-light:text-slate-500 tabular-nums">
                  共 {TUTORIAL_TRACKS.length} 个阶段 · {TUTORIAL_LESSONS.length} 篇示例文档 · 已读{' '}
                  {onboardingState.completedLessons.length} 篇
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {TUTORIAL_TRACKS.map((track) => {
                  const trackLessons = TUTORIAL_LESSONS.filter((l) => l.trackId === track.id);
                  const doneCount = trackLessons.filter((l) => completedLessonsSet.has(l.id)).length;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => jumpToTrack(track.id)}
                      className="group text-left py-5 px-5 rounded-xl border border-slate-800/90 theme-light:border-slate-200 bg-slate-900/45 theme-light:bg-white hover:border-sky-500/50 transition-colors flex flex-col justify-between gap-5"
                    >
                      <div className="space-y-2.5">
                        <div className="text-xs text-slate-400 theme-light:text-slate-500 tabular-nums flex items-center justify-between gap-2">
                          <span>
                            {track.order}. {trackLessons.length} 课
                          </span>
                          {doneCount > 0 && (
                            <span className="text-sky-400 theme-light:text-sky-600">
                              已完成 {doneCount}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-semibold text-slate-100 theme-light:text-slate-900 group-hover:text-sky-400 theme-light:group-hover:text-sky-600 transition-colors">
                          {track.title}
                        </h3>
                        <p className="text-[13px] leading-relaxed text-slate-400 theme-light:text-slate-600">
                          {track.summary}
                        </p>
                      </div>

                      <div className="text-xs text-slate-400 theme-light:text-slate-500 space-y-1 pt-3 border-t border-slate-800/70 theme-light:border-slate-100">
                        {trackLessons.slice(0, 3).map((l) => (
                          <div key={l.id} className="truncate">
                            {l.chapter} · {l.shortTitle}
                          </div>
                        ))}
                        {trackLessons.length > 3 && (
                          <div className="text-slate-500">以及 {trackLessons.length - 3} 篇更多内容</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'curriculum' && (
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
            {/* Left Lesson Outline Rail */}
            <aside className="md:col-span-4 space-y-6 md:sticky md:top-6">
              <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800 theme-light:border-slate-200">
                <h2 className="text-sm font-semibold text-slate-100 theme-light:text-slate-900">
                  全部章节
                </h2>
                <span className="text-xs text-slate-400 theme-light:text-slate-500 tabular-nums">
                  {onboardingState.completedLessons.length} / {TUTORIAL_LESSONS.length} 已读
                </span>
              </div>

              <div className="space-y-6">
                {TUTORIAL_TRACKS.map((track) => {
                  const lessons = TUTORIAL_LESSONS.filter((l) => l.trackId === track.id);
                  return (
                    <div key={track.id} className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-400 theme-light:text-slate-500 px-2 pb-1">
                        {track.order}. {track.title}
                      </div>
                      <div className="space-y-0.5">
                        {lessons.map((lesson) => {
                          const isSelected = lesson.id === selectedLesson.id;
                          const isDone = completedLessonsSet.has(lesson.id);
                          return (
                            <div
                              key={lesson.id}
                              className={`flex items-center gap-2 px-2 py-2 rounded-lg transition-colors ${
                                isSelected
                                  ? 'bg-slate-800/90 theme-light:bg-slate-200/80 text-slate-50 theme-light:text-slate-950'
                                  : 'text-slate-300 theme-light:text-slate-700 hover:bg-slate-900 theme-light:hover:bg-slate-100'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleLessonComplete(lesson.id)}
                                title={isDone ? '取消已读标记' : '标记为已读'}
                                className="text-slate-500 hover:text-sky-400 shrink-0 focus-visible:outline-none"
                              >
                                {isDone ? (
                                  <CheckCircle2 className="w-4 h-4 text-sky-400 theme-light:text-sky-600" />
                                ) : (
                                  <Circle className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedLessonId(lesson.id)}
                                className="flex-1 min-w-0 text-left flex items-baseline justify-between gap-2 text-xs sm:text-[13px]"
                              >
                                <span className={`truncate ${isSelected ? 'font-medium' : ''}`}>
                                  <span className="font-mono text-[11px] text-slate-500 mr-1.5 tabular-nums">
                                    {lesson.chapter}
                                  </span>
                                  {lesson.shortTitle}
                                </span>
                                <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                                  {lesson.duration}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-slate-800/80 theme-light:border-slate-200 space-y-2">
                <button
                  type="button"
                  onClick={handleRestoreClick}
                  className="w-full py-2 px-3 rounded-lg border border-slate-800 theme-light:border-slate-200 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs font-medium text-slate-300 theme-light:text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>恢复缺失示例文档</span>
                </button>
                {restoreNotice && (
                  <p className="text-[11px] text-sky-400 theme-light:text-sky-700 text-center">
                    {restoreNotice}
                  </p>
                )}
              </div>
            </aside>

            {/* Right Selected Lesson Reader */}
            <article className="md:col-span-8 space-y-7 pb-8">
              <div className="space-y-3 pb-6 border-b border-slate-800/80 theme-light:border-slate-200">
                <div className="text-xs text-slate-400 theme-light:text-slate-500 flex items-center gap-2 flex-wrap tabular-nums">
                  <span>{activeTrack?.title}</span>
                  <span aria-hidden="true">·</span>
                  <span>第 {selectedLesson.chapter} 课</span>
                  <span aria-hidden="true">·</span>
                  <span>预计阅读 {selectedLesson.duration}</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50 theme-light:text-slate-950">
                  {selectedLesson.title}
                </h2>
                <p className="text-[15px] leading-relaxed text-slate-400 theme-light:text-slate-600 max-w-[65ch]">
                  {selectedLesson.summary}
                </p>
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-200 theme-light:text-slate-800">
                  本课要点
                </h3>
                <ul className="space-y-2.5 text-sm leading-relaxed text-slate-300 theme-light:text-slate-700">
                  {selectedLesson.highlights.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-3">
                      <span className="font-mono text-xs text-sky-400 theme-light:text-sky-600 tabular-nums pt-0.5 shrink-0">
                        {idx + 1}.
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-400 theme-light:text-slate-500">
                  {selectedLesson.sampleLabel}
                </div>
                <pre className="p-4 rounded-xl bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 font-mono text-xs sm:text-[13px] leading-relaxed text-slate-200 theme-light:text-slate-800 overflow-x-auto whitespace-pre-wrap">
                  {selectedLesson.sampleCode}
                </pre>
              </div>

              {/* Action row */}
              <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onOpenTutorialDoc(selectedLesson)}
                    className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 theme-light:bg-sky-600 theme-light:hover:bg-sky-700 theme-light:text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>在编辑器中打开本课文档</span>
                  </button>

                  {selectedLesson.quickAction && selectedLesson.quickAction !== 'open-doc' && (
                    <button
                      type="button"
                      onClick={() => onRunQuickAction(selectedLesson.quickAction!, selectedLesson)}
                      className="px-4 py-2 rounded-lg border border-slate-700 theme-light:border-slate-300 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs sm:text-sm font-medium text-slate-200 theme-light:text-slate-800 whitespace-nowrap transition-colors"
                    >
                      {selectedLesson.actionLabel}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => toggleLessonComplete(selectedLesson.id)}
                  className="px-3 py-2 rounded-lg text-xs font-medium text-slate-300 theme-light:text-slate-700 hover:bg-slate-900 theme-light:hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  {completedLessonsSet.has(selectedLesson.id) ? (
                    <>
                      <Check className="w-4 h-4 text-sky-400 theme-light:text-sky-600" />
                      <span>已标记完成</span>
                    </>
                  ) : (
                    <>
                      <Circle className="w-4 h-4 text-slate-500" />
                      <span>标记为已读</span>
                    </>
                  )}
                </button>
              </div>

              {/* Prev / Next lesson pagination */}
              <div className="pt-6 border-t border-slate-800/80 theme-light:border-slate-200 flex items-center justify-between gap-4">
                {prevLesson ? (
                  <button
                    type="button"
                    onClick={() => setSelectedLessonId(prevLesson.id)}
                    className="group text-left flex items-center gap-2 text-xs sm:text-sm text-slate-400 theme-light:text-slate-600 hover:text-slate-100 theme-light:hover:text-slate-900 transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {prevLesson.chapter} · {prevLesson.shortTitle}
                    </span>
                  </button>
                ) : (
                  <span />
                )}

                {nextLesson ? (
                  <button
                    type="button"
                    onClick={() => setSelectedLessonId(nextLesson.id)}
                    className="group text-right flex items-center gap-2 text-xs sm:text-sm text-slate-400 theme-light:text-slate-600 hover:text-slate-100 theme-light:hover:text-slate-900 transition-colors"
                  >
                    <span className="truncate">
                      {nextLesson.chapter} · {nextLesson.shortTitle}
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab('quickstart')}
                    className="text-right flex items-center gap-2 text-xs sm:text-sm font-medium text-sky-400 theme-light:text-sky-600 hover:underline"
                  >
                    <span>前往快速开始清单</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                )}
              </div>
            </article>
          </div>
        )}

        {activeTab === 'quickstart' && (
          <div className="max-w-3xl mx-auto px-5 sm:px-8 py-10 sm:py-12 space-y-8">
            <div className="space-y-2 pb-6 border-b border-slate-800/80 theme-light:border-slate-200">
              <div className="text-xs text-slate-400 theme-light:text-slate-500 tabular-nums">
                已完成 {completedChecklistSet.size} / 4 项
              </div>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50 theme-light:text-slate-950">
                快速开始清单
              </h2>
              <p className="text-sm text-slate-400 theme-light:text-slate-600 leading-relaxed">
                花一分钟完成基础偏好配置，或者随时跳过直接开始写作。
              </p>
            </div>

            <div className="divide-y divide-slate-800/80 theme-light:divide-slate-200">
              {/* Step 1 */}
              <div className="py-6 flex items-start gap-4">
                <button
                  type="button"
                  onClick={() => toggleChecklistStep('step-prefs')}
                  aria-label="标记步骤一完成"
                  className="mt-0.5 text-slate-500 hover:text-sky-400 shrink-0"
                >
                  {completedChecklistSet.has('step-prefs') ? (
                    <CheckCircle2 className="w-5 h-5 text-sky-400 theme-light:text-sky-600" />
                  ) : (
                    <Circle className="w-5 h-5" />
                  )}
                </button>
                <div className="flex-1 min-w-0 space-y-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-100 theme-light:text-slate-900">
                      01. 选择默认写作模式与主题
                    </h3>
                    <p className="text-xs sm:text-[13px] text-slate-400 theme-light:text-slate-600 mt-1">
                      之后仍可随时在顶栏切换编辑模式与深浅色外观。
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {(
                      [
                        ['ir', '即时渲染'],
                        ['wysiwyg', '所见即所得'],
                        ['sv', '分屏预览'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          onChangeMode(val);
                          if (!completedChecklistSet.has('step-prefs')) {
                            toggleChecklistStep('step-prefs');
                          }
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                          mode === val
                            ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 theme-light:text-sky-700'
                            : 'border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:bg-slate-900 theme-light:hover:bg-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        onToggleTheme();
                        if (!completedChecklistSet.has('step-prefs')) {
                          toggleChecklistStep('step-prefs');
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-800 theme-light:border-slate-200 text-slate-300 theme-light:text-slate-700 hover:bg-slate-900 theme-light:hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {theme === 'dark' ? (
                        <Sun className="w-3.5 h-3.5" />
                      ) : (
                        <Moon className="w-3.5 h-3.5" />
                      )}
                      <span>切换为{theme === 'dark' ? '浅色' : '深色'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Step 2 */}
              <div className="py-6 flex items-start gap-4">
                <button
                  type="button"
                  onClick={() => toggleChecklistStep('step-doc')}
                  aria-label="标记步骤二完成"
                  className="mt-0.5 text-slate-500 hover:text-sky-400 shrink-0"
                >
                  {completedChecklistSet.has('step-doc') ? (
                    <CheckCircle2 className="w-5 h-5 text-sky-400 theme-light:text-sky-600" />
                  ) : (
                    <Circle className="w-5 h-5" />
                  )}
                </button>
                <div className="flex-1 min-w-0 space-y-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-100 theme-light:text-slate-900">
                      02. 新建你的第一篇文档
                    </h3>
                    <p className="text-xs sm:text-[13px] text-slate-400 theme-light:text-slate-600 mt-1">
                      直接创建一个空白文档进入编辑器，或先打开教程示例边看边试。
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => markAndRunAction('step-doc', 'open-new-doc')}
                      className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-900 theme-light:hover:bg-slate-800 text-slate-100 theme-light:text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      <span>新建空白文档</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!completedChecklistSet.has('step-doc')) toggleChecklistStep('step-doc');
                        onOpenTutorialDoc(TUTORIAL_LESSONS[0]);
                      }}
                      className="px-3.5 py-2 rounded-lg border border-slate-800 theme-light:border-slate-200 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs font-medium text-slate-300 theme-light:text-slate-700 whitespace-nowrap transition-colors"
                    >
                      打开入门示例
                    </button>
                  </div>
                </div>
              </div>

              {/* Step 3 */}
              <div className="py-6 flex items-start gap-4">
                <button
                  type="button"
                  onClick={() => toggleChecklistStep('step-sync')}
                  aria-label="标记步骤三完成"
                  className="mt-0.5 text-slate-500 hover:text-sky-400 shrink-0"
                >
                  {completedChecklistSet.has('step-sync') ? (
                    <CheckCircle2 className="w-5 h-5 text-sky-400 theme-light:text-sky-600" />
                  ) : (
                    <Circle className="w-5 h-5" />
                  )}
                </button>
                <div className="flex-1 min-w-0 space-y-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-100 theme-light:text-slate-900">
                      03. 连接 Git 仓库或创建加密工作区
                    </h3>
                    <p className="text-xs sm:text-[13px] text-slate-400 theme-light:text-slate-600 mt-1">
                      支持 GitHub、GHE 与 Gitea；可按工作区配置独立令牌，私密笔记建议开启 AES-GCM 端到端加密。
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => markAndRunAction('step-sync', 'open-git')}
                      className="px-3.5 py-2 rounded-lg border border-slate-800 theme-light:border-slate-200 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs font-medium text-slate-200 theme-light:text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Github className="w-3.5 h-3.5" />
                      <span>配置 Git 同步</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => markAndRunAction('step-sync', 'open-workspace')}
                      className="px-3.5 py-2 rounded-lg border border-slate-800 theme-light:border-slate-200 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs font-medium text-slate-200 theme-light:text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>管理工作区</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Step 4 */}
              <div className="py-6 flex items-start gap-4">
                <button
                  type="button"
                  onClick={() => toggleChecklistStep('step-tools')}
                  aria-label="标记步骤四完成"
                  className="mt-0.5 text-slate-500 hover:text-sky-400 shrink-0"
                >
                  {completedChecklistSet.has('step-tools') ? (
                    <CheckCircle2 className="w-5 h-5 text-sky-400 theme-light:text-sky-600" />
                  ) : (
                    <Circle className="w-5 h-5" />
                  )}
                </button>
                <div className="flex-1 min-w-0 space-y-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-100 theme-light:text-slate-900">
                      04. 体验 AI 精准替换与快捷键速查
                    </h3>
                    <p className="text-xs sm:text-[13px] text-slate-400 theme-light:text-slate-600 mt-1">
                      长文修订时可让外部 AI 输出标准替换块，本地严格校验差异并支持逐块手改。
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => markAndRunAction('step-tools', 'open-agent')}
                      className="px-3.5 py-2 rounded-lg border border-slate-800 theme-light:border-slate-200 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs font-medium text-slate-200 theme-light:text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>打开 AI 替换台</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => markAndRunAction('step-tools', 'open-shortcuts')}
                      className="px-3.5 py-2 rounded-lg border border-slate-800 theme-light:border-slate-200 hover:bg-slate-900 theme-light:hover:bg-slate-100 text-xs font-medium text-slate-200 theme-light:text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                      <span>快捷键速查</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Quiet Footer Bar */}
      <footer className="px-5 sm:px-8 py-3 border-t border-slate-800/90 theme-light:border-slate-200 bg-slate-950/95 theme-light:bg-white flex items-center justify-between gap-4 text-xs text-slate-400 theme-light:text-slate-500 shrink-0 flex-wrap">
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
            className="w-3.5 h-3.5 accent-sky-500 rounded"
          />
          <span>下次启动不再自动打开（仍可从右侧栏「菜单 → 使用指引与教程」进入）</span>
        </label>

        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => onRunQuickAction('open-shortcuts')}
            className="hover:text-slate-200 theme-light:hover:text-slate-900 transition-colors whitespace-nowrap"
          >
            快捷键
          </button>
          <span className="hidden sm:inline text-slate-600 theme-light:text-slate-400 whitespace-nowrap">
            Esc 直接进入编辑器
          </span>
        </div>
      </footer>
    </div>
  );
};
