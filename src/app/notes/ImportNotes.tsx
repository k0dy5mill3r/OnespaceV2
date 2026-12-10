import { useState } from 'react';
import { FOLDER_EXTENSIONS, IMPORT_DIR, IMPORT_EXTENSIONS, importLabel, importNotes, readSources } from '../../data/import/notes';
import { messageOf } from '../messageOf';
import { scaleTo } from '../pictures';
import { go } from '../router';
import { useSession } from '../session';
import { show } from '../ui/host';
import { Button, Dialog } from '../ui/overlays';

const FORMATS: [from: string, what: string][] = [
  ['OneNote', '.mht or .html files from File, Export in OneNote for Windows: a page, a section or a notebook'],
  ['Notion', 'the .zip from Export, as Markdown or HTML'],
  ['Evernote', '.enex files'],
  ['Google Keep', 'the .zip from Google Takeout'],
  ['Obsidian and others', 'Markdown, HTML or text files, or a .zip of them'],
];

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function ImportDialog({ close }: { close: () => void }) {
  const { store, platform } = useSession();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ title: string; body: string; notebookId: string | null } | null>(null);
  const { files } = platform;

  const start = async (pick: () => Promise<{ names: string[]; label: string } | null>) => {
    setBusy(true);
    try {
      await files.remove(IMPORT_DIR);
      const picked = await pick();
      if (!picked) return;
      const done = await importNotes(store, platform, await readSources(platform, picked.names), picked.label, scaleTo(2048));
      const skipped = done.skipped > 0 ? ` ${count(done.skipped, 'note')} couldn't be read and ${done.skipped === 1 ? 'was' : 'were'} left out.` : '';
      setResult(
        done.notebookId
          ? { title: 'Imported', body: `Added ${count(done.notes, 'note')}${done.pictures > 0 ? ` and ${count(done.pictures, 'picture')}` : ''} in a new notebook.${skipped}`, notebookId: done.notebookId }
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

  if (busy) return <Dialog key="busy" title="Importing your notes…"><p>Large exports with many pictures can take a few minutes.</p></Dialog>;
  if (result) {
    return (
      <Dialog
        key="result" title={result.title} onClose={close}
        actions={
          <>
            <Button onClick={close}>Close</Button>
            {result.notebookId && (
              <Button
                kind="filled"
                onClick={() => {
                  close();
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
  return (
    <Dialog
      key="choose" title="Import notes" onClose={close}
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          {files.importFolder && <Button kind="soft" onClick={() => void fromFolder()}>Choose a folder</Button>}
          <Button kind="filled" onClick={() => void fromFiles()}>Choose files</Button>
        </>
      }
    >
      <p>Your notes go into a new notebook. Nothing you already have changes.</p>
      <dl className="space-y-2">
        {FORMATS.map(([from, what]) => (
          <div key={from}>
            <dt className="font-medium text-on-surface">{from}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
export const openImport = (): void => show((close) => <ImportDialog close={close} />);
