import { RiCloseLine, RiDeleteBinLine } from '@remixicon/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { messageOf } from '@/infra/api';
import { sameAccount } from '@/infra/atoms/auth-atoms';
import { startSave, tellLate } from '@/infra/atoms/profile-refusals';
import { groundOf, saveMySocials } from '@/infra/atoms/socials-atoms';
import {
  kindOfUrl,
  MAX_SOCIAL_LABEL_CHARS,
  MAX_SOCIAL_URL_CHARS,
  MAX_SOCIALS,
  savedLink,
  SOCIAL_KINDS,
  SOCIALS_LAYOUTS,
  SOCIALS_SIZES,
  type SocialKind,
  type SocialLink,
  socialHref,
  type Socials as SocialsDoc,
  socialsKey,
  type SocialsLayout
} from '@/infra/socials';
import { type LinkRow as LinkInRow, newRow, rowsOf, type SocialsRows } from '@/infra/socials-merge';
import { Button } from '@/shared-components/Button';
import { ICON_BUTTON } from '@/shared-components/Collapsible';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { INPUT } from '@/shared-components/input';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { DragHandle, type DragHandleProps, movedTo, useReorder } from '@/shared-components/Reorderable';
import { SOCIAL_ICON, SOCIAL_ICON_PX } from '@/shared-components/Socials';
import { Tooltip } from '@/shared-components/Tooltip';
import { OptionCard, SECTION_TITLE } from '@/shared-components/user-modal/parts';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

const NOT_SAVED = 'not saved: ';
const SAMPLE_KINDS: readonly SocialKind[] = ['youtube', 'discord', 'x', 'github', 'web'];

function withUrl(link: SocialLink, url: string): SocialLink {
  return { ...link, url, kind: link.kind === 'web' ? (kindOfUrl(socialHref(url) ?? '') ?? 'web') : link.kind };
}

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
            className={cn(
              'flex items-center border border-primaryStroke',
              layout === 'row' ? 'h-5 gap-1 rounded-control px-1' : 'h-7 flex-col justify-center gap-0.5 rounded-card'
            )}
          >
            <Icon size={10} />
            <span className={cn('h-1 bg-textTertiary', layout === 'row' ? 'w-5' : 'w-3')} />
          </span>
        );
      })}
    </span>
  );
}

interface LinkRowProps {
  link: SocialLink;
  i: number;
  focus: boolean;
  handle: DragHandleProps;
  item: { 'data-reorder-item': string };
  onChange: (link: SocialLink) => void;
  onRemove: () => void;
}

function LinkRow({ link, i, focus, handle, item, onChange, onRemove }: LinkRowProps) {
  const Icon = SOCIAL_ICON[link.kind];
  const bad = link.url.trim() !== '' && socialHref(link.url) === null;
  return (
    <li
      id={`socials-row-${i}`}
      data-kind={link.kind}
      {...item}
      className={cn(
        'grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 slim:gap-1.5 slim:px-2 sm:grid-cols-[auto_auto_minmax(0,1fr)_9rem_auto]',
        handle.held && 'bg-backgroundTertiary'
      )}
    >
      <DragHandle id={`socials-drag-${i}`} {...handle} />
      <Tooltip content={link.kind}>
        <span role="img" aria-label={link.kind} className="flex h-9 w-9 items-center justify-center text-textSecondary slim:w-7">
          <Icon aria-hidden size={20} />
        </span>
      </Tooltip>
      <input
        id={`socials-url-${i}`}
        aria-label={`link ${i + 1} url`}
        value={link.url}
        onChange={(e) => onChange(withUrl(link, e.target.value))}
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
        onChange={(e) => onChange({ ...link, label: e.target.value })}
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
          onClick={onRemove}
          className={cn(ICON_BUTTON, 'slim:relative slim:after:absolute slim:after:-inset-x-1 slim:after:-inset-y-[7px] col-start-4 row-start-1 hover:border-decrease hover:text-decrease sm:col-start-5')}
        >
          <RiCloseLine aria-hidden size={16} />
        </button>
      </Tooltip>
    </li>
  );
}

interface SocialsEditorProps {
  name: string;
  doc: SocialsDoc;
  sending: SocialsRows | null;
  styled: boolean;
  onDraft: (doc: SocialsDoc) => void;
  onDone: () => void;
  bare?: boolean;
}

export function SocialsEditor({ name, doc, sending, styled, onDraft, onDone, bare = false }: SocialsEditorProps) {
  const [draft, setDraftState] = useState(() => sending ?? rowsOf(doc));
  const [saved, setSaved] = useState<SocialsDoc>(sending ?? doc);
  const [notice, setNotice] = useState('');
  const [asking, setAsking] = useState(false);
  const [focusRow, setFocusRow] = useState(-1);
  const latest = useRef(draft);
  const ground = useRef(groundOf(draft));
  const given = useRef<SocialsRows | null>(draft);
  const known = useRef(doc);
  const own = useRef<SocialsDoc | null>(null);
  const saving = useRef<{ draft: SocialsRows; words: SocialsRows } | null>(null);
  const here = useWindowUp();
  const [busy, setBusy] = useState(false);
  const dirty = socialsKey(draft) !== socialsKey(saved);
  const kinds = useMemo(() => draft.links.map((l) => l.kind), [draft]);
  const keys = useMemo(() => draft.links.map((_, i) => String(i)), [draft]);
  const full = draft.links.length >= MAX_SOCIALS;

  const setDraft = (next: SocialsRows) => {
    latest.current = next;
    setDraftState(next);
    onDraft(next);
  };
  const setLinks = (links: LinkInRow[]) => setDraft({ ...latest.current, links });

  const reorder = useReorder({
    keys,
    name: (key) => `link ${Number(key) + 1}`,
    onMove: (key, to) => setLinks(movedTo(keys, key, to).flatMap((k) => latest.current.links[Number(k)] ?? [])),
    keyedByIndex: true
  });

  const save = async () => {
    const sent = latest.current;
    const links: LinkInRow[] = [];
    for (const [i, link] of sent.links.entries()) {
      const saved = savedLink(link);
      if (!saved) {
        setNotice(`link ${i + 1} is not a url`);
        return;
      }
      links.push({ ...saved, row: link.row });
    }
    const words = { layout: sent.layout, size: sent.size, links };
    if (saving.current && socialsKey(saving.current.words) === socialsKey(words)) {
      saving.current.draft = sent;
      return;
    }
    const mine = { draft: sent, words };
    saving.current = mine;
    const same = sameAccount();
    const turn = startSave('links');
    setBusy(true);
    try {
      own.current = await saveMySocials(name, words, ground.current);
      if (same()) turn.saved();
      setNotice((up) => (up.startsWith(NOT_SAVED) ? '' : up));
      if (latest.current === mine.draft) onDone();
      else setSaved(mine.draft);
    } catch (err) {
      if (!same() || !turn.refused()) return;
      if (here.current) setNotice(`${NOT_SAVED}${messageOf(err)}`);
      else tellLate('links', messageOf(err));
    } finally {
      if (saving.current === mine) {
        saving.current = null;
        setBusy(false);
      }
    }
  };
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const landed = doc !== known.current;
    known.current = doc;
    if (sending || saving.current || doc === own.current) return;
    if (landed && latest.current === given.current) {
      if (document.activeElement instanceof HTMLInputElement && root.current?.contains(document.activeElement)) return;
      const rows = rowsOf(doc);
      ground.current = groundOf(rows);
      given.current = rows;
      latest.current = rows;
      setDraftState(rows);
    } else if (!landed && saved !== doc) given.current = null;
    setSaved(doc);
  }, [doc, sending]);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => heading.current?.focus(), []);
  const saveRef = useSaveShortcut({ dirty: dirty || busy, root, press: false, save: () => void save() });
  const SizeIcon = SOCIAL_ICON[kinds[0] ?? 'web'];

  return (
    <div ref={root} id="socials-editor" className="flex flex-col gap-5 rounded-card border border-primaryStroke bg-backgroundSecondary p-4 slim:gap-4 slim:p-2.5">
      <h2 ref={heading} tabIndex={-1} className={cn('font-semibold text-textPrimary outline-none', bare && 'sr-only')}>
        your links
      </h2>
      {draft.links.length > 0 && (
        <div className="relative">
          <ul id="socials-list" {...reorder.list} className="m-0 list-none divide-y divide-primaryStroke rounded-card border border-primaryStroke bg-background p-0">
            {reorder.order.map((key) => {
              const i = Number(key);
              const link = draft.links[i];
              return (
                link && (
                  <LinkRow
                    key={key}
                    link={link}
                    i={i}
                    focus={i === focusRow}
                    handle={reorder.handle(key)}
                    item={reorder.item(key)}
                    onChange={(next) => setLinks(latest.current.links.map((l, n) => (n === i ? { ...next, row: l.row } : l)))}
                    onRemove={() => setLinks(latest.current.links.filter((_, n) => n !== i))}
                  />
                )
              );
            })}
          </ul>
          {reorder.status}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span id="socials-kinds-label" className={SECTION_TITLE}>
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
                  onClick={() => {
                    setFocusRow(latest.current.links.length);
                    setLinks([...latest.current.links, newRow({ kind, url: '', label: '' })]);
                  }}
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

      {styled && (
        <>
          <fieldset className="m-0 border-0 p-0">
            <legend className={SECTION_TITLE}>layout</legend>
            <div role="presentation" className="mt-1.5 grid grid-cols-2 gap-4 max-md:gap-2">
              {SOCIALS_LAYOUTS.map((layout) => (
                <OptionCard
                  key={layout}
                  id={`socials-layout-${layout}`}
                  name="socials-layout"
                  checked={layout === draft.layout}
                  onChange={() => setDraft({ ...latest.current, layout })}
                  picture={<LayoutPreview layout={layout} kinds={kinds} />}
                  label={layout}
                  compact
                />
              ))}
            </div>
          </fieldset>

          <fieldset className="m-0 border-0 p-0">
            <legend className={SECTION_TITLE}>size</legend>
            <div role="presentation" className="mt-1.5 grid grid-cols-3 gap-4 max-md:gap-2 slim:grid-cols-[repeat(auto-fit,minmax(4rem,1fr))]">
              {SOCIALS_SIZES.map((size) => (
                <OptionCard
                  key={size}
                  id={`socials-size-${size}`}
                  name="socials-size"
                  checked={size === draft.size}
                  onChange={() => setDraft({ ...latest.current, size })}
                  picture={
                    <span className="flex h-10 items-center">
                      <SizeIcon aria-hidden size={SOCIAL_ICON_PX[size]} />
                    </span>
                  }
                  label={size}
                  compact
                />
              ))}
            </div>
          </fieldset>
        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button ref={saveRef} id="socials-save" size="sm" variant="outline" onClick={() => void save()}>
          save links
        </Button>
        <Button id="socials-cancel" size="sm" disabled={busy} onClick={() => (dirty ? setAsking(true) : onDone())}>
          cancel
        </Button>
      </div>
      {notice && <TextNotice id="socials-status-dialog" text={notice} onClose={() => setNotice('')} />}
      {asking && (
        <ConfirmDialog
          id="socials-discard-confirm"
          title="discard changes?"
          heroIcon={RiDeleteBinLine}
          heroDanger
          yes="discard"
          no="keep"
          onYes={onDone}
          onNo={() => setAsking(false)}
        />
      )}
    </div>
  );
}
