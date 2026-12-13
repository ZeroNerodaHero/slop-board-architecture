export const DEFAULT_GROUP_NAME = 'frens';

export function previewGroupName(name: string): string {
  return name || DEFAULT_GROUP_NAME;
}
