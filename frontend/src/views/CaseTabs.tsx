import { useId, useRef, useState, type ReactNode } from 'react';

type Tab = { id: string; label: string; content: ReactNode };

export function CaseTabs({ tabs, active, onChange, label = 'Case sections' }: {
  tabs: Tab[]; active: string; onChange: (id: string) => void; label?: string;
}) {
  const prefix = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const [visited, setVisited] = useState(() => new Set([active]));

  function select(id: string) {
    setVisited((current) => current.has(id) ? current : new Set([...current, id]));
    onChange(id);
  }

  return <div className="case-tabs">
    <div className="case-tab-list" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => <button key={tab.id} type="button" role="tab" id={prefix + '-tab-' + tab.id}
        aria-selected={active === tab.id} aria-controls={prefix + '-panel-' + tab.id} tabIndex={active === tab.id ? 0 : -1}
        ref={(button) => { buttons.current[index] = button; }}
        onClick={() => select(tab.id)} onKeyDown={(event) => {
          const target = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
            Home: 0, End: tabs.length - 1 }[event.key];
          if (target === undefined) return;
          event.preventDefault();
          select(tabs[target].id);
          buttons.current[target]?.focus();
        }}>{tab.label}</button>)}
    </div>
    {tabs.map((tab) => <section key={tab.id} className="case-tab-panel" role="tabpanel" id={prefix + '-panel-' + tab.id}
      aria-labelledby={prefix + '-tab-' + tab.id} hidden={active !== tab.id} tabIndex={0}>
      {(active === tab.id || visited.has(tab.id)) && tab.content}
    </section>)}
  </div>;
}
