import type { ComponentProps, ReactNode } from 'react';

import { INPUT, PREFIX_TAG, PREFIX_TONE } from '@/shared-components/input';
import { cn } from '@/utils/cn';

interface PrefixFieldProps extends Omit<ComponentProps<'input'>, 'id' | 'prefix'> {
  id: string;
  prefix: string;
  lead?: ReactNode;
}

export function PrefixField({ id, prefix, lead, className, ...rest }: PrefixFieldProps) {
  return (
    <div
      id={`${id}-row`}
      className="flex min-w-0 overflow-hidden rounded-control border border-primaryStroke bg-background transition-colors duration-200 focus-within:border-primaryBlue max-md:min-h-10"
    >
      <label id={`${id}-prefix`} htmlFor={id} className={cn(PREFIX_TAG, PREFIX_TONE.empty, 'w-16 cursor-text')}>
        {prefix}
      </label>
      {lead && (
        <label aria-hidden htmlFor={id} className="flex shrink-0 cursor-text items-center pl-2.5 text-textTertiary">
          {lead}
        </label>
      )}
      <input
        id={id}
        aria-labelledby={`${id}-prefix`}
        {...rest}
        className={cn(INPUT, 'min-w-0 flex-1 border-0 bg-transparent outline-none max-md:min-h-0', lead && 'pl-1.5', className)}
      />
    </div>
  );
}
