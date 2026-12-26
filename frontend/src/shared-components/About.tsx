import { useAtom, useAtomValue } from 'jotai';
import { type ReactNode, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { type AboutPage, shownBlocks, withoutSocials } from '@/infra/about-blocks';
import { type AboutDesk, type DeskHold, draftWaits, heldWaits, newerDesk, unsentAtom } from '@/infra/about-desk';
import { heldPage, holdPublished, readPage } from '@/infra/about-held';
import { askUntilAnswered } from '@/infra/ask-until-answered';
import { notePage } from '@/infra/atoms/profile-popup-atoms';
import { savedSocialsAtom } from '@/infra/atoms/socials-atoms';
import { worthAsking } from '@/infra/first-load';
import { Button } from '@/shared-components/Button';
import { useAboutBar } from '@/shared-components/about/AboutBar';
import { type AboutDocValue, useAboutDoc } from '@/shared-components/about/AboutDoc';
import { EditorPart } from '@/shared-components/about/editor-part';
import { PageView } from '@/shared-components/about/PageView';
import { TextNotice } from '@/shared-components/NoticeDialog';

interface AboutProps {
  name: string;
  edit?: boolean;
  editing?: boolean;
  onEditing?: (on: boolean) => void;
  onPending?: (on: boolean) => void;
  id?: string;
  start?: AboutPage;
  onPage?: (page: AboutPage) => void;
  hideSocials?: boolean;
  held?: DeskHold;
  stuck?: { why: string; retry: () => void; close: () => void } | null;
  loading?: ReactNode;
  empty?: (words: string) => ReactNode;
}

export function About(props: AboutProps) {
  const doc = useAboutDoc();
  if (doc) return <AboutDraft name={props.name} id={props.id} doc={doc} empty={props.empty} />;
  return (
    <>
      <AboutLive {...props} />
      {!props.editing && <Unsent name={props.name} />}
    </>
  );
}

function Unsent({ name }: { name: string }) {
  const [unsent, setUnsent] = useAtom(unsentAtom);
  return <TextNotice id="about-unsent-notice" text={unsent?.name === name ? unsent.why : ''} onClose={() => setUnsent(null)} />;
}

function AboutDraft({ name, id, doc, empty }: { name: string; id?: string; doc: AboutDocValue; empty?: AboutProps['empty'] }) {
  const box = id ?? `about-${name}`;
  const shown = shownBlocks(doc.blocks, doc.meta.socials.links.length);
  if (shown.length === 0) {
    const words = `${name} hasn't made a page yet.`;
    if (empty) return empty(words);
    return (
      <p id={box} data-draft className="text-sm text-textSecondary">
        {words}
      </p>
    );
  }
  return (
    <div data-draft className="flex flex-col gap-3">
      <section id={box} aria-label={`about ${name}`}>
        <PageView blocks={doc.blocks} cols={doc.cols} meta={doc.meta} name={name} id={box} />
      </section>
    </div>
  );
}

function AboutLive({ name, edit = false, editing = false, onEditing, onPending, id, start, onPage, hideSocials = false, held, stuck, loading = null, empty }: AboutProps) {
  const box = id ?? `about-${name}`;
  const [read, setPage] = useState<AboutPage | null>(() => (start ? null : heldPage(name)));
  const loaded = start ?? read;
  const fresh = useAtomValue(savedSocialsAtom)[name];
  const page = useMemo(() => {
    if (!loaded) return null;
    if (hideSocials) return withoutSocials(loaded);
    return fresh ? { ...loaded, socials: fresh } : loaded;
  }, [loaded, fresh, hideSocials]);
  useEffect(() => {
    if (loaded) notePage(name, shownBlocks(loaded.blocks, loaded.socials.links.length).length > 0);
  }, [name, loaded]);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [draft, setDraft] = useState<AboutDesk | null>(() => (editing ? (held?.get() ?? null) : null));
  const [swaps, setSwaps] = useState(0);
  if (!editing && draft) setDraft(null);
  const opened = editing && !draft ? (held?.get() ?? null) : null;
  if (opened) setDraft(opened);
  const bar = useAboutBar();

  const seeded = useRef(start !== undefined);
  useEffect(() => {
    if (seeded.current) {
      seeded.current = false;
      return;
    }
    return askUntilAnswered(
      (options) => readPage(name, options),
      (p) => {
        setFailed(false);
        setPage(p);
      },
      () => setFailed(!heldPage(name)),
      worthAsking
    );
  }, [name, tries]);

  useLayoutEffect(() => {
    const waits = edit && !editing ? heldWaits(name) : null;
    if (waits !== null) onPending?.(waits);
  }, [edit, editing, name, onPending]);

  useEffect(() => {
    if (!edit || editing) return;
    let live = true;
    draftWaits(name)
      .then((waits) => {
        if (live) onPending?.(waits);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [edit, editing, name, onPending]);

  useEffect(() => {
    if (!editing || !draft?.openedOn) return;
    let live = true;
    const leave = askUntilAnswered(
      () => newerDesk(draft, () => live && !draft.touched()),
      (next) => {
        if (draft.touched()) return;
        draft.openedOn = null;
        if (!next) return;
        held?.set(next);
        setDraft(next);
        setSwaps((n) => n + 1);
      },
      () => undefined,
      worthAsking
    );
    return () => {
      live = false;
      leave();
    };
  }, [editing, draft, held]);

  if (failed) {
    return (
      <div id={box} data-failed className="flex items-center gap-2">
        <span className="text-textSecondary">could not load the page.</span>
        <Button
          id="about-retry"
          size="sm"
          onClick={() => {
            setFailed(false);
            setTries((n) => n + 1);
          }}
        >
          try again
        </Button>
      </div>
    );
  }

  if (stuck) {
    return (
      <section id={box} aria-label={`edit about ${name}`}>
        <div id="about-editor-error" className="flex flex-wrap items-center gap-2 rounded-card border border-primaryStroke p-3">
          <span role="alert" className="min-w-0 flex-1 truncate text-sm text-textSecondary">
            {stuck.why}
          </span>
          <Button id="about-editor-retry" size="sm" onClick={stuck.retry}>
            retry
          </Button>
          <Button id="about-editor-close" size="sm" onClick={stuck.close}>
            close
          </Button>
        </div>
      </section>
    );
  }

  if (editing && (!draft || !page)) return <EditorLoading box={box} name={name} bar={!!bar} />;

  if (!page) return loading;

  if (editing && draft) {
    return (
      <Suspense fallback={<EditorLoading box={box} name={name} bar={!!bar} />}>
        <section id={box} aria-label={`edit about ${name}`}>
          <EditorPart
            key={swaps}
            name={name}
            desk={draft}
            meta={page}
            onClose={(live, left) => {
              held?.set(null);
              onPending?.(left);
              onEditing?.(false);
              if (live) {
                const next = holdPublished(name, live);
                setPage(next);
                onPage?.(next);
              }
            }}
          />
        </section>
      </Suspense>
    );
  }

  const shown = shownBlocks(page.blocks, page.socials.links.length);

  if (shown.length === 0) {
    if (!edit) {
      const words = hideSocials && page.blocks.length > 0 ? 'nothing here yet' : `${name} hasn't made a page yet.`;
      if (empty) return empty(words);
      return (
        <p id={box} className="text-sm text-textSecondary">
          {words}
        </p>
      );
    }
    return (
      <div id={box} data-empty className="flex flex-col gap-3">
        <p className="text-sm text-textSecondary">nothing on your about yet.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <section id={box} aria-label={`about ${name}`}>
        <PageView blocks={page.blocks} cols={page.cols} meta={page} name={name} id={box} />
      </section>
    </div>
  );
}

function EditorLoading({ box, name, bar }: { box: string; name: string; bar: boolean }) {
  return (
    <section id={box} aria-label={`edit about ${name}`} aria-busy="true">
      <div id="about-editor-loading" className="flex flex-col gap-3">
        {!bar && (
          <div className="flex gap-2">
            <span className="h-7 w-32 rounded-control bg-backgroundTertiary motion-safe:animate-pulse" />
            <span className="ml-auto h-7 w-20 rounded-control bg-backgroundTertiary motion-safe:animate-pulse" />
          </div>
        )}
        {[0, 1, 2].map((i) => (
          <span key={i} className="block h-20 rounded-card bg-backgroundTertiary motion-safe:animate-pulse" />
        ))}
      </div>
    </section>
  );
}
