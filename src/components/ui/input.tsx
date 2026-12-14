import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-11 w-full rounded-control border border-surface-border bg-white px-3.5 py-2 text-base text-ink placeholder:text-ink-muted transition-colors duration-150 focus-visible:border-bordeaux-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bordeaux-primary/15 disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:opacity-60 sm:text-sm',
        className
      )}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex h-11 w-full rounded-control border border-surface-border bg-white px-3.5 py-2 text-base text-ink transition-colors duration-150 focus-visible:border-bordeaux-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bordeaux-primary/15 disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:opacity-60 sm:text-sm',
        className
      )}
      {...props}
    />
  )
);
Select.displayName = 'Select';

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-[88px] w-full rounded-control border border-surface-border bg-white px-3.5 py-2.5 text-base text-ink placeholder:text-ink-muted transition-colors duration-150 focus-visible:border-bordeaux-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bordeaux-primary/15 disabled:cursor-not-allowed disabled:bg-surface-secondary disabled:opacity-60 sm:text-sm',
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = 'Textarea';
