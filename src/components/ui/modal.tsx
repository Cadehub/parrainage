'use client';

import React, { useEffect, useId } from 'react';
import { X } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { cn } from '@/lib/utils';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidthClass = 'max-w-lg',
}: ModalProps) {
  const { dict } = useLanguage();
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'w-full overflow-hidden rounded-t-panel border border-surface-border bg-white shadow-elevated sm:rounded-panel',
          maxWidthClass
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-surface-border px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-serif text-lg font-medium text-ink sm:text-xl">
              {title}
            </h2>
            {description && (
              <p className="mt-1 text-xs text-ink-secondary sm:text-sm">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.common.close}
            className="shrink-0 rounded-control p-1.5 text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="max-h-[82dvh] overflow-y-auto px-4 py-4 sm:max-h-[78vh] sm:px-6 sm:py-5">
          {children}
        </div>
      </div>
    </div>
  );
}
