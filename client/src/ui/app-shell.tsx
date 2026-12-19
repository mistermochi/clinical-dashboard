import type { ReactNode } from "react";

/**
 * Obsidian-style shell (redesign Phase 1).
 * Desktop/tablet: 44px icon ribbon, collapsible left sidebar, one main
 * pane (exactly one note open at a time — no note tabs), collapsible
 * right sidebar, 24px status bar. Phone: top bar with a hamburger that
 * opens the left drawer (global nav + current panel), full-page
 * content, and no bottom bar. The same nav items drive the ribbon and
 * the phone drawer.
 */

export interface NavItem {
  id: string;
  label: string;
  /** Compact label for the phone drawer grid, when label is long. */
  shortLabel?: string;
  icon: ReactNode;
  badge?: number;
  ariaLabel?: string;
  current?: boolean;
  expanded?: boolean;
  trailing?: ReactNode;
  onClick: () => void;
}

export function AppShell({
  ribbon,
  header,
  alerts,
  statusbar,
  overlay,
  children,
  className,
}: {
  ribbon: ReactNode;
  header: ReactNode;
  /** Shell-level notice/error strip: visible in every mode and
   *  viewport, unlike pane content a phone layout may hide. */
  alerts?: ReactNode;
  statusbar?: ReactNode;
  overlay?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`app-shell${className ? ` ${className}` : ""}`}>
      {ribbon}
      <div className="app-column">
        {header}
        {alerts}
        <div className="workbench">{children}</div>
        {statusbar}
      </div>
      {overlay}
    </div>
  );
}

/** 44px activity ribbon; hidden on phone, where the same items live
 *  in the hamburger drawer. Clicking the active mode collapses/
 *  expands the left panel (App wires that into onClick). Settings +
 *  Add pin to the foot/top. */
export function AppRibbon({
  items,
  addItem,
  settingsItem,
}: {
  items: NavItem[];
  addItem?: NavItem;
  settingsItem?: NavItem;
}) {
  const button = (item: NavItem) => (
    <button
      key={item.id}
      type="button"
      className={`ribbon-btn${item.current ? " is-active" : ""}`}
      aria-current={item.current ? "page" : undefined}
      aria-label={item.ariaLabel ?? item.label}
      aria-expanded={item.expanded}
      title={item.label}
      onClick={item.onClick}
    >
      {item.icon}
      {item.badge !== undefined && item.badge > 0 && (
        <span className="ribbon-badge" aria-hidden="true">
          {item.badge}
        </span>
      )}
    </button>
  );
  return (
    <aside className="app-ribbon">
      <nav className="ribbon-nav" aria-label="Main">
        {items.map(button)}
        {addItem && button(addItem)}
      </nav>
      <div className="ribbon-spacer" />
      {settingsItem && (
        <nav className="ribbon-nav" aria-label="Settings">
          {button(settingsItem)}
        </nav>
      )}
    </aside>
  );
}

/** 24px status bar: vault, branch, pending, basket, sync, word count.
 *  Replaces the old floating status pill. Desktop/tablet only; on
 *  phone the same state folds into the top bar. */
export function AppStatusBar({ children }: { children: ReactNode }) {
  return (
    <footer className="status-bar" aria-label="Status">
      {children}
    </footer>
  );
}


/** Phone drawer navigation: the ribbon's items as a compact grid at
 *  the top of the left drawer, above the current panel. CSS shows it
 *  only while the phone drawer is open; there is no bottom bar. */
export function AppDrawerNav({
  items,
  onItem,
}: {
  items: NavItem[];
  onItem: (item: NavItem) => void;
}) {
  return (
    <nav className="drawer-nav" aria-label="Main">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`drawer-nav-btn${item.current ? " is-active" : ""}`}
          aria-current={item.current ? "page" : undefined}
          aria-label={item.ariaLabel ?? item.label}
          onClick={() => onItem(item)}
        >
          {item.icon}
          <span>{item.shortLabel ?? item.label}</span>
          {item.badge !== undefined && item.badge > 0 && (
            <span className="drawer-nav-badge" aria-hidden="true">
              {item.badge}
            </span>
          )}
        </button>
      ))}
    </nav>
  );
}
