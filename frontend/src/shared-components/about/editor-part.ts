import { lazyPart } from '@/shared-components/lazy-part';

const loadEditor = () => import('@/shared-components/about/AboutEditor');

export const EditorPart = lazyPart(() => loadEditor().then((m) => ({ default: m.AboutEditor })));
