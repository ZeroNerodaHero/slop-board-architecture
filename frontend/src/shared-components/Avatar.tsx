import { api } from '@/infra/api';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { cn } from '@/utils/cn';

interface AvatarProps {
  name: string;
  version: number | null | undefined;
  className?: string;
  ready?: boolean;
}

export function Avatar({ name, version, className, ready = false }: AvatarProps) {
  if (version === null || version === undefined) return null;
  return (
    <PlainPicture
      src={api.avatarUrl(name, version)}
      draggable={false}
      loading={ready ? 'eager' : 'lazy'}
      decoding={ready ? 'sync' : 'async'}
      className={cn('mr-3 inline-block h-10 w-10 rounded-avatar border border-primaryStroke object-cover align-middle', className)}
    />
  );
}
