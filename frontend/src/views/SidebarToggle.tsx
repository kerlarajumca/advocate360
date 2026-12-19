import { useState } from 'react';
import { MenuIcon } from './Companies';

const storageKey = 'advocate360-sidebar';

export function useSidebar() {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(storageKey) !== 'closed'; }
    catch { return true; }
  });
  function toggle() {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem(storageKey, next ? 'open' : 'closed'); } catch {}
  }
  return { open, toggle };
}

export function SidebarToggle({ open, toggle }: ReturnType<typeof useSidebar>) {
  return <button className="company-button dashboard-sidebar-toggle" type="button" aria-controls="workspace-sidebar"
    aria-expanded={open} onClick={toggle}><MenuIcon name="menu" /> {open ? 'Hide menu' : 'Show menu'}</button>;
}
