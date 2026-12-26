import React from 'react';
import {
  X,
  Keyboard,
  AlertTriangle,
} from 'lucide-react';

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
        { label: '当前文档查找', keys: ['Ctrl / Cmd', 'F'] },
        { label: '当前文档查找并替换', keys: ['Ctrl / Cmd', 'H'] },
        { label: '全局跨文档搜索', keys: ['Ctrl / Cmd', 'Shift', 'F'] },
        { label: '全局跨文档替换', keys: ['Ctrl / Cmd', 'Shift', 'H'] },
        { label: '保存快照版本', keys: ['Ctrl / Cmd', 'S'] },
        { label: '切换左侧边栏', keys: ['Ctrl / Cmd', 'Shift', 'E'] },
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
