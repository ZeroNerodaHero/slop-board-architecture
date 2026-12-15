import { useAtomValue } from 'jotai';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { MenuButton } from '@/shared-components/MenuButton';
import { INPUT } from '@/shared-components/input';
import { buttonClassName } from '@/shared-components/Button';
import { cn } from '@/utils/cn';

export function useAuthor(): string | undefined {
  const me = useAtomValue(meAtom);
  return typeof me === 'string' ? me : undefined;
}

function TripInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <input
      ref={ref}
      type="password"
      value={value}
      placeholder="tripcode"
      aria-label="tripcode"
      autoComplete="off"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') e.stopPropagation();
      }}
      onChange={(e) => onChange(e.target.value)}
      className={cn(INPUT, 'h-9')}
    />
  );
}

export function useTrip(id: string) {
  const [secret, setSecret] = useState('');
  const tripcode = secret.trim() || undefined;
  const field: ReactNode = (
    <MenuButton
      id={id}
      menuId={`${id}-menu`}
      label="tripcode"
      items={[]}
      tip
      boxed
      className={buttonClassName('secondary', cn('shrink-0', tripcode && 'border-primaryBlue text-primaryBlue'), 'sm')}
      menuClassName="w-56 p-2"
      body={
        <li role="none">
          <TripInput value={secret} onChange={setSecret} />
        </li>
      }
    >
      tripcode
    </MenuButton>
  );
  return { tripcode, field, clear: () => setSecret('') };
}
