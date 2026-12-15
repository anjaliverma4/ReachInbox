import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'outlineGreen' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  children: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[#05A644] text-white hover:bg-[#048A38] border border-transparent shadow-xs',
  outlineGreen:
    'bg-white text-[#16A34A] border border-[#22C55E] hover:bg-[#ECFDF5]',
  secondary:
    'bg-[#F4F5F7] text-[#111827] hover:bg-[#E5E7EB] border border-transparent',
  ghost:
    'bg-transparent text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] border border-transparent',
  danger:
    'bg-white text-[#DC2626] border border-[#FCA5A5] hover:bg-[#FEF2F2]',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-3 text-sm',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    >
      {loading && (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      )}
      {children}
    </button>
  );
}
