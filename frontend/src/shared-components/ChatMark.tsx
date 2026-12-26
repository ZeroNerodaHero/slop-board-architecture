import { RiChat3Line, RiShieldFill } from '@remixicon/react';

export function ChatMark({ shielded }: { shielded: boolean }) {
  return (
    <span aria-hidden data-chat-mark={shielded ? 'shielded' : 'plain'} className="relative block size-5 shrink-0">
      <RiChat3Line size={20} />
      {shielded && (
        <RiShieldFill
          size={12}
          strokeWidth={5}
          className="absolute -bottom-[3px] -right-[3px] overflow-visible stroke-background text-increase [paint-order:stroke] group-active/row:stroke-backgroundTertiary"
        />
      )}
    </span>
  );
}
