/** The icons offered for notebooks, folders and notes, by group, each with the words a search finds it by. */

export interface PageIcon {
  /** What goes in `pages.icon`; "" is the folder symbol in the page's color. */
  icon: string;
  name: string;
  /** A color that comes with it, as `coverColor`. */
  color?: number;
}

export const ICON_GROUPS: readonly (readonly [string, readonly PageIcon[]])[] = [
  ['Folders & notebooks', [
    { icon: '', name: 'Honey gold folder', color: 10 }, { icon: '', name: 'Blue folder', color: 4 }, { icon: '', name: 'Purple folder', color: 0 }, { icon: '📂', name: 'Open folder' },
    { icon: '📘', name: 'Notebook' }, { icon: '📦', name: 'Box' }, { icon: '💼', name: 'Briefcase' }, { icon: '🗄️', name: 'Cabinet' }, { icon: '📚', name: 'Books' },
  ]],
  ['Admin & work', [
    { icon: '📋', name: 'Clipboard admin' }, { icon: '📌', name: 'Pin' }, { icon: '📅', name: 'Calendar' }, { icon: '✅', name: 'Checkmark done' }, { icon: '📊', name: 'Chart' },
    { icon: '📝', name: 'Pencil memo' }, { icon: '💡', name: 'Lightbulb idea' }, { icon: '📎', name: 'Paperclip' }, { icon: '🔍', name: 'Magnifying glass search' }, { icon: '🔑', name: 'Key' },
  ]],
  ['Projects & media', [
    { icon: '🚀', name: 'Rocket project' }, { icon: '🛠️', name: 'Hammer and wrench tools' }, { icon: '💻', name: 'Laptop' }, { icon: '⚙️', name: 'Cog settings' }, { icon: '🎛️', name: 'Audio mixer sound' },
    { icon: '🎵', name: 'Music notes' }, { icon: '⚡', name: 'Lightning' }, { icon: '📡', name: 'Satellite dish' }, { icon: '🔧', name: 'Wrench' }, { icon: '📷', name: 'Camera photo' },
  ]],
  ['Life & ministries', [
    { icon: '⛪', name: 'Church ministry' }, { icon: '🏠', name: 'House home' }, { icon: '🌿', name: 'Leaves' }, { icon: '🎯', name: 'Target goal' }, { icon: '⭐', name: 'Star' },
    { icon: '💭', name: 'Thought bubble' }, { icon: '🎨', name: 'Palette art' }, { icon: '✝️', name: 'Cross faith' }, { icon: '📖', name: 'Bible book' }, { icon: '❤️', name: 'Heart love' },
  ]],
];

/** The groups with only the icons whose name has every word of the search. */
export function findIcons(query: string): [string, PageIcon[]][] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return ICON_GROUPS.map(([group, icons]): [string, PageIcon[]] => [group, icons.filter((i) => words.every((w) => i.name.toLowerCase().includes(w) || i.icon === w))]).filter(
    ([, icons]) => icons.length > 0,
  );
}
