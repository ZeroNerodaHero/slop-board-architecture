import { RiCloseLine, RiDeleteBinLine } from '@remixicon/react';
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
  MAX_SOCIAL_LABEL_CHARS,
  MAX_SOCIAL_URL_CHARS,
  MAX_SOCIALS,
  SOCIAL_KINDS,
  type SocialKind,
  type SocialLink,
  socialHref,
  type Socials as SocialsDoc,
  type SocialsLayout,
  type SocialsSize
} from '@/infra/socials';
import { Button } from '@/shared-components/Button';
import { ICON_BUTTON } from '@/shared-components/Collapsible';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { INPUT } from '@/shared-components/input';
import { DragHandle, type DragHandleProps, useReorder } from '@/shared-components/Reorderable';
import { SOCIAL_ICON, SOCIAL_ICON_PX } from '@/shared-components/Socials';
import { Tooltip } from '@/shared-components/Tooltip';
import { OptionCard, Status } from '@/shared-components/user-modal/parts';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { cn } from '@/utils/cn';

const LAYOUTS: readonly { layout: SocialsLayout; label: string }[] = [
  { layout: 'row', label: 'a row' },
  { layout: 'grid', label: 'a grid' }
];
const SIZES: readonly SocialsSize[] = ['small', 'medium', 'large'];
const SAMPLE_KINDS: readonly SocialKind[] = ['youtube', 'discord', 'x', 'github', 'web'];
const GROUP_LABEL = 'text-sm font-semibold text-textSecondary';

function LayoutPreview({ layout, kinds }: { layout: SocialsLayout; kinds: readonly SocialKind[] }) {
  const shown = (kinds.length > 0 ? kinds : SAMPLE_KINDS).slice(0, 6);
  return (
    <span
      aria-hidden
      className={cn(
        'h-16 min-w-0 flex-1 content-start gap-1 overflow-hidden rounded-card border border-primaryStroke bg-background p-2',
        layout === 'row' ? 'flex flex-wrap' : 'grid grid-cols-[repeat(auto-fill,minmax(1.75rem,1fr))]'
      )}
    >
      {shown.map((kind, i) => {
        const Icon = SOCIAL_ICON[kind];
        return (
          <span
            key={`${kind}-${i}`}
            className={cn('flex items-center border border-primaryStroke', layout === 'row' ? 'h-5 gap-1 rounded-control px-1' : 'h-7 flex-col justify-center gap-0.5 rounded-card')}
          >
            <Icon size={10} />
            <span className={cn('h-1 bg-textTertiary', layout === 'row' ? 'w-5' : 'w-3')} />
          </span>
        );
      })}
    </span>
  );
}

function LinkRow({ link, i, focus, handle, item }: { link: SocialLink; i: number; focus: boolean; handle: DragHandleProps; item: { 'data-reorder-item': string } }) {
  const Icon = SOCIAL_ICON[link.kind];
  const bad = link.url.trim() !== '' && socialHref(link.url) === null;
  return (
    <li
      id={`socials-row-${i}`}
      data-kind={link.kind}
      {...item}
      className={cn(
        'grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 sm:grid-cols-[auto_auto_minmax(0,1fr)_9rem_auto]',
        handle.held && 'bg-backgroundTertiary'
      )}
    >
      <DragHandle id={`socials-drag-${i}`} {...handle} />
      <Tooltip content={link.kind}>
        <span role="img" aria-label={link.kind} className="flex h-9 w-9 items-center justify-center text-textSecondary">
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
        className={cn(INPUT, 'min-w-0', bad && 'border-decrease')}
      />
      <input
        id={`socials-label-${i}`}
        aria-label={`link ${i + 1} label`}
        value={link.label}
        onChange={(e) => editSocial(i, { label: e.target.value })}
        placeholder={link.kind}
        maxLength={MAX_SOCIAL_LABEL_CHARS}
        autoComplete="off"
        className={cn(INPUT, 'col-start-3 row-start-2 min-w-0 sm:col-start-4 sm:row-start-1')}
      />
      <Tooltip content={`remove link ${i + 1}`}>
        <button
          id={`socials-remove-${i}`}
          type="button"
          aria-label={`remove link ${i + 1}`}
          onClick={() => removeSocial(i)}
          className={cn(ICON_BUTTON, 'col-start-4 row-start-1 hover:border-decrease hover:text-decrease sm:col-start-5')}
        >
          <RiCloseLine aria-hidden size={16} />
        </button>
      </Tooltip>
    </li>
  );
}

export function SocialsEditor({ name, onSaved, onCancel }: { name: string; onSaved: (doc: SocialsDoc) => void; onCancel: () => void }) {
  const draft = useAtomValue(profileSocialsAtom);
  const status = useAtomValue(profileSocialsStatusAtom);
  const dirty = useAtomValue(profileSocialsDirtyAtom);
  const [focusRow, setFocusRow] = useState(-1);
  const [asking, setAsking] = useState(false);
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
  const save = () =>
    saveMySocials(name).then((kept) => {
      if (kept) onSaved(kept);
    });
  const root = useRef<HTMLDivElement | null>(null);
  const saveRef = useSaveShortcut({ dirty, root, press: false, save });
  const SizeIcon = SOCIAL_ICON[kinds[0] ?? 'web'];

  return (
    <div ref={root} id="socials-editor" className="flex flex-col gap-5 rounded-card border border-primaryStroke bg-backgroundSecondary p-4">
      <h2 className="font-semibold text-textPrimary">your links</h2>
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
              <Tooltip key={kind} content={`add ${kind}`}>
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
        <legend className={GROUP_LABEL}>layout</legend>
        <div role="presentation" className="mt-1.5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {LAYOUTS.map(({ layout, label }) => (
            <OptionCard
              key={layout}
              id={`socials-layout-${layout}`}
              name="socials-layout"
              checked={layout === draft.layout}
              onChange={() => setSocialsLayout(layout)}
              picture={<LayoutPreview layout={layout} kinds={kinds} />}
              label={label}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="m-0 border-0 p-0">
        <legend className={GROUP_LABEL}>size</legend>
        <div role="presentation" className="mt-1.5 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {SIZES.map((size) => (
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
              label={size}
            />
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button ref={saveRef} id="socials-save" size="sm" variant="outline" onClick={() => void save()}>
          save links
        </Button>
        <Button id="socials-cancel" size="sm" onClick={() => (dirty ? setAsking(true) : onCancel())}>
          cancel
        </Button>
      </div>
      <Status id="socials-status" text={status} quiet />
      {asking && (
        <ConfirmDialog
          id="socials-discard-confirm"
          title="discard changes?"
          heroIcon={RiDeleteBinLine}
          heroDanger
          yes="discard"
          no="keep"
          onYes={onCancel}
          onNo={() => setAsking(false)}
        />
      )}
    </div>
  );
}
