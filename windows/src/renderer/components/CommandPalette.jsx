import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import Icon from './icons.jsx';

/**
 * Ctrl+K command palette. commands: [{ id, label, hint, icon, run, keywords }].
 */
export default function CommandPalette({ open, onClose, commands }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (open) { setQ(''); setSel(0); setTimeout(() => inputRef.current?.focus(), 30); }
  }, [open]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter((c) =>
      (c.label + ' ' + (c.keywords || '') + ' ' + (c.hint || '')).toLowerCase().includes(needle));
  }, [q, commands]);

  useEffect(() => { setSel(0); }, [q]);

  const run = (c) => { if (!c) return; onClose(); setTimeout(() => c.run(), 10); };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(filtered.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(filtered[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  useEffect(() => {
    const el = listRef.current?.children[sel];
    el?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  if (!open) return null;
  return (
    <div className="palette-backdrop" onClick={onClose}>
      <motion.div
        className="palette"
        initial={{ opacity: 0, y: -12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog" aria-label="Command palette"
      >
        <div className="palette-input">
          <Icon name="command" size={15} />
          <input
            ref={inputRef}
            value={q}
            placeholder="Type a command… (blur, lock, UHD, record)"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            aria-label="Search commands"
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list" ref={listRef}>
          {filtered.length === 0 && <div className="palette-empty">No matching command</div>}
          {filtered.map((c, i) => (
            <button
              key={c.id}
              className={'palette-item' + (i === sel ? ' sel' : '')}
              onMouseEnter={() => setSel(i)}
              onClick={() => run(c)}
            >
              <Icon name={c.icon || 'zap'} size={15} />
              <span className="pi-label">{c.label}</span>
              {c.hint && <span className="pi-hint">{c.hint}</span>}
            </button>
          ))}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> run</span>
          <span><kbd>Ctrl</kbd>+<kbd>K</kbd> toggle</span>
        </div>
      </motion.div>
    </div>
  );
}