import { useEffect, useState } from 'react';
import { boundsOf, groupLines, type Stroke } from '../../data/notes/ink';
import type { HandwritingAdapter } from '../../platform';
import { messageOf } from '../messageOf';
import { run, show, toast } from '../ui/host';
import { Button, Dialog } from '../ui/overlays';
import { Form, TextArea, Toggle } from '../ui/parts';

async function read(handwriting: HandwritingAdapter, strokes: readonly Stroke[], width: number): Promise<string> {
  const lines: string[] = [];
  for (const line of groupLines(strokes)) {
    const { top, bottom } = boundsOf(line)!;
    const points = line.map((s) => s.points.filter((_, i) => i % 3 !== 2));
    const text = await handwriting.read(points, { width: Math.max(100, width), height: Math.max(20, bottom - top) * 1.4 }, lines.at(-1)?.slice(-20) ?? '');
    if (text.trim()) lines.push(text.trim());
  }
  return lines.join('\n');
}

interface Options {
  handwriting: HandwritingAdapter;
  strokes: readonly Stroke[];
  /** The page's, which tells the reader how big the writing is. */
  width: number;
  onAdd: (text: string, keepHandwriting: boolean) => void;
}

function ToText({ handwriting, strokes, width, onAdd, close }: Options & { close: () => void }) {
  const [status, setStatus] = useState('Reading your handwriting…');
  const [text, setText] = useState<string | null>(null);
  const [keep, setKeep] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    (async () => {
      if (!(await handwriting.ready())) {
        if (current) setStatus('Getting ready. The first time downloads about 20 MB, then it works offline.');
        await handwriting.prepare();
        if (current) setStatus('Reading your handwriting…');
      }
      const found = await read(handwriting, strokes, width);
      if (!current) return;
      if (found) setText(found);
      else setStatus("Couldn't find any words. Select whole lines of writing, not drawings.");
    })().catch((error: unknown) => {
      if (!current) return;
      setFailed(true);
      setStatus(messageOf(error));
    });
    return () => {
      current = false;
    };
  }, [handwriting, strokes, width, attempt]);

  const add = () => {
    close();
    onAdd(text!, keep);
  };
  const copy = run(async () => {
    await navigator.clipboard.writeText(text!);
    toast('Copied');
  });
  const retry = () => {
    setFailed(false);
    setStatus('Reading your handwriting…');
    setAttempt(attempt + 1);
  };
  return (
    <Dialog
      title="Handwriting to text" onClose={close}
      actions={
        text === null ? (
          <><Button onClick={close}>Close</Button>{failed && <Button kind="filled" onClick={retry}>Try again</Button>}</>
        ) : (
          <><Button onClick={copy}>Copy</Button><Button kind="filled" disabled={!text.trim()} onClick={add}>Add to note</Button></>
        )
      }
    >
      {text === null ? (
        <p role="status">{status}</p>
      ) : (
        <Form>
          <TextArea label="Fix anything that was misread" value={text} onChange={setText} />
          <Toggle label="Keep the handwriting too" value={keep} onChange={setKeep} />
        </Form>
      )}
    </Dialog>
  );
}

export const toTextDialog = (options: Options): void => show((close) => <ToText {...options} close={close} />);
