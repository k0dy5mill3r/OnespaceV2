import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useLayout } from '../layout';
import type { MenuItem } from './host';
import { Icon } from './Icon';

interface ModalProps {
  className: string;
  children: ReactNode;
  /** Left out while something runs that can't be interrupted. */
  onClose?: () => void;
  label?: string;
  labelledBy?: string;
  /** Clicking beside it closes it. Off for forms, where that would lose typing. */
  lightDismiss?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLDialogElement>) => void;
  style?: React.CSSProperties;
}

export function Modal({ className, children, onClose, label, labelledBy, lightDismiss = false, onKeyDown, style }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const before = document.activeElement;
    dialog?.showModal();
    // React's autoFocus runs before the dialog shows, so the browser would pick the close button.
    dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog?.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      style={style}
      aria-label={label}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        // A file picker inside the dialog sends "cancel" too.
        if (event.target !== ref.current) return;
        event.preventDefault();
        onClose?.();
      }}
      // Browsers let a second Escape skip "cancel", so stop it at the key.
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }}
      onPointerDown={(event) => {
        if (!lightDismiss || event.target !== ref.current) return;
        const box = ref.current.getBoundingClientRect();
        const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
        if (!inside) onClose?.();
      }}
      onContextMenu={(event) => event.stopPropagation()}
      className={`overlay ${className}`}
    >
      {children}
    </dialog>
  );
}

interface DialogProps {
  title: string;
  children?: ReactNode;
  /** Buttons. Leave out, with onClose, while something runs that can't be interrupted. */
  actions?: ReactNode;
  onClose?: () => void;
}

export function Dialog({ title, children, actions, onClose }: DialogProps) {
  const titleId = useId();
  return (
    <Modal className="overlay-dialog" labelledBy={titleId} {...(onClose ? { onClose } : {})}>
      <div className="p-6">
        <h2 id={titleId} className="text-xl font-semibold text-balance">
          {title}
        </h2>
        {children && <div className="mt-3 space-y-3 text-on-surface-variant">{children}</div>}
        {actions && <div className="mt-6 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </Modal>
  );
}

/** A form beside the page, or a sheet from the bottom on a phone. */
export function Drawer({ title, children, actions, onClose }: { title: string; children: ReactNode; actions?: ReactNode; onClose: () => void }) {
  const titleId = useId();
  const phone = useLayout().size === 'phone';
  return (
    <Modal className={phone ? 'overlay-sheet' : 'overlay-drawer'} labelledBy={titleId} onClose={onClose}>
      <div className={`flex flex-col ${phone ? 'max-h-[calc(92dvh-var(--keyboard,0px))]' : 'h-full'}`}>
        <header className="flex items-center gap-2 py-3 pr-3 pl-6">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-lg font-semibold">
            {title}
          </h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </header>
        <div className="scroll min-h-0 flex-1 px-6 pt-1 pb-6">{children}</div>
        {actions && <footer className="flex justify-end gap-2 border-t border-line px-6 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">{actions}</footer>}
      </div>
    </Modal>
  );
}

export function MenuPanel({ at, items, label, close }: { at: { x: number; y: number }; items: (MenuItem | '-')[]; label: string; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Kept inside the window, measured after the dialog opens and before it's painted.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const dialog = ref.current?.closest('dialog');
      if (!dialog) return;
      const { width, height } = dialog.getBoundingClientRect();
      dialog.style.left = `${Math.max(8, Math.min(at.x, innerWidth - width - 8))}px`;
      dialog.style.top = `${Math.max(8, Math.min(at.y, innerHeight - height - 8))}px`;
      dialog.style.visibility = 'visible';
      ref.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ focusVisible: false } as FocusOptions);
    });
    return () => cancelAnimationFrame(frame);
  }, [at]);

  const onKeyDown = (event: KeyboardEvent) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const current = buttons.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      buttons.at(to % buttons.length)?.focus();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      close();
    }
  };
  return (
    <Modal className="overlay-menu" label={label} onClose={close} lightDismiss onKeyDown={onKeyDown} style={{ visibility: 'hidden' }}>
      <div ref={ref} role="menu" aria-label={label}>
        {items.map((item, i) =>
          item === '-' ? (
            <hr key={i} className="mx-3 my-1.5 border-line" />
          ) : (
            <button
              key={i}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              disabled={item.disabled}
              onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
              onClick={() => {
                close();
                item.onSelect();
              }}
              className={`flex min-h-10 w-full items-center gap-3 rounded-xl px-3 text-left outline-none focus:bg-card-hover disabled:opacity-40 ${item.danger ? 'text-error' : ''}`}
            >
              {item.icon && <Icon name={item.icon} size={18} />}
              <span className="flex-1">{item.label}</span>
              {item.checked && <Icon name="check" size={18} className="text-primary" />}
              {item.hint && <span className="pl-4 text-[13px] text-on-surface-variant">{item.hint}</span>}
            </button>
          ),
        )}
      </div>
    </Modal>
  );
}

// ---------- Buttons

const STYLES = {
  plain: 'text-primary hover:bg-primary/10',
  soft: 'bg-primary-soft text-on-surface hover:opacity-90',
  filled: 'bg-primary text-on-primary hover:opacity-90',
  danger: 'bg-error text-on-error hover:opacity-90',
};

interface ButtonProps {
  kind?: keyof typeof STYLES;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  disabled?: boolean;
  type?: 'button' | 'submit';
}

export const Button = ({ kind = 'plain', onClick, children, disabled, type = 'button' }: ButtonProps) => (
  <button type={type} disabled={disabled} onClick={onClick} className={`inline-flex min-h-11 items-center gap-2 rounded-full px-5 font-semibold disabled:opacity-40 ${STYLES[kind]}`}>
    {children}
  </button>
);

interface IconButtonProps {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** For buttons that stay on, like a pen. */
  active?: boolean;
  disabled?: boolean;
  /** A shortcut, shown with the label on hover. */
  hint?: string;
  size?: number;
  className?: string;
}

export const IconButton = ({ icon, label, onClick, active, disabled, hint, size = 20, className = '' }: IconButtonProps) => (
  <button
    type="button" aria-label={label} title={hint ? `${label} (${hint})` : label} aria-pressed={active} disabled={disabled} onClick={onClick}
    className={`grid size-10 shrink-0 place-items-center rounded-full disabled:opacity-35 pointer-coarse:size-11 ${active ? 'bg-primary-soft text-primary' : 'text-on-surface-variant enabled:hover:bg-card-hover enabled:hover:text-on-surface'} ${className}`}
  >
    <Icon name={icon} size={size} />
  </button>
);
