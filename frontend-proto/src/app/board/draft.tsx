import { RiCloseLine, RiImageLine } from '@remixicon/react';
import { useState, type ClipboardEvent, type ReactNode } from 'react';

import { useAuthor, useTrip } from '@/app/board/compose';
import { readPostImage, releaseImage } from '@/app/board/image';
import { POST_THUMB } from '@/app/board/picture';
import type { PostImage } from '@/contracts/model';
import { isPictureFile } from '@/infra/file-drop';
import { Button, buttonClassName } from '@/shared-components/Button';
import { pasteFiles } from '@/shared-components/ChatAttach';
import { DropTarget, useFileDrop } from '@/shared-components/FileDrop';
import { MediaBox } from '@/shared-components/MediaBox';
import { PicturePick } from '@/shared-components/PicturePick';
import { Tooltip } from '@/shared-components/Tooltip';
import { useTurnstile } from '@/shared-components/Turnstile';
import { cn } from '@/utils/cn';

export interface DraftBody {
  subject: string;
  text: string;
  image: PostImage | null;
  author?: string;
  tripcode?: string;
  turnstile_token?: string;
}

const CARD = 'relative rounded-card border border-primaryStroke bg-backgroundSecondary p-3';
const FIELD =
  'w-full rounded-card border border-transparent bg-transparent px-2 py-1.5 text-textPrimary outline-none placeholder:text-textTertiary focus-visible:border-primaryBlue';
const DROP =
  'relative flex min-h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-card border border-dashed border-primaryStroke bg-background text-textTertiary transition-colors duration-150 hover:border-primaryBlue hover:text-textSecondary has-[:focus-visible]:border-primaryBlue has-[:focus-visible]:text-textSecondary has-[:focus-visible]:outline-none';

function DraftThumb({ id, image, onReplace, onRemove }: { id: string; image: PostImage; onReplace: (file: File) => void; onRemove: () => void }) {
  return (
    <div className="relative w-fit max-w-[46%] shrink-0">
      <MediaBox
        src={image.src}
        alt={image.alt}
        size={[image.w, image.h]}
        max={POST_THUMB}
        className="max-w-full rounded-card border border-primaryStroke max-md:max-w-[7.5rem]"
      />
      <PicturePick id={id} label="replace image" reveal="group-hover/pick:opacity-100" shape="card" onPick={onReplace} />
      <Tooltip content="remove">
        <button
          type="button"
          aria-label="remove"
          onClick={onRemove}
          className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-control border border-primaryStroke bg-background text-textPrimary hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none max-md:after:absolute max-md:after:-inset-2"
        >
          <RiCloseLine aria-hidden size={16} />
        </button>
      </Tooltip>
    </div>
  );
}

export function DraftPost({ id, kind, extra, onPost }: { id: string; kind: 'thread' | 'reply'; extra?: ReactNode; onPost: (body: DraftBody) => void }) {
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState<PostImage | null>(null);
  const [badImage, setBadImage] = useState(false);
  const [shake, setShake] = useState(0);
  const [badText, setBadText] = useState(false);
  const author = useAuthor();
  const trip = useTrip(`${id}-trip`);
  const human = useTurnstile(`${id}-turnstile`);
  const opening = kind === 'thread';

  function put(next: PostImage | null) {
    setImage((prev) => {
      if (prev !== next) releaseImage(prev);
      return next;
    });
  }

  function failImage() {
    setBadImage(true);
    setShake((n) => n + 1);
  }

  async function accept(file: File | undefined) {
    if (!file || !isPictureFile(file)) {
      failImage();
      return;
    }
    try {
      put(await readPostImage(file));
      setBadImage(false);
    } catch {
      failImage();
    }
  }

  const drop = useFileDrop((files) => {
    void accept(files.find(isPictureFile));
  });

  function onPaste(e: ClipboardEvent<HTMLFormElement>) {
    pasteFiles(e, (files) => {
      void accept(files.find(isPictureFile));
    });
  }

  const canSend = opening ? image !== null : text.trim().length > 0;
  const fileId = `${id}-image`;

  return (
    <form
      id={id}
      className={cn(CARD, opening && 'border-l-4 border-l-primaryBlue')}
      onPaste={onPaste}
      onSubmit={(e) => {
        e.preventDefault();
        if (opening && !image) {
          failImage();
          return;
        }
        if (!opening && !text.trim()) {
          setBadText(true);
          return;
        }
        onPost({
          subject: subject.trim(),
          text: text.trim(),
          image,
          ...(author ? { author } : {}),
          ...(trip.tripcode ? { tripcode: trip.tripcode } : {}),
          ...(opening && human.token ? { turnstile_token: human.token } : {})
        });
        if (!opening) {
          setSubject('');
          setText('');
          setImage(null);
          trip.clear();
          setBadText(false);
        }
      }}
      {...drop.handlers}
    >
      {opening && (
        <input
          id={`${id}-subject`}
          value={subject}
          placeholder="subject"
          aria-label="subject"
          onChange={(e) => setSubject(e.target.value)}
          className={cn(FIELD, 'text-base font-semibold')}
        />
      )}
      <div className={cn('flex gap-3', opening && 'mt-2', image ? 'items-start' : 'flex-col')}>
        {image ? (
          <DraftThumb id={fileId} image={image} onReplace={(file) => void accept(file)} onRemove={() => put(null)} />
        ) : (
          opening && (
            <label key={shake} className={cn(DROP, badImage && 'border-decrease text-decrease motion-safe:animate-shake')}>
              <RiImageLine aria-hidden size={28} />
              <span className="text-sm font-semibold">image</span>
              <input
                id={fileId}
                type="file"
                accept="image/*"
                aria-label="image"
                aria-invalid={badImage || undefined}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void accept(file);
                }}
                className="absolute inset-0 cursor-pointer opacity-0 focus-visible:outline-none"
              />
            </label>
          )
        )}
        <textarea
          id={`${id}-text`}
          value={text}
          rows={3}
          placeholder={opening ? 'text' : 'reply'}
          aria-label={opening ? 'text' : 'reply'}
          aria-invalid={badText || undefined}
          onChange={(e) => {
            setText(e.target.value);
            setBadText(false);
          }}
          className={cn(FIELD, 'min-h-24 flex-1 resize-none text-sm', 'aria-invalid:animate-shake aria-invalid:border-decrease')}
        />
      </div>
      {opening && human.widget}
      {extra}
      <div className="mt-3 flex items-center gap-2 border-t border-primaryStroke pt-3">
        {!opening && !image && (
          <label
            key={shake}
            className={buttonClassName(
              'secondary',
              cn('relative cursor-pointer has-[:focus-visible]:border-primaryBlue', badImage && 'animate-shake border-decrease'),
              'sm'
            )}
          >
            image
            <input
              id={fileId}
              type="file"
              accept="image/*"
              aria-label="image"
              aria-invalid={badImage || undefined}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void accept(file);
              }}
              className="absolute inset-0 cursor-pointer opacity-0 focus-visible:outline-none"
            />
          </label>
        )}
        {trip.field}
        <Button type="submit" variant="primary" size="sm" disabled={!canSend} className="ml-auto">
          {opening ? 'post' : 'reply'}
        </Button>
      </div>
      <DropTarget shown={drop.over} id={`${id}-drop`} className="rounded-[inherit]" />
    </form>
  );
}
