import { useState, useSyncExternalStore } from 'react';
import { exportAllNotes } from '../../data/export/notes';
import { Card, Row, useDevice } from '../backup/SyncSections';
import { flushAll, useSession } from '../session';
import { menuButton, run, toast } from '../ui/host';
import { Button, IconButton } from '../ui/overlays';
import { Section } from '../ui/parts';
import { drawing } from './drawing';

/** All notes as files other apps can read, once or kept up to date in a folder. */
export function ExportNotes() {
  const { platform, store, markdown } = useSession();
  const { markdown: folder } = useDevice();
  const { running, problem } = useSyncExternalStore(markdown.subscribe, markdown.get);
  const [progress, setProgress] = useState<string | null>(null);
  const save = (format: 'markdown' | 'word') =>
    run(async () => {
      setProgress('Exporting…');
      try {
        await flushAll();
        const saved = await exportAllNotes(store, platform, drawing, format, (done, of) => setProgress(`${done} of ${of}`));
        if (saved && platform.kind !== 'capacitor') toast('Notes exported');
      } finally {
        setProgress(null);
      }
    });
  const { folders } = platform;
  const pickFolder = run(async () => {
    const picked = await folders!.pick('Folder for the Markdown copy');
    if (picked) await markdown.setFolder(picked);
  });
  return (
    <Section
      title="Export notes"
      action={
        <Button
          kind="soft" disabled={progress !== null}
          onClick={menuButton(() => [
            { label: 'As Markdown', icon: 'share', onSelect: save('markdown') },
            { label: 'As Word documents', icon: 'share', onSelect: save('word') },
          ])}
        >
          {progress ?? 'Export all'}
        </Button>
      }
    >
      <p className="text-on-surface-variant">All notes in one .zip file. To export one note, also as PDF, use the menu in that note.</p>
      {folders && (
        <div className="mt-3">
          <Card>
            <Row
              icon="folder" title={folder ? `Markdown copy in ${folder.name}` : 'Markdown copy in a folder'} problem={problem}
              detail={running ? 'Writing…' : folder ? "Updated after you edit. Edits to those files don't come back here." : 'Kept up to date, for reading your notes in apps such as Obsidian.'}
            >
              {folder ? (
                <IconButton
                  icon="more" label="Markdown copy actions"
                  onClick={menuButton(() => [
                    { label: 'Write everything again', icon: 'repeat', onSelect: run(markdown.writeNow) },
                    { label: 'Choose another folder', icon: 'folder', onSelect: pickFolder },
                    { label: 'Stop updating it', icon: 'close', onSelect: run(() => markdown.setFolder(null)) },
                  ])}
                />
              ) : (
                <Button kind="soft" onClick={pickFolder}>Choose</Button>
              )}
            </Row>
          </Card>
        </div>
      )}
    </Section>
  );
}
