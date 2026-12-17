import { groupImage } from '@/infra/api';
import { BuryMark } from '@/shared-components/bury-wall';
import { cn } from '@/utils/cn';

export function GroupMark({
  id,
  name,
  color,
  icon,
  src,
  className
}: {
  id?: string;
  name: string;
  color: string;
  icon?: number | null;
  src?: string | null;
  ink?: string | null;
  className?: string;
}) {
  const url = src ?? groupImage(name, 'icon', icon);
  if (url) return <img id={id} src={url} alt="" loading="lazy" decoding="async" className={cn('shrink-0 object-cover', className)} />;
  return (
    <span id={id} className={cn('flex shrink-0 overflow-hidden', className)}>
      <BuryMark color={color} seed={name} className="block h-full w-full" />
    </span>
  );
}
