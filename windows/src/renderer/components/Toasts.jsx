import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { subscribeToasts, dismissToast } from './toastBus.js';
import Icon from './icons.jsx';

const ICONS = { info: 'alert', success: 'check', error: 'alert', warn: 'alert' };

export default function Toasts() {
  const [items, setItems] = useState([]);
  useEffect(() => subscribeToasts((evt) => {
    setItems((cur) => {
      if (evt.kind === 'add') return [...cur.slice(-3), evt.toast];
      return cur.filter((t) => t.id !== evt.id);
    });
  }), []);

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      <AnimatePresence>
        {items.map((t) => (
          <motion.div
            key={t.id}
            className={'toast toast-' + t.type}
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            onClick={() => dismissToast(t.id)}
          >
            <Icon name={ICONS[t.type] || 'alert'} size={14} />
            <span>{t.message}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}