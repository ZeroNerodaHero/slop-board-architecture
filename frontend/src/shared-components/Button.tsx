import type { ButtonHTMLAttributes, Ref } from 'react';

import { useGroupDisabled } from '@/shared-components/group-disabled';
import { SLIM_TAP } from '@/shared-components/input';
import { cn } from '@/utils/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'success' | 'danger' | 'outline' | 'outline-danger';
export type ButtonSize = 'md' | 'sm';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primaryBlue border-primaryBlue text-background hover:bg-primaryBlueHover hover:border-primaryBlueHover',
  secondary: 'bg-backgroundSecondary border-primaryStroke text-textPrimary hover:border-primaryBlue',
  success: 'bg-increase border-increase text-background hover:bg-increaseHover hover:border-increaseHover',
  danger: 'bg-decrease border-decrease text-white hover:opacity-90',
  outline: 'bg-transparent border-primaryBlue text-primaryBlue hover:bg-primaryBlue/10',
  'outline-danger': 'bg-transparent border-decrease text-decrease hover:bg-decrease/10'
};

const DISABLED_HOVER: Record<ButtonVariant, string> = {
  primary: 'disabled:hover:border-primaryBlue disabled:hover:bg-primaryBlue',
  secondary: 'disabled:hover:border-primaryStroke disabled:hover:bg-backgroundSecondary',
  success: 'disabled:hover:border-increase disabled:hover:bg-increase',
  danger: '',
  outline: 'disabled:hover:border-primaryBlue disabled:hover:bg-transparent',
  'outline-danger': 'disabled:hover:border-decrease disabled:hover:bg-transparent'
};

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue';

const SIZES: Record<ButtonSize, string> = {
  md: cn('px-5 py-3 disabled:cursor-default', FOCUS),
  sm: cn('px-3 py-1.5 text-sm max-md:min-h-11 slim:min-h-9', SLIM_TAP, FOCUS, 'disabled:cursor-not-allowed')
};

const DIM: Record<ButtonSize, string> = {
  md: 'disabled:opacity-40',
  sm: 'disabled:opacity-50'
};

export const PRESS = 'data-[pressed]:scale-[0.97] motion-reduce:data-[pressed]:scale-100';

export function buttonClassName(variant: ButtonVariant = 'secondary', className?: string, size: ButtonSize = 'md', dim = true): string {
  return cn(
    'inline-flex select-none items-center justify-center rounded-control border font-semibold transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100',
    PRESS,
    SIZES[size],
    dim && DIM[size],
    VARIANTS[variant],
    size === 'sm' && variant === 'secondary' && 'hover:border-secondaryStroke hover:bg-backgroundTertiary',
    DISABLED_HOVER[variant],
    className
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...props }: ButtonProps) {
  const grouped = useGroupDisabled();
  return <button type={type} className={buttonClassName(variant, className, size, !grouped)} {...props} />;
}
