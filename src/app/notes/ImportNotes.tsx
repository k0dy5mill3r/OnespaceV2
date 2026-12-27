import { useEffect, useRef, useState } from 'react';
import { FOLDER_EXTENSIONS, IMPORT_DIR, IMPORT_EXTENSIONS, importLabel, importNotes, readSources } from '../../data/import/notes';
import { messageOf } from '../messageOf';
import { scaleTo } from '../pictures';
import { go } from '../router';
import { countFixes, reviewFormatting } from './FormatReview';
import { OneNoteFlow } from './OneNoteImport';
import { useSession } from '../session';
import { closeAll, show } from '../ui/host';
import { Button, Dialog } from '../ui/overlays';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export type ImportFrom = 'files' | 'folder' | 'onenote';

/** Picks what `from` names, then imports it and tells what came in. */
function ImportDialog({ from, close }: { from: ImportFrom; close: () => void }) {
  const { store, platform } = useSession();
  const [busy, setBusy] = useState(from !== 'onenote');
  const [result, setResult] = useState<{ title: string; body: string; notebookId: string | null; fixes?: number } | null>(null);
  const [oneNote, setOneNote] = useState(from === 'onenote');
  const { files } = platform;

  const start = async (pick: () => Promise<{ names: string[]; label: string } | null>) => {
    try {
      await files.remove(IMPORT_DIR);
      const picked = await pick();
      if (!picked) return close();
      const done = await importNotes(store, platform, await readSources(platform, picked.names), picked.label, scaleTo(2048));
      // Lines that may not have come in as they looked where they were written.
      const fixes = done.notebookId ? await countFixes(store, [done.notebookId]).catch(() => 0) : 0;
      const skipped = done.skipped > 0 ? ` ${count(done.skipped, 'note')} couldn't be read and ${done.skipped === 1 ? 'was' : 'were'} left out.` : '';
      setResult(
        done.notebookId
          ? { title: 'Imported', body: `Added ${count(done.notes, 'note')}${done.pictures > 0 ? ` and ${count(done.pictures, 'picture')}` : ''} in a new notebook.${skipped}${fixes > 0 ? ` ${count(fixes, 'line')} may not look the way ${fixes === 1 ? 'it' : 'they'} did in ${picked.label}: check the formatting to fix ${fixes === 1 ? 'it' : 'them'}.` : ''}`, notebookId: done.notebookId, fixes }
          : { title: 'No notes found', body: `Nothing in there is a note Onespace can read.${skipped}`, notebookId: null },
      );
    } catch (error) {
      setResult({ title: "Couldn't import that", body: messageOf(error), notebookId: null });
    } finally {
      await files.remove(IMPORT_DIR).catch(() => undefined);
      setBusy(false);
    }
  };
  const fromFiles = () =>
    start(async () => {
      const names = await files.importFiles(IMPORT_DIR, { title: 'Notes to import', extensions: IMPORT_EXTENSIONS });
      return names.length > 0 ? { names, label: importLabel(names) } : null;
    });
  const fromFolder = () =>
    start(async () => {
      const folder = await files.importFolder!(IMPORT_DIR, { title: 'Folder of notes', extensions: FOLDER_EXTENSIONS });
      return folder && { names: folder.files, label: folder.name };
    });
  const began = useRef(false);
  useEffect(() => {
    if (began.current || from === 'onenote') return;
    began.current = true;
    // The picker opens once, after the busy dialog is up.
    void Promise.resolve().then(from === 'files' ? fromFiles : fromFolder);
  });

  if (oneNote && !result) {
    return (
      <OneNoteFlow
        back={close}
        finish={(done) => {
          void (async () => {
            const fixes = done.notebookId ? await countFixes(store, [done.notebookId]).catch(() => 0) : 0;
            const check = fixes > 0 ? ` ${count(fixes, 'line')} may not look the way ${fixes === 1 ? 'it' : 'they'} did in OneNote: check the formatting to fix ${fixes === 1 ? 'it' : 'them'}.` : '';
            setResult({ ...done, body: done.body + check, fixes });
            setOneNote(false);
          })();
        }}
      />
    );
  }
  if (busy) return <Dialog key="busy" title="Importing your notes…"><p>Large exports with many pictures can take a few minutes.</p></Dialog>;
  if (result) {
    return (
      <Dialog
        key="result" title={result.title} onClose={close}
        actions={
          <>
            <Button onClick={close}>Close</Button>
            {result.notebookId && result.fixes ? (
              <Button
                kind="soft"
                onClick={() => {
                  closeAll();
                  reviewFormatting([result.notebookId!]);
                }}
              >
                Check formatting
              </Button>
            ) : null}
            {result.notebookId && (
              <Button
                kind="filled"
                onClick={() => {
                  closeAll();
                  go('notes', result.notebookId);
                }}
              >
                Open notebook
              </Button>
            )}
          </>
        }
      >
        <p>{result.body}</p>
      </Dialog>
    );
  }
  return null;
}
export const openImport = (from: ImportFrom): void => show((close) => <ImportDialog from={from} close={close} />);
