import type { GroupRole } from '@/infra/api';

export function keptBy(roles: GroupRole[], channel: string, ids: string[]): GroupRole[] {
  return roles.map((role) => {
    const others = (role.channels ?? []).filter((name) => name !== channel);
    return { ...role, channels: ids.includes(role.id) ? [...others, channel].sort() : others };
  });
}
