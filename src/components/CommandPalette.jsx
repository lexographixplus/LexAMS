import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, CalendarRange, Users, Award, ClipboardCheck, GraduationCap, CornerDownLeft } from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { buildResults } from '../lib/workspaceSearch';

const kindIcons = {
  Activity: CalendarRange, Participant: Users, Certificate: Award, Survey: ClipboardCheck, Assessment: GraduationCap,
};

export default function CommandPalette({ onClose, groups }) {
  const data = useData();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const previousFocus = useRef(typeof document !== 'undefined' ? document.activeElement : null);

  const pages = useMemo(() => groups.flatMap(group => group.items), [groups]);
  const results = useMemo(() => buildResults(query, data, pages), [query, data, pages]);
  const activeIndex = results.length ? Math.min(active, results.length - 1) : -1;

  useEffect(() => {
    inputRef.current?.focus();
    const restore = previousFocus.current;
    return () => { if (restore && typeof restore.focus === 'function') restore.focus(); };
  }, []);

  const choose = (result) => {
    if (!result) return;
    onClose();
    navigate(result.to, result.state ? { state: result.state } : undefined);
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => (results.length ? (i + 1) % results.length : 0)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => (results.length ? (i - 1 + results.length) % results.length : 0)); }
    else if (event.key === 'Enter') { event.preventDefault(); choose(results[activeIndex]); }
  };

  return (
    <div className="lx-palette-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="lx-palette" role="dialog" aria-modal="true" aria-label="Search the workspace">
        <div className="lx-palette-input">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="lx-palette-results"
            aria-activedescendant={activeIndex >= 0 ? `lx-palette-${results[activeIndex].id}` : undefined}
            aria-autocomplete="list"
            placeholder="Search activities, people, certificates…"
            value={query}
            onChange={event => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>
        <ul id="lx-palette-results" role="listbox" aria-label="Results" className="lx-palette-results">
          {results.map((result, index) => {
            const Icon = result.icon || kindIcons[result.kind] || Search;
            return (
            <li
              key={result.id}
              id={`lx-palette-${result.id}`}
              role="option"
              aria-selected={index === activeIndex}
              className="lx-palette-option"
              onMouseEnter={() => setActive(index)}
              onMouseDown={event => { event.preventDefault(); choose(result); }}
            >
              <Icon size={16} aria-hidden="true" />
              <span className="lx-palette-text">
                <span className="lx-palette-label">{result.label}</span>
                {result.hint && <span className="lx-palette-hint">{result.hint}</span>}
              </span>
              <span className="lx-palette-kind">{result.kind}</span>
              {index === activeIndex && <CornerDownLeft size={14} aria-hidden="true" className="lx-palette-enter" />}
            </li>
            );
          })}
        </ul>
        {results.length === 0 && <p className="lx-palette-empty">Nothing matches “{query}”. Try a name, email, activity title or certificate number.</p>}
      </div>
    </div>
  );
}
