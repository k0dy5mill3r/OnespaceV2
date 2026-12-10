import { startOfDay } from '../../data/dates';
import { sectionsFor } from '../../data/reminders';
import { go } from '../router';
import { useData, useNow, useSession } from '../session';
import { menuButton } from '../ui/host';
import { Button, IconButton } from '../ui/overlays';
import { Bar, Body, Empty, Panes, Section } from '../ui/parts';
import { newReminder, QuickAdd, ReminderEditor, reminderMenu, ReminderRow } from './reminderParts';

/** Everything with a date, in the order it comes up. */
export function RemindersView({ id }: { id: string | null }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const sections = sectionsFor(data, 'scheduled', now);
  const open = data.reminders.find((r) => r.id === id);
  const add = () => newReminder(session, { dueAt: startOfDay(now) }, 'New reminder', (added) => go('reminders', added));

  return (
    <Panes
      open={open !== undefined}
      list={
        <>
          <Bar title="Reminders">
            <IconButton icon="plus" label="New reminder" onClick={add} />
          </Bar>
          <Body narrow>
            <QuickAdd placeholder="Remind me to" defaults={{ dueAt: startOfDay(now), listId: data.reminder_lists[0]?.id ?? null }} />
            {sections.length === 0 && (
              <Empty icon="bell" title="Nothing coming up">
                Anything with a date shows here, soonest first. Type a day or time above to set one.
              </Empty>
            )}
            {sections.map((s) => (
              <Section key={s.title} title={s.title ?? ''} count={s.items.length} danger={s.danger}>
                <ul className="-mx-3">
                  {s.items.map((r) => (
                    <ReminderRow key={r.id} reminder={r} where selected={r.id === id} onOpen={() => go('reminders', r.id)} />
                  ))}
                </ul>
              </Section>
            ))}
          </Body>
        </>
      }
      detail={
        open ? (
          <>
            <Bar title={open.title || 'Untitled'} onBack={() => go('reminders')}>
              <IconButton icon="more" label="Reminder actions" onClick={menuButton(() => reminderMenu(session, open).filter((e) => !e || e === '-' || e.label !== 'Edit'))} />
            </Bar>
            <Body>
              <ReminderEditor key={open.id} reminder={open} />
            </Body>
          </>
        ) : (
          <Empty icon="bell" title="Pick a reminder to see it here" action={<Button kind="soft" onClick={add}>New reminder</Button>} />
        )
      }
    />
  );
}
