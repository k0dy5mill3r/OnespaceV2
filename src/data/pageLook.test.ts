import { describe, expect, it } from 'vitest';
import { nearBar, nearnessOf } from './countdowns';
import type { Page } from './model';
import { findIcons, ICON_GROUPS } from './pageIcons';
import { colorOf, CUSTOM_COLOR, customColor, defaultIcon, FOLDER_COLOR, glyphOf, hexOfColor, iconOf, NOTEBOOK_COLOR, isCustomColor, PAGE_COLORS, pageTree, tintOf } from './pages';

const page = (more: Partial<Page>): Page => ({
  id: 'p', parentId: null, title: '', icon: null, coverColor: null, isFavorite: false, trashedAt: null, sortOrder: 0, createdAt: 0, updatedAt: 0, paper: 'BLANK', isFolder: false, projectId: null, ...more,
});

describe('page colors', () => {
  it('keeps the four newer colors and custom ones, which the Kotlin app reads modulo 8', () => {
    expect(PAGE_COLORS).toHaveLength(11);
    expect(new Set(PAGE_COLORS.map(([, c]) => c)).size).toBe(11);
    expect(colorOf(page({ coverColor: 9 }))).toBe(9);
    expect(tintOf(page({ coverColor: 9 }))).toBe(1);
    const custom = customColor('#12a4F0');
    expect(isCustomColor(custom)).toBe(true);
    expect(hexOfColor(custom)).toBe('#12a4f0');
    expect(colorOf(page({ coverColor: custom }))).toBe(custom);
    expect(tintOf(page({ coverColor: custom }))).toBe(custom % 8);
    // Unknown values fall back like the Kotlin app does.
    expect(colorOf(page({ coverColor: 99 }))).toBe(99 % 8);
    expect(colorOf(page({ coverColor: -3 }))).toBe(5);
    expect(isCustomColor(CUSTOM_COLOR - 1)).toBe(false);
  });
});

describe('page icons', () => {
  it('picks a default by name, then by kind, and ✍️ for handwriting', () => {
    expect(defaultIcon(page({}))).toBe('📓');
    expect(defaultIcon(page({ parentId: 'b', isFolder: true }))).toBe('📁');
    expect(defaultIcon(page({ parentId: 'b' }))).toBe('📝');
    expect(defaultIcon(page({ parentId: 'b' }), true)).toBe('✍️');
    expect(defaultIcon(page({ parentId: 'b', isFolder: true, title: 'Admin' }))).toBe('📋');
    expect(defaultIcon(page({ parentId: 'b', title: 'Project - Sound Clean Up' }))).toBe('🎛️');
    expect(defaultIcon(page({ parentId: 'b', isFolder: true, title: 'Archive Projects' }))).toBe('🚀');
    expect(defaultIcon(page({ title: 'Ministries' }))).toBe('⛪');
    expect(defaultIcon(page({ title: 'Projector manuals' }))).toBe('🚀');
  });

  it('keeps a chosen icon, and "" as the symbol', () => {
    expect(iconOf(page({ icon: '🎯' }))).toBe('🎯');
    expect(iconOf(page({ icon: '' }))).toBe('');
  });

  it('draws a journal, a honey folder or a note sheet by default, with a pen once there is ink', () => {
    expect(glyphOf(page({}))).toBe('notebook');
    expect(glyphOf(page({ icon: '📓', coverColor: NOTEBOOK_COLOR }))).toBe('notebook');
    expect(glyphOf(page({ parentId: 'b', isFolder: true }))).toBe('gold-folder');
    expect(glyphOf(page({ parentId: 'b', isFolder: true, coverColor: FOLDER_COLOR }))).toBe('gold-folder');
    expect(glyphOf(page({ parentId: 'b', isFolder: true, coverColor: 4 }))).toBe('folder');
    expect(glyphOf(page({ parentId: 'b', isFolder: true, icon: '', coverColor: 0 }))).toBe('folder');
    expect(glyphOf(page({ parentId: 'b', icon: '📁' }))).toBe('gold-folder');
    expect(glyphOf(page({ parentId: 'b' }))).toBe('note');
    expect(glyphOf(page({ parentId: 'b' }), true)).toBe('inked');
    // A name's icon, a chosen emoji, and a 📓 on a note stay emoji.
    expect(glyphOf(page({ parentId: 'b', isFolder: true, title: 'Admin' }))).toBeNull();
    expect(glyphOf(page({ icon: '🎯' }))).toBeNull();
    expect(glyphOf(page({ parentId: 'b', icon: '📓' }))).toBeNull();
    // New notebooks start indigo and new folders honey amber, both colors the picker offers.
    expect(PAGE_COLORS.find(([, c]) => c === NOTEBOOK_COLOR)![0]).toBe('Indigo');
    expect(PAGE_COLORS.find(([, c]) => c === FOLDER_COLOR)![0]).toBe('Honey amber');
  });

  it('offers four groups and finds icons by any of their words', () => {
    expect(ICON_GROUPS.map(([g]) => g)).toEqual(['Folders & notebooks', 'Admin & work', 'Projects & media', 'Life & ministries']);
    expect(ICON_GROUPS.flatMap(([, icons]) => icons)).toHaveLength(39);
    expect(findIcons('')).toHaveLength(4);
    expect(findIcons('folder').flatMap(([, i]) => i.map((x) => x.name))).toEqual(['Honey gold folder', 'Blue folder', 'Purple folder', 'Open folder']);
    expect(findIcons('MIXER sound')).toEqual([['Projects & media', [{ icon: '🎛️', name: 'Audio mixer sound' }]]]);
    expect(findIcons('⛪')[0]![1][0]!.name).toBe('Church ministry');
    expect(findIcons('zzz')).toEqual([]);
  });
});

describe('notes hierarchy', () => {
  it('walks notebook › folder › note and counts the notes inside', () => {
    const pages = [
      page({ id: 'b', title: 'Abundant Life' }),
      page({ id: 'f', parentId: 'b', isFolder: true, title: 'Archive Projects' }),
      page({ id: 'n', parentId: 'f', title: 'Project - Sound Clean Up' }),
      page({ id: 's', parentId: 'n', title: 'Sub-page' }),
      page({ id: 't', parentId: 'f', title: 'Gone', trashedAt: 1 }),
    ];
    const tree = pageTree(pages);
    expect(tree.path('n').map((p) => p.title)).toEqual(['Abundant Life', 'Archive Projects', 'Project - Sound Clean Up']);
    expect(tree.notesIn('b')).toBe(2);
    expect(tree.notesIn('f')).toBe(2);
  });
});

describe('countdown tiles', () => {
  it('colors the pill by how near the day is', () => {
    expect([0, 6, 7, 14, 15, 30, 31, 400].map(nearnessOf)).toEqual(['week', 'week', 'fortnight', 'fortnight', 'month', 'month', 'later', 'later']);
  });
  it('fills the bar over the last 30 days, or 90 for days further off', () => {
    expect(nearBar(-2)).toBe(1);
    expect(nearBar(0)).toBe(1);
    expect(nearBar(15)).toBeCloseTo(0.5);
    expect(nearBar(30)).toBe(0);
    expect(nearBar(45)).toBeCloseTo(0.5);
    expect(nearBar(200)).toBe(0);
  });
});
