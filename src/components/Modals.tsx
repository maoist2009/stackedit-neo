import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  FileText,
  X,
  Keyboard,
  Sparkles,
  Command,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import { DocItem } from '../types';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  docs: DocItem[];
  onSelectDoc: (id: string) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  docs,
  onSelectDoc,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filteredDocs = docs
    .filter((d) => !d.trashed)
    .filter(
      (d) =>
        !query.trim() ||
        d.title.toLowerCase().includes(query.toLowerCase()) ||
        d.content.toLowerCase().includes(query.toLowerCase())
    );

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % Math.max(1, filteredDocs.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        prev <= 0 ? Math.max(0, filteredDocs.length - 1) : prev - 1
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredDocs[selectedIndex]) {
        onSelectDoc(filteredDocs[selectedIndex].id);
        onClose();
      }
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center pt-20 px-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        id="search-modal"
        className="w-full max-w-xl bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh] animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search input header */}
        <div className="p-3.5 border-b border-slate-800 theme-light:border-slate-200 flex items-center gap-3">
          <Search className="w-5 h-5 text-sky-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            placeholder="搜索文档名称或内容 (↑↓ 导航, Enter 选择)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            className="flex-1 bg-transparent text-slate-100 theme-light:text-slate-900 placeholder-slate-500 text-sm focus:outline-none"
          />
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-500 hover:text-slate-300 theme-light:hover:text-slate-700"
          >
            <kbd className="text-[10px] bg-slate-800 theme-light:bg-slate-200 px-1.5 py-0.5 rounded border border-slate-700 theme-light:border-slate-300">
              ESC
            </kbd>
          </button>
        </div>

        {/* Results list */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredDocs.length === 0 ? (
            <div className="text-center py-10 text-slate-500 text-sm">
              没有找到匹配的文档
            </div>
          ) : (
            filteredDocs.map((doc, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={doc.id}
                  onClick={() => {
                    onSelectDoc(doc.id);
                    onClose();
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`p-3 rounded-xl cursor-pointer flex items-center justify-between transition-colors ${
                    isSelected
                      ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300 theme-light:bg-sky-50 theme-light:text-sky-800'
                      : 'hover:bg-slate-800/60 theme-light:hover:bg-slate-100 text-slate-300 theme-light:text-slate-800 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <FileText className={`w-4 h-4 flex-shrink-0 ${isSelected ? 'text-sky-400' : 'text-slate-500'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{doc.title}</div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {doc.content.slice(0, 80).replace(/[#*`~>[\]]/g, '') || '空文档'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 flex-shrink-0 ml-2">
                    <span>{new Date(doc.updatedAt).toLocaleDateString()}</span>
                    {isSelected && <ArrowRight className="w-3.5 h-3.5 text-sky-400" />}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  const shortcutGroups = [
    {
      title: '常用操作',
      items: [
        { label: '快速搜索 / 切换文档', keys: ['Ctrl / Cmd', 'K'] },
        { label: '保存快照版本', keys: ['Ctrl / Cmd', 'S'] },
        { label: '切换左侧边栏', keys: ['Ctrl / Cmd', 'Shift', 'E'] },
        { label: '切换全屏专注', keys: ['F11'] },
      ],
    },
    {
      title: '文本排版与格式',
      items: [
        { label: '粗体文本', keys: ['Ctrl / Cmd', 'B'] },
        { label: '斜体文本', keys: ['Ctrl / Cmd', 'I'] },
        { label: '删除线', keys: ['Ctrl / Cmd', 'Shift', 'X'] },
        { label: '插入超链接', keys: ['Ctrl / Cmd', 'K'] },
        { label: '插入代码块', keys: ['Ctrl / Cmd', 'Shift', 'C'] },
        { label: '撤销 / 重做', keys: ['Ctrl+Z', 'Ctrl+Y'] },
      ],
    },
    {
      title: '高级语法扩展',
      items: [
        { label: '行内数学公式', keys: ['$E=mc^2$'] },
        { label: '块级数学公式', keys: ['$$', '公式', '$$'] },
        { label: 'Mermaid 流程图', keys: ['```mermaid'] },
        { label: '任务复选列表', keys: ['- [ ] 待办'] },
      ],
    },
  ];

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        id="shortcuts-modal"
        className="w-full max-w-xl bg-slate-900 theme-light:bg-white border border-slate-800 theme-light:border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-800 theme-light:border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-slate-100 theme-light:text-slate-900 text-sm">
            <Keyboard className="w-4 h-4 text-sky-400" />
            <span>快捷键与写作指南</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-200 theme-light:text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {shortcutGroups.map((group, gIdx) => (
            <div key={gIdx}>
              <div className="text-xs font-semibold text-sky-400 mb-2.5 uppercase tracking-wider">
                {group.title}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {group.items.map((item, iIdx) => (
                  <div
                    key={iIdx}
                    className="p-2.5 rounded-lg bg-slate-950/60 theme-light:bg-slate-100 border border-slate-800/60 theme-light:border-slate-200 flex items-center justify-between text-xs"
                  >
                    <span className="text-slate-300 theme-light:text-slate-800">
                      {item.label}
                    </span>
                    <div className="flex gap-1">
                      {item.keys.map((k, kIdx) => (
                        <kbd
                          key={kIdx}
                          className="px-1.5 py-0.5 bg-slate-800 theme-light:bg-slate-200 border border-slate-700 theme-light:border-slate-300 rounded text-[10px] font-mono text-slate-200 theme-light:text-slate-800"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface ResetConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const ResetConfirmModal: React.FC<ResetConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        id="reset-confirm-modal"
        className="w-full max-w-md bg-slate-900 theme-light:bg-white border border-rose-500/40 rounded-2xl shadow-2xl overflow-hidden p-6 flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-xl bg-rose-500/20 text-rose-400 flex-shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-100 theme-light:text-slate-900">
              确认重置工作区？
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              此操作将清空本地所有文档修改，并重新生成出厂初始文档和默认设置。
            </p>
          </div>
        </div>

        <div className="flex gap-2 justify-end mt-2">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 theme-light:bg-slate-100 theme-light:hover:bg-slate-200 text-slate-300 theme-light:text-slate-700 rounded-xl text-xs font-medium transition-colors"
          >
            取消
          </button>
          <button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="px-4 py-2 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-xs font-medium transition-colors"
          >
            确认重置
          </button>
        </div>
      </div>
    </div>
  );
};
