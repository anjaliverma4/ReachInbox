import type { ReactNode } from 'react';

type BadgeVariant = 'amber' | 'neutral' | 'green' | 'red' | 'blue';

interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
}

const variantClasses: Record<BadgeVariant, string> = {
  amber: 'bg-[#FFF3E6] text-[#C2610C] border border-[#FDE2C4]',
  neutral: 'bg-[#F3F4F6] text-[#374151] border border-[#E5E7EB]',
  green: 'bg-[#EAF7EF] text-[#15803D] border border-[#BBF7D0]',
  red: 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]',
  blue: 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]',
};

export function Badge({ variant = 'neutral', children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${variantClasses[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
