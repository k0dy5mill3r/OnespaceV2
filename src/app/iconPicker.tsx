import { useState } from 'react';
import { pickPictures, Picture } from './pictures';
import { useSession } from './session';
import { run, show } from './ui/host';
import { Button, Drawer } from './ui/overlays';
import { EmojiInput, Tile } from './ui/parts';

export interface IconChoice {
  emoji: string;
  /** A file in `dir`, shown over the emoji. */
  iconPhoto: string | null;
}

const EMOJIS = [
  '🏠', '🏡', '🛋️', '🛏️', '🚿', '🛁', '🚽', '🧺', '🍳', '🧊', '🌡️', '🔥', '💡', '🔌', '🚰', '🪟', '🚪', '🧱', '🪵', '🎨', '🔨', '🔧', '🪛', '🧰',
  '🪜', '🧹', '🌳', '🌱', '🌻', '🌿', '🚗', '🚙', '🛻', '🏍️', '🚲', '⛵', '🧯', '🔒', '📦', '💻', '📺', '🎸', '🏊', '🐶', '🐱', '🎉', '⭐', '❤️',
];
/** Icons are shown at 56px at most: this keeps a photo near 20 KB in the database's folder, backups and sync. */
const PHOTO_SIDE = 256;

/** An emoji or a photo in a tile. */
/** The emoji, or the photo filling whatever holds it. */
export const IconFace = ({ icon, dir }: { icon: { emoji: string; iconPhoto: string | null }; dir: string }) =>
  icon.iconPhoto ? <Picture path={`${dir}/${icon.iconPhoto}`} className="h-full w-full object-cover" /> : <>{icon.emoji}</>;

export const IconTile = ({ icon, dir, size = 40 }: { icon: { emoji: string; iconPhoto: string | null }; dir: string; size?: number }) => (
  <Tile size={size}><IconFace icon={icon} dir={dir} /></Tile>
);

function IconPicker({ value, dir, close, onPick }: { value: IconChoice; dir: string; close: () => void; onPick: (icon: IconChoice) => void }) {
  const { platform } = useSession();
  const [typed, setTyped] = useState('');
  const pick = (icon: IconChoice) => {
    onPick(icon);
    close();
  };
  const choosePhoto = run(async () => {
    const [first, ...rest] = await pickPictures(platform, dir, PHOTO_SIDE);
    for (const extra of rest) await platform.files.remove(`${dir}/${extra.file}`);
    if (first) pick({ emoji: value.emoji, iconPhoto: first.file });
  });
  return (
    <Drawer title="Icon" onClose={close} actions={<Button onClick={close}>Cancel</Button>}>
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <IconTile icon={value} dir={dir} size={56} />
          <div className="flex flex-wrap gap-2">
            <Button kind="soft" onClick={choosePhoto}>{value.iconPhoto ? 'Choose another photo' : 'Choose a photo'}</Button>
            {value.iconPhoto && <Button onClick={() => pick({ emoji: value.emoji, iconPhoto: null })}>Remove photo</Button>}
          </div>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1" role="group" aria-label="Emoji">
          {EMOJIS.map((e) => (
            <button
              key={e} type="button" aria-label={e} aria-pressed={!value.iconPhoto && e === value.emoji} onClick={() => pick({ emoji: e, iconPhoto: null })}
              className="grid size-11 place-items-center rounded-xl text-2xl hover:bg-card-hover aria-pressed:bg-primary/15"
            >
              {e}
            </button>
          ))}
        </div>
        <div className="flex items-end gap-3">
          <EmojiInput value={typed} onChange={setTyped} />
          <Button kind="filled" disabled={typed === ''} onClick={() => pick({ emoji: typed, iconPhoto: null })}>Use this emoji</Button>
        </div>
      </div>
    </Drawer>
  );
}

/** Opens the picker. A photo it stores belongs to whoever `onPick` gets it, who removes it if it isn't kept. */
export const pickIcon = (value: IconChoice, dir: string, onPick: (icon: IconChoice) => void): void =>
  show((close) => <IconPicker value={value} dir={dir} close={close} onPick={onPick} />);

/** A tile that opens the picker, for forms and headers. */
export const IconButtonTile = ({ value, dir, size = 56, label, onPick }: { value: IconChoice; dir: string; size?: number; label: string; onPick: (icon: IconChoice) => void }) => (
  <button type="button" aria-label={label} title={label} onClick={() => pickIcon(value, dir, onPick)} className="shrink-0 rounded-tile hover:brightness-95 focus-visible:outline-2 focus-visible:outline-primary">
    <IconTile icon={value} dir={dir} size={size} />
  </button>
);
