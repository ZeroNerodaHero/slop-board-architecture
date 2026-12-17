import { RiCloseLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useMemo, useRef, useState } from 'react';

import {
  addSocial,
  editSocial,
  moveSocial,
  profileSocialsAtom,
  profileSocialsDirtyAtom,
  profileSocialsStatusAtom,
  removeSocial,
  saveMySocials,
  setSocialsLayout,
  setSocialsSize
} from '@/infra/atoms/profile-atoms';
import {
  cleanSocials,
  EMPTY_SOCIALS,
  MAX_SOCIAL_LABEL_CHARS,
  MAX_SOCIAL_URL_CHARS,
  MAX_SOCIALS,
  SOCIAL_KINDS,
  type SocialKind,
  type SocialLink,
  socialHref,
  type Socials as SocialsDoc,
  socialsKey,
  type SocialsLayout,
  type SocialsSize
} from '@/infra/socials';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ICON_BUTTON } from '@/shared-components/Collapsible';
import { INPUT } from '@/shared-components/input';
import { DragHandle, type DragHandleProps, useReorder } from '@/shared-components/Reorderable';
import { SOCIAL_ICON, SOCIAL_ICON_PX, Socials } from '@/shared-components/Socials';
import { Tooltip } from '@/shared-components/Tooltip';
import { OptionCard, SECTION_TITLE, Status } from '@/shared-components/user-modal/parts';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { cn } from '@/utils/cn';

const LAYOUT_OPTIONS: readonly { layout: SocialsLayout; label: string; detail: string }[] = [
  { layout: 'row', label: 'a row', detail: 'icon and word, wrapping' },
  { layout: 'grid', label: 'a grid', detail: 'icon over word, squares' }
];
const SIZE_OPTIONS: readonly { size: SocialsSize; label: string; detail: string }[] = [
  { size: 'small', label: 'small', detail: 'a line of text tall' },
  { size: 'medium', label: 'medium', detail: 'the usual' },
  { size: 'large', label: 'large', detail: 'buttons a thumb can hit' }
];
const SAMPLE_KINDS: readonly SocialKind[] = ['youtube', 'discord', 'x', 'github', 'web'];
const GROUP_LABEL = 'text-sm font-semibold text-textSecondary';

function draftAsShown(draft: SocialsDoc): SocialsDoc {
  const links: SocialLink[] = [];
  for (const link of draft.links) {
    const url = socialHref(link.url);
    if (url) links.push({ kind: link.kind, url, label: link.label.trim() });
  }
  return cleanSocials({ ...draft, links });
}

function LayoutPreview({ layout, kinds }: { layout: SocialsLayout; kinds: readonly SocialKind[] }) {
  const shown = (kinds.length > 0 ? kinds : SAMPLE_KINDS).slice(0, 6);
  return (
    <span
      aria-hidden
      className={cn(
        'flex min-w-0 flex-1 rounded-card border border-primaryStroke bg-background p-2',
        layout === 'row' ? 'h-16 flex-wrap content-start gap-1' : 'grid grid-cols-3 gap-1'
      )}
    >
      {shown.map((kind, i) => {
        const Icon = SOCIAL_ICON[kind];
        return (
          <span
            key={`${kind}-${i}`}
            className={cn(
              'flex items-center rounded-control border border-primaryStroke',
              layout === 'row' ? 'h-5 gap-1 px-1' : 'flex-col gap-0.5 py-1'
            )}
          >
            <Icon size={10} />
            <span className={cn('h-1 bg-textTertiary', layout === 'row' ? 'w-5' : 'w-4')} />
          </span>
        );
      })}
    </span>
  );
}

function LinkRow({ link, i, focus, handle, item }: { link: SocialLink; i: number; focus: boolean; handle: DragHandleProps; item: { 'data-reorder-item': string } }) {
  const Icon = SOCIAL_ICON[link.kind];
  const word = link.label.trim() || link.kind;
  const bad = link.url.trim() !== '' && socialHref(link.url) === null;
  return (
    <li
      id={`socials-row-${i}`}
      data-kind={link.kind}
      {...item}
      className={cn('flex flex-wrap items-center gap-2 px-3 py-2 sm:flex-nowrap', handle.held && 'bg-backgroundTertiary')}
    >
      <DragHandle id={`socials-drag-${i}`} {...handle} />
      <Tooltip content={link.kind}>
        <span role="img" aria-label={link.kind} className="flex h-9 w-9 shrink-0 items-center justify-center text-textSecondary">
          <Icon aria-hidden size={20} />
        </span>
      </Tooltip>
      <input
        id={`socials-url-${i}`}
        aria-label={`link ${i + 1} url`}
        value={link.url}
        onChange={(e) => editSocial(i, { url: e.target.value })}
        placeholder="link"
        inputMode="url"
        maxLength={MAX_SOCIAL_URL_CHARS}
        autoFocus={focus}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={bad || undefined}
        className={cn(INPUT, 'min-w-0 flex-1 basis-48', bad && 'border-decrease')}
      />
      <input
        id={`socials-label-${i}`}
        aria-label={`link ${i + 1} label`}
        value={link.label}
        onChange={(e) => editSocial(i, { label: e.target.value })}
        placeholder={link.kind}
        maxLength={MAX_SOCIAL_LABEL_CHARS}
        autoComplete="off"
        className={cn(INPUT, 'min-w-0 flex-1 basis-28 sm:max-w-[9rem]')}
      />
      <Tooltip content="remove">
        <button
          id={`socials-remove-${i}`}
          type="button"
          aria-label={`remove ${word}`}
          onClick={() => removeSocial(i)}
          className={cn(ICON_BUTTON, 'shrink-0 hover:border-decrease hover:text-decrease')}
        >
          <RiCloseLine aria-hidden size={16} />
        </button>
      </Tooltip>
    </li>
  );
}

export function SocialsEditor({ onSaved, onDone }: { onSaved: (doc: SocialsDoc) => void; onDone: () => void }) {
  const draft = useAtomValue(profileSocialsAtom);
  const status = useAtomValue(profileSocialsStatusAtom);
  const dirty = useAtomValue(profileSocialsDirtyAtom);
  const [focusRow, setFocusRow] = useState(-1);
  const kinds = useMemo(() => draft.links.map((l) => l.kind), [draft]);
  const keys = useMemo(() => draft.links.map((_, i) => String(i)), [draft]);
  const full = draft.links.length >= MAX_SOCIALS;
  const reorder = useReorder({
    keys,
    name: (key) => {
      const link = draft.links[Number(key)];
      return link ? link.label.trim() || link.kind : 'link';
    },
    onMove: (key, to) => moveSocial(Number(key), to),
    keyedByIndex: true
  });
  const root = useRef<HTMLDivElement | null>(null);
  const save = () =>
    saveMySocials().then((kept) => {
      if (kept) onSaved(kept);
      return kept;
    });
  const saveRef = useSaveShortcut({ dirty, root, press: false, save });
  const SizeIcon = SOCIAL_ICON[kinds[0] ?? 'web'];

  return (
    <div ref={root} id="socials-editor" className="rounded-card border border-primaryStroke bg-backgroundSecondary p-4">
      <fieldset className="m-0 flex flex-col gap-5 border-0 p-0">
        <legend className={SECTION_TITLE}>your links</legend>
        {draft.links.length > 0 && (
          <div className="relative">
            <ul id="socials-list" {...reorder.list} className="m-0 list-none divide-y divide-primaryStroke rounded-card border border-primaryStroke bg-background p-0">
              {reorder.order.map((key) => {
                const i = Number(key);
                const link = draft.links[i];
                return link && <LinkRow key={key} link={link} i={i} focus={i === focusRow} handle={reorder.handle(key)} item={reorder.item(key)} />;
              })}
            </ul>
            {reorder.status}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span id="socials-kinds-label" className={GROUP_LABEL}>
            add a link
          </span>
          <div role="group" aria-labelledby="socials-kinds-label" className="flex flex-wrap gap-2">
            {SOCIAL_KINDS.map((kind) => {
              const Icon = SOCIAL_ICON[kind];
              return (
                <Tooltip key={kind} content={kind}>
                  <button
                    id={`socials-add-${kind}`}
                    type="button"
                    aria-label={`add ${kind}`}
                    disabled={full}
                    onClick={() => setFocusRow(addSocial(kind))}
                    className="flex h-10 w-10 items-center justify-center rounded-control border border-primaryStroke bg-background text-textSecondary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none disabled:cursor-default disabled:opacity-40 disabled:hover:border-primaryStroke disabled:hover:text-textSecondary"
                  >
                    <Icon aria-hidden size={20} />
                  </button>
                </Tooltip>
              );
            })}
          </div>
          <p id="socials-count" className="text-sm text-textTertiary">
            {draft.links.length} of {MAX_SOCIALS}
          </p>
        </div>

        <fieldset className="m-0 border-0 p-0">
          <legend className={GROUP_LABEL}>how they sit</legend>
          <div role="presentation" className="mt-1.5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {LAYOUT_OPTIONS.map(({ layout, label, detail }) => (
              <OptionCard
                key={layout}
                id={`socials-layout-${layout}`}
                name="socials-layout"
                checked={layout === draft.layout}
                onChange={() => setSocialsLayout(layout)}
                picture={<LayoutPreview layout={layout} kinds={kinds} />}
                label={label}
                detail={detail}
              />
            ))}
          </div>
        </fieldset>

        <fieldset className="m-0 border-0 p-0">
          <legend className={GROUP_LABEL}>how big</legend>
          <div role="presentation" className="mt-1.5 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {SIZE_OPTIONS.map(({ size, label, detail }) => (
              <OptionCard
                key={size}
                id={`socials-size-${size}`}
                name="socials-size"
                checked={size === draft.size}
                onChange={() => setSocialsSize(size)}
                picture={
                  <span className="flex h-10 items-center">
                    <SizeIcon aria-hidden size={SOCIAL_ICON_PX[size]} />
                  </span>
                }
                label={label}
                detail={detail}
              />
            ))}
          </div>
        </fieldset>
      </fieldset>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button ref={saveRef} id="socials-save" size="sm" variant="outline" onClick={() => void save().then((kept) => kept && onDone())}>
          save links
        </Button>
        <Button id="socials-done" size="sm" onClick={onDone}>
          done
        </Button>
      </div>
      <Status id="socials-status" text={status} quiet />
    </div>
  );
}

export function MySocials({ name, doc, list, onSaved }: { name: string; doc: SocialsDoc; list: boolean; onSaved: (doc: SocialsDoc) => void }) {
  const [editing, setEditing] = useState(false);
  const draft = useAtomValue(profileSocialsAtom);
  const preview = useMemo(() => draftAsShown(draft), [draft]);
  const open = () => {
    if (socialsKey(store.get(profileSocialsAtom)) === socialsKey(EMPTY_SOCIALS)) store.set(profileSocialsAtom, doc);
    setEditing(true);
  };
  if (editing)
    return (
      <div className="flex flex-col gap-5">
        {preview.links.length > 0 && <Socials name={name} doc={preview} />}
        <SocialsEditor onSaved={onSaved} onDone={() => setEditing(false)} />
      </div>
    );
  if (list) return <Socials name={name} doc={doc} onEdit={open} />;
  return (
    <Button id="socials-edit" size="sm" className="self-start" onClick={open}>
      edit links
    </Button>
  );
}
