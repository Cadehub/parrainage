import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bordeaux-institutional focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.99]',
  {
    variants: {
      variant: {
        primary:
          'bg-bordeaux-primary text-white hover:bg-bordeaux-institutional shadow-subtle',
        secondary:
          'bg-bordeaux-light text-bordeaux-primary hover:bg-[#ead6dd] border border-bordeaux-primary/15',
        outline:
          'border border-surface-border bg-white text-ink hover:bg-surface-secondary hover:border-bordeaux-primary/30',
        ghost: 'text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary',
        gold: 'bg-gold-dark text-white hover:bg-[#9c7209] shadow-subtle',
        danger: 'bg-[#991B1B] text-white hover:bg-[#7F1D1D]',
      },
      size: {
        sm: 'h-9 px-3.5 text-xs',
        md: 'h-11 px-5 text-sm',
        lg: 'h-12 px-6 text-base',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = 'Button';
