'use client';

import Button from './Button';

interface GradientButtonProps {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  type?: 'button' | 'submit';
  fullWidth?: boolean;
}

// Compatibility wrapper: legacy callers now share the canonical Button.
export default function GradientButton({
  children,
  onClick,
  variant = 'primary',
  size = 'md',
  icon,
  disabled = false,
  loading = false,
  className,
  type = 'button',
  fullWidth = false,
}: GradientButtonProps) {
  return (
    <Button type={type} onClick={onClick} variant={variant} size={size} icon={icon} disabled={disabled} loading={loading} className={className} fullWidth={fullWidth}>
      {children}
    </Button>
  );
}
