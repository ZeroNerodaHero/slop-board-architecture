import { type RemixiconComponentType, RiUserAddLine, RiUserFollowLine, RiUserUnfollowLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { follow, followingAtom, followingNamesAtom, unfollow } from '@/infra/atoms/follow-atoms';
import { FRIEND_WORDS, friendState } from '@/infra/friend-words';
import { Button } from '@/shared-components/Button';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

interface FollowButtonProps {
  id: string;
  name: string;
  added?: boolean;
  addedYou?: boolean;
  asks?: boolean;
  small?: boolean;
  compact?: boolean;
  icon?: boolean;
  className?: string;
  onChange?: (following: boolean) => void;
}

const LABEL = 'col-start-1 row-start-1 inline-flex items-center justify-center whitespace-nowrap';
const GUEST_WORDS = ['follow', 'following', 'unfollow'];
const SHORT_WORDS = ['add friend', 'added', 'remove', 'request sent', 'cancel request', 'friends', 'unfriend'];
const ASK_WORDS = [...SHORT_WORDS, 'send friend request', 'accept request'];
const TIGHT_WORDS = ['request sent', 'cancel request'];

interface LabelProps {
  word: string;
  glyph: RemixiconComponentType;
  size: number;
  tight: boolean;
  gap: string;
  className?: string;
}

function Label({ word, glyph: Glyph, size, tight, gap, className }: LabelProps) {
  const little = tight && TIGHT_WORDS.includes(word);
  const long = word === 'send friend request';
  return (
    <span aria-hidden={className ? true : undefined} className={cn(LABEL, little ? 'gap-1 text-xs' : gap, long && 'max-md:text-[13px]', className)}>
      {!(little && word === 'cancel request') && <Glyph aria-hidden size={little ? 12 : size} className={cn(long && 'max-[349px]:hidden')} />}
      {word}
    </span>
  );
}

export function FollowButton({ id, name, added, addedYou, asks, small, compact, icon, className, onChange }: FollowButtonProps) {
  const me = useAtomValue(meAtom);
  const list = useAtomValue(followingAtom);
  const listed = useAtomValue(followingNamesAtom).has(name);
  const following = listed || (!!me && !list && !!added);
  const mutual = list?.find((f) => f.name === name)?.mutual;
  const [busy, setBusy] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const mine = me === name;

  async function toggle() {
    if (me === undefined || busy) return;
    setBusy(true);
    const ok = following ? await unfollow(name) : await follow(name);
    setBusy(false);
    if (!ok) return;
    setHover(false);
    if (me) onChange?.(!following);
  }

  if (mine) return null;
  const size = compact ? 12 : small ? 14 : 16;
  const gap = compact ? 'gap-1' : 'gap-1.5';
  const guest = me === null;
  const unfollowing = following && (hover || focus);
  const words = FRIEND_WORDS[friendState({ guest, added: following, addedYou: following ? addedYou || (mutual ?? addedYou) : addedYou })];
  const Glyph = unfollowing ? RiUserUnfollowLine : following ? RiUserFollowLine : RiUserAddLine;
  const tight = !!small && !guest;
  if (icon) {
    const word = words.act;
    return (
      <Tooltip content={word}>
        <Button
          id={id}
          variant={unfollowing ? 'secondary' : following ? 'success' : 'primary'}
          aria-label={word}
          aria-busy={busy}
          aria-pressed={following}
          data-following={following}
          onClick={() => void toggle()}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onFocus={(e) => setFocus(e.currentTarget.matches(':focus-visible'))}
          onBlur={() => {
            setHover(false);
            setFocus(false);
          }}
          className={cn('h-7 w-7 shrink-0 p-0', unfollowing && 'border-decrease text-decrease hover:border-decrease', busy && 'opacity-40', className)}
        >
          <Glyph aria-hidden size={14} />
        </Button>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={words.about(name)}>
      <Button
        id={id}
        variant={unfollowing ? 'secondary' : following ? 'success' : 'primary'}
        aria-busy={busy}
        aria-pressed={following}
        data-following={following}
        onClick={() => void toggle()}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={(e) => setFocus(e.currentTarget.matches(':focus-visible'))}
        onBlur={() => {
          setHover(false);
          setFocus(false);
        }}
        className={cn(
          compact ? 'h-8 px-2 text-xs' : small ? 'px-2.5 py-1 text-sm max-md:min-h-11' : 'px-3 py-1.5 text-sm',
          tight && 'px-1.5',
          asks && !guest && 'max-md:px-1',
          unfollowing && 'border-decrease text-decrease hover:border-decrease',
          busy && 'opacity-40',
          className
        )}
      >
        <span className="grid">
          <Label word={unfollowing ? words.act : words.word} glyph={Glyph} size={size} tight={tight} gap={gap} />
          {(guest ? GUEST_WORDS : asks ? ASK_WORDS : SHORT_WORDS).map((word) => (
            <Label key={word} word={word} glyph={Glyph} size={size} tight={tight} gap={gap} className={cn('invisible', asks && !guest && 'max-md:hidden')} />
          ))}
        </span>
      </Button>
    </Tooltip>
  );
}
