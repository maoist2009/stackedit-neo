import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FilePlus,
  X,
} from 'lucide-react';
import { DocItem, FolderItem, TOCHeading } from '../types';
import {
  generateMasterTocMarkdown,
  parseMarkdownHeadings,
} from '../services/masterTocUtils';

interface MasterTocModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialScopeId: string; // folderId | 'all' | 'unfiled'
  docs: DocItem[];
  folders: FolderItem[];
  activeDocId: string;
  onSelectDoc: (id: string) => void;
  onJumpToDocHeading: (docId: string, heading: TOCHeading) => void;
  onGenerateMasterTocDoc: (
    folderId: string | 'all',
    scopeTitle: string,
    markdown: string
  ) => void;
  onDownloadScopeZip: (scopeId: string) => void;
}

export const MasterTocModal: React.FC<MasterTocModalProps> = ({
  isOpen,
  onClose,
  initialScopeId,
  docs,
  folders,
  activeDocId,
  onSelectDoc,
  onJumpToDocHeading,
  onGenerateMasterTocDoc,
  onDownloadScopeZip,
}) => {
  const [selectedScopeId, setSelectedScopeId] = useState<string>(initialScopeId || 'all');
  const [maxTocDepth, setMaxTocDepth] = useState<number>(4);
  const [expandedDocs, setExpandedDocs] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedScopeId(initialScopeId || 'all');
      setExpandedDocs({});
      setCopied(false);
    }
  }, [isOpen, initialScopeId]);

  const activeDocs = useMemo(
    () => docs.filter((d) => !d.trashed && !d.title.startsWith('📚 总目录')),
    [docs]
  );

  const { treeFolders, docsBySubtree } = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]));
    const childrenMap = new Map<string, FolderItem[]>();
    const roots: FolderItem[] = [];

    for (const f of folders) {
      if (f.parentId && f.parentId !== f.id && byId.has(f.parentId)) {
        const list = childrenMap.get(f.parentId) || [];
        list.push(f);
        childrenMap.set(f.parentId, list);
      } else {
        roots.push(f);
      }
    }

    const collectSubtreeDocs = (folderId: string, visited: Set<string>): DocItem[] => {
      if (visited.has(folderId)) return [];
      visited.add(folderId);
      const direct = activeDocs.filter((d) => d.folderId === folderId);
      const childDocs = (childrenMap.get(folderId) || []).flatMap((c) =>
        collectSubtreeDocs(c.id, visited)
      );
      return [...direct, ...childDocs];
    };

    const subtreeMap = new Map<string, DocItem[]>();
    const ordered: Array<{ folder: FolderItem; depth: number; label: string }> = [];
    const walked = new Set<string>();

    const walk = (f: FolderItem, depth: number) => {
      if (walked.has(f.id) || depth > 24) return;
      walked.add(f.id);
      const prefix = depth > 0 ? `${'　'.repeat(depth)}└ ` : '';
      ordered.push({ folder: f, depth, label: `${prefix}${f.name}` });
      subtreeMap.set(f.id, collectSubtreeDocs(f.id, new Set()));
      for (const child of childrenMap.get(f.id) || []) {
        walk(child, depth + 1);
      }
    };

    for (const r of roots) walk(r, 0);
    for (const f of folders) {
      if (!walked.has(f.id)) walk(f, 0);
    }

    return { treeFolders: ordered, docsBySubtree: subtreeMap };
  }, [folders, activeDocs]);

  const scopeInfo = useMemo(() => {
    if (selectedScopeId === 'all') {
      return { title: '全部笔记本', docs: activeDocs };
    }
    if (selectedScopeId === 'unfiled') {
      return {
        title: '未归档文档',
        docs: activeDocs.filter((d) => !d.folderId),
      };
    }
    const folder = folders.find((f) => f.id === selectedScopeId);
    return {
      title: folder?.name || '选定笔记本',
      docs: docsBySubtree.get(selectedScopeId) || [],
    };
  }, [selectedScopeId, activeDocs, folders, docsBySubtree]);

  const tree = useMemo(
    () =>
      scopeInfo.docs.map((doc) => ({
        doc,
        headings: parseMarkdownHeadings(doc.content).filter((h) => h.level <= maxTocDepth),
      })),
    [scopeInfo.docs, maxTocDepth]
  );

  if (!isOpen) return null;

  const handleCopyMarkdown = async () => {
    const md = generateMasterTocMarkdown({
      scopeTitle: scopeInfo.title,
      docs: scopeInfo.docs,
      maxHeadingLevel: maxTocDepth,
    });
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleCreateOrUpdateDoc = () => {
    const md = generateMasterTocMarkdown({
      scopeTitle: scopeInfo.title,
      docs: scopeInfo.docs,
      maxHeadingLevel: maxTocDepth,
    });
    onGenerateMasterTocDoc(selectedScopeId, scopeInfo.title, md);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        id="master-toc-modal"
        className="w-full max-w-2xl max-h-[85vh] bg-slate-900 theme-light:bg-white border border-slate-700 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between bg-slate-950/60 theme-light:bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-400 shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-100 theme-light:text-slate-900 truncate">
                笔记本总目录 · {scopeInfo.title}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                按章节顺序展开文件夹内文档，并接入各文档内部目录（点击即可跳转）
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-700 hover:bg-slate-800 theme-light:hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope & Depth Controls */}
        <div className="px-5 py-3 border-b border-slate-800 theme-light:border-slate-200 flex flex-wrap items-center gap-2 bg-slate-900/60 theme-light:bg-slate-50/70">
          <select
            value={selectedScopeId}
            onChange={(e) => setSelectedScopeId(e.target.value)}
            className="flex-1 min-w-44 bg-slate-950 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">全部笔记本 ({activeDocs.length})</option>
            {treeFolders.map(({ folder, label }) => (
              <option key={folder.id} value={folder.id}>
                {label} ({(docsBySubtree.get(folder.id) || []).length})
              </option>
            ))}
            <option value="unfiled">
              未归档文档 ({activeDocs.filter((d) => !d.folderId).length})
            </option>
          </select>

          <select
            value={maxTocDepth}
            onChange={(e) => setMaxTocDepth(Number(e.target.value))}
            title="接入文内标题深度"
            className="bg-slate-950 theme-light:bg-white border border-slate-700 theme-light:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 theme-light:text-slate-900 focus:outline-none"
          >
            <option value={2}>展开 H1–H2</option>
            <option value={3}>展开 H1–H3</option>
            <option value={4}>展开 H1–H4</option>
            <option value={6}>全部 H1–H6</option>
          </select>

          <button
            onClick={handleCopyMarkdown}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-200 theme-light:hover:bg-slate-300 text-slate-200 theme-light:text-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? '已复制 Markdown' : '复制 Markdown'}</span>
          </button>

          <button
            type="button"
            onClick={() => onDownloadScopeZip(selectedScopeId)}
            disabled={scopeInfo.docs.length === 0}
            title="将当前选中目录及子目录下的 Markdown 打包为 ZIP 下载"
            className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400 theme-light:text-emerald-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>下载当前目录 (.zip)</span>
          </button>

          <button
            onClick={handleCreateOrUpdateDoc}
            className="px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span>生成/更新总目录文档</span>
          </button>
        </div>

        {/* Hierarchical Tree */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {tree.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-xs">
              选定目录下暂无文档
            </div>
          ) : (
            tree.map(({ doc, headings }, idx) => {
              const isCollapsed = expandedDocs[doc.id] === false;
              return (
                <div
                  key={doc.id}
                  className="rounded-xl border border-slate-800 theme-light:border-slate-200 bg-slate-950/50 theme-light:bg-slate-50 overflow-hidden"
                >
                  <div className="flex items-center justify-between px-3 py-2 bg-slate-900/70 theme-light:bg-slate-100/80">
                    <button
                      onClick={() =>
                        setExpandedDocs((prev) => ({ ...prev, [doc.id]: isCollapsed }))
                      }
                      className="p-1 text-slate-400 hover:text-slate-200 theme-light:hover:text-slate-700"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => {
                        onSelectDoc(doc.id);
                        onClose();
                      }}
                      className={`flex-1 text-left px-1.5 text-xs font-semibold truncate transition-colors ${
                        doc.id === activeDocId
                          ? 'text-sky-400 theme-light:text-sky-600'
                          : 'text-slate-200 theme-light:text-slate-800 hover:text-sky-400'
                      }`}
                    >
                      {idx + 1}. {doc.title}
                    </button>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 px-1.5">
                      {headings.length} 节
                    </span>
                  </div>

                  {!isCollapsed && (
                    <div className="px-3 py-2 space-y-0.5">
                      {headings.length === 0 ? (
                        <div className="text-[11px] text-slate-500 italic px-2 py-0.5">
                          文内暂无标题
                        </div>
                      ) : (
                        headings.map((h, hIdx) => {
                          const indent = (h.level - 1) * 12;
                          return (
                            <button
                              key={hIdx}
                              onClick={() => {
                                onJumpToDocHeading(doc.id, h);
                                onClose();
                              }}
                              style={{ paddingLeft: `${Math.max(8, indent + 8)}px` }}
                              className="w-full text-left py-1 pr-2 rounded-md hover:bg-slate-800/70 theme-light:hover:bg-slate-200/70 text-slate-300 theme-light:text-slate-700 text-xs truncate flex items-center gap-2 group transition-colors"
                            >
                              <span className="text-[10px] font-mono tabular-nums text-indigo-400 opacity-75 shrink-0">
                                H{h.level}
                              </span>
                              <span className="truncate group-hover:text-sky-400 theme-light:group-hover:text-sky-600">
                                {h.text}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
