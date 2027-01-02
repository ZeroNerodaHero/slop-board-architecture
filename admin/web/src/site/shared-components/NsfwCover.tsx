import { cn } from '@/utils/cn';

export function NsfwCover({ cover, className, onLoad }: { cover: string; className?: string; onLoad?: (img: HTMLImageElement) => void }) {
  return (
    <span data-nsfw-cover="" className="relative block h-full w-full overflow-hidden rounded-[inherit] bg-backgroundTertiary [container-type:size]">
      <img src={cover} alt="" draggable={false} decoding="sync" onLoad={onLoad && ((e) => onLoad(e.currentTarget))} className={cn('absolute inset-0 h-full w-full object-cover', className)} />
      <span
        data-nsfw-word=""
        className="absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 rounded-control border border-white/30 bg-black/70 px-1 py-0.5 font-sans text-[10px] font-semibold leading-3 text-white [@container(min-width:38px)_and_(min-height:20px)]:block [@container(min-width:110px)_and_(min-height:60px)]:px-2 [@container(min-width:110px)_and_(min-height:60px)]:py-1 [@container(min-width:110px)_and_(min-height:60px)]:text-xs [@container(min-width:300px)_and_(min-height:200px)]:text-sm"
      >
        nsfw
      </span>
    </span>
  );
}

export function NsfwMark() {
  return (
    <span data-nsfw-mark="" className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 rounded-control border border-white/30 bg-black/70 px-1 py-0.5 font-sans text-[10px] font-semibold leading-3 text-white">
      nsfw
    </span>
  );
}
