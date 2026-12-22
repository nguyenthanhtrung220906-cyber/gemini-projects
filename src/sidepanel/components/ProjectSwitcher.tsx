import { Check, ChevronDown, Plus, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectRecord } from '../../db/database';
import GeminiSparkleIcon from './GeminiSparkleIcon';

interface ProjectSwitcherProps {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  onSelect: (projectId: string) => void;
  onCreate: () => void;
}

export default function ProjectSwitcher({
  projects,
  activeProjectId,
  onSelect,
  onCreate,
}: ProjectSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 44, left: 12 });

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const showSearch = projects.length > 5;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(q));
  }, [projects, query]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const margin = 12;
    const width = Math.min(280, window.innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    setCoords({ top: rect.bottom + 4, left });
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <div className="switcher-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="switcher-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={activeProject?.name ?? 'Chọn Project'}
        onClick={() => setOpen((v) => !v)}
      >
        <GeminiSparkleIcon size={17} className="switcher-trigger-icon" />
        <span className="switcher-label">{activeProject?.name ?? 'Chọn project'}</span>
        <ChevronDown size={14} strokeWidth={1.75} className="switcher-chevron" />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="popover switcher-popover"
            role="listbox"
            style={{ top: coords.top, left: coords.left }}
          >
            {showSearch && (
              <div className="switcher-search-wrap">
                <Search size={14} strokeWidth={1.75} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                <input
                  className="switcher-search"
                  placeholder="Tìm project..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoFocus
                />
              </div>
            )}

            <div className="switcher-list">
              {filtered.length === 0 ? (
                <div className="empty-state" style={{ padding: '14px 8px' }}>
                  Không tìm thấy project.
                </div>
              ) : (
                filtered.map((p) => {
                  const isActive = p.id === activeProjectId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`switcher-item ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        setOpen(false);
                        onSelect(p.id);
                      }}
                    >
                      <span className="switcher-item-label" title={p.name}>
                        {p.name}
                      </span>
                      {isActive && (
                        <Check size={14} strokeWidth={2} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="switcher-footer">
              <button
                type="button"
                className="switcher-item switcher-create"
                onClick={() => {
                  setOpen(false);
                  onCreate();
                }}
              >
                <Plus size={15} strokeWidth={1.75} style={{ flexShrink: 0 }} />
                <span>Tạo project mới</span>
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
