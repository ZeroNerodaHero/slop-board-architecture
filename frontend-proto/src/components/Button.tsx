import type { ButtonHTMLAttributes, Ref } from 'react'

import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'outline-danger'
export type ButtonSize = 'md' | 'sm'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border-primaryBlue bg-primaryBlue text-background hover:border-primaryBlueHover hover:bg-primaryBlueHover',
  secondary: 'border-primaryStroke bg-backgroundSecondary text-textPrimary hover:border-secondaryStroke hover:bg-backgroundTertiary',
  outline: 'border-primaryBlue bg-transparent text-primaryBlue hover:bg-primaryBlue/10',
  'outline-danger': 'border-decrease bg-transparent text-decrease hover:bg-decrease/10'
}

const SIZES: Record<ButtonSize, string> = {
  md: 'px-5 py-3',
  sm: 'px-3 py-1.5 text-sm max-md:min-h-11'
}

export function buttonClassName(variant: ButtonVariant = 'secondary', className?: string, size: ButtonSize = 'md'): string {
  return cn(
    'inline-flex items-center justify-center gap-1.5 rounded-control border font-semibold transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:border-primaryBlue focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
    SIZES[size],
    VARIANTS[variant],
    className
  )
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  ref?: Ref<HTMLButtonElement>
}

export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={buttonClassName(variant, className, size)} {...props} />
}
