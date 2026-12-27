import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { EXPORT_FOLDER, exportAllNotes, exportNotesToFolder, filesFor } from '../../data/export/notes';
import { canSignIn } from '../../data/sync/auth';
import { useDevice } from '../backup/SyncSections';
import { messageOf } from '../messageOf';
import { flushAll, useSession } from '../session';
import { Icon, type IconName } from '../ui/Icon';
import { report, show } from '../ui/host';
import { Button, Dialog, Drawer } from '../ui/overlays';
import { TextButton, Tile, Toggle } from '../ui/parts';
import { drawing } from './drawing';
import { openImport } from './ImportNotes';

/** The folder the Markdown copy writes into, inside the one picked (`ROOT` in mirror.ts). */
const COPY_FOLDER = 'Onespace Notes';

const plural = (n: number, word: string) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);

interface Done {
  title: string;
  body: string;
}

/** A dialog while `work` runs, then what it did. Nothing when it returns null (cancelled). */
function Working({ label, work, close }: { label: string; work: (progress: (text: string) => void) => Promise<Done | null>; close: () => void }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    work(setProgress).then(
      (result) => (result ? setDone(result) : close()),
      (error: unknown) => setDone({ title: "That didn't work", body: messageOf(error) }),
    );
  }, [work, close]);
  if (done) {
    return (
      <Dialog key="done" title={done.title} onClose={close} actions={<Button kind="filled" onClick={close}>OK</Button>}>
        <p>{done.body}</p>
      </Dialog>
    );
  }
  return (
    <Dialog key="busy" title={label}>
      <p>{progress ?? 'Large notebooks with many pictures can take a few minutes.'}</p>
    </Dialog>
  );
}
const busy = (label: string, work: (progress: (text: string) => void) => Promise<Done | null>): void =>
  show((close) => <Working label={label} work={work} close={close} />);

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-3 border-t border-line pt-4 pb-1 text-sm font-semibold text-primary">{children}</h3>
);

const Action = ({ icon, title, body, onClick, disabled }: { icon: IconName; title: string; body: string; onClick: () => void; disabled?: boolean }) => (
  <button
    type="button" disabled={disabled} onClick={onClick}
    className="-mx-3 flex w-[calc(100%+1.5rem)] items-start gap-4 rounded-2xl px-3 py-3 text-left enabled:hover:bg-card-hover disabled:opacity-60"
  >
    <Tile>
      <Icon name={icon} />
    </Tile>
    <span className="min-w-0 flex-1">
      <span className="block font-medium text-on-surface">{title}</span>
      <span className="block text-sm text-on-surface-variant">{body}</span>
    </span>
  </button>
);

/** 1.39.2's import & export sheet: bring notes in, take them out, and keep a Markdown copy. */
function NotesTransfer({ close }: { close: () => void }) {
  const { platform, store, markdown } = useSession();
  const { markdown: copy } = useDevice();
  const { running, problem } = useSyncExternalStore(markdown.subscribe, markdown.get);
  const { files, folders } = platform;
  const pages = () => filesFor(store.get().pages).length;
  const counting = (progress: (text: string) => void) => (done: number, of: number) => progress(`${done} of ${of}`);

  const exportZip = (format: 'markdown' | 'word') =>
    busy(format === 'word' ? 'Exporting as Word documents…' : 'Exporting as Markdown…', async (progress) => {
      await flushAll();
      const n = await exportAllNotes(store, platform, drawing, format, counting(progress));
      if (n === null) return null;
      return format === 'word'
        ? { title: 'Export finished', body: `Saved ${plural(n, 'note')} as Word documents in a .zip, in folders like your notebooks, with their styling, pictures and handwriting.` }
        : { title: 'Export finished', body: `Saved ${plural(n, 'page')} as Markdown files in a .zip, with folders, pictures and handwriting. Any app that opens Markdown can read it.` };
    });

  const exportFolder = () =>
    void (async () => {
      const picked = await folders!.pick('Folder to export to');
      if (!picked) return;
      busy('Exporting as Markdown…', async (progress) => {
        await flushAll();
        try {
          const n = await exportNotesToFolder(store, platform, drawing, picked.id, counting(progress));
          return { title: 'Export finished', body: `Saved ${plural(n, 'page')} as Markdown files in the "${EXPORT_FOLDER}" folder.` };
        } finally {
          if (!picked.held) await folders!.release(picked.id).catch(() => undefined);
        }
      });
    })().catch(report);

  const throwProblem = () => {
    const { problem: failed } = markdown.get();
    if (failed) throw new Error(failed);
  };
  const keepCopy = () =>
    void (async () => {
      const picked = await folders!.pick('Folder for the Markdown copy');
      if (!picked) return;
      busy('Writing the Markdown copy…', async () => {
        await markdown.setFolder({ id: picked.id, name: picked.name });
        throwProblem();
        return {
          title: 'Markdown copy is on',
          body: `Onespace wrote ${plural(pages(), 'page')} to the "${COPY_FOLDER}" folder and will keep it up to date each time you leave the app. Obsidian and other Markdown apps can open that folder directly.`,
        };
      });
    })().catch(report);
  const updateCopy = () =>
    busy('Updating the Markdown copy…', async () => {
      await markdown.writeNow();
      throwProblem();
      return { title: 'Markdown copy updated', body: `${plural(pages(), 'page')} written.` };
    });

  const oneNote = canSignIn(platform, 'onenote');
  return (
    <Drawer title="Import & export" onClose={close}>
      <p className="text-on-surface-variant">Every note can be saved as Markdown or as Word documents with their styling, so your notes are never locked in.</p>

      <Heading>Bring notes in</Heading>
      <Action
        icon="cloud" title="Import from OneNote" disabled={!oneNote} onClick={() => openImport('onenote')}
        body={oneNote ? 'Sign in with your Microsoft account and pick notebooks. Sections, sub-pages, pictures and handwriting come along.' : "This copy of Onespace was built without a Microsoft client ID, so it can't sign in to OneNote."}
      />
      {files.importFolder && (
        <Action
          icon="folder" title="Import a folder" onClick={() => openImport('folder')}
          body="An Obsidian vault, or an unzipped export from Notion, Bear, Joplin or Logseq. Sub-folders become nested pages."
        />
      )}
      <Action icon="import" title="Import files" onClick={() => openImport('files')} body="A Notion or Google Keep .zip, Evernote .enex, OneNote .mht, or any .md, .txt or .html notes." />

      <Heading>Take notes out</Heading>
      <Action
        icon="note" title="Export as Word documents" onClick={() => exportZip('word')}
        body="One .docx per note, keeping headings, lists, to-dos, callouts, colors, pictures and handwriting. Opens in Word, Google Docs and OneNote."
      />
      <Action icon="share" title="Export everything as .zip" onClick={() => exportZip('markdown')} body="One Markdown file per page, in folders that match your page tree, with pictures and handwriting." />
      {folders && <Action icon="move" title="Export to a folder" onClick={exportFolder} body={`Writes the same Markdown files into an "${EXPORT_FOLDER}" folder you pick.`} />}

      {folders && (
        <>
          <Heading>Always have a Markdown copy</Heading>
          <div className="py-2">
            <Toggle
              label="Keep a Markdown copy" value={copy !== null}
              onChange={(on) => (on ? keepCopy() : void markdown.setFolder(null))}
              detail={
                copy === null
                  ? 'Mirror your notes to a folder of Markdown files, updated each time you leave the app. Point Obsidian at it and your notes show up there too.'
                  : running ? 'Writing…' : (problem ?? `In "${COPY_FOLDER}" inside ${copy.name}`)
              }
            />
          </div>
          {copy !== null && (
            <div className="-ml-3 flex flex-wrap gap-2">
              <TextButton icon="repeat" onClick={updateCopy}>Update now</TextButton>
              <TextButton onClick={keepCopy}>Change folder</TextButton>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}

export const openTransfer = (): void => show((close) => <NotesTransfer close={close} />);
