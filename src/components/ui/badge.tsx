import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium border',
  {
    variants: {
      variant: {
        bordeaux: 'bg-bordeaux-light text-bordeaux-primary border-bordeaux-primary/15',
        gold: 'bg-gold-soft text-gold-muted border-gold/30',
        neutral: 'bg-surface-secondary text-ink-secondary border-surface-border',
        success: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
        warning: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
        danger: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, className }))} {...props} />;
}
