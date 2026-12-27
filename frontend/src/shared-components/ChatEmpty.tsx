import type { ReactNode } from 'react';

export function ChatEmpty({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} data-no-lines="" className="mt-auto text-center text-textTertiary">
      {children}
    </p>
  );
}
