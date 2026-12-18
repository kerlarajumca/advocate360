import { useEffect, useState } from 'react';

const storageKey = 'advocate360-page-zoom';
const levels = [75, 90, 100, 110, 125, 150];

function savedZoom() {
  try {
    const value = Number(localStorage.getItem(storageKey));
    return levels.includes(value) ? value : 100;
  } catch {
    return 100;
  }
}

export function PageZoom() {
  const [zoom, setZoom] = useState(savedZoom);
  useEffect(() => {
    document.documentElement.style.setProperty('--app-zoom', String(zoom / 100));
    try { localStorage.setItem(storageKey, String(zoom)); } catch {}
  }, [zoom]);
  const index = levels.indexOf(zoom);
  return <div className="page-zoom" role="group" aria-label="Page zoom">
    <button type="button" aria-label="Zoom out" disabled={index === 0} onClick={() => setZoom(levels[index - 1])}>−</button>
    <select aria-label="Zoom level" value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
      {levels.map((value) => <option key={value} value={value}>{value}%</option>)}
    </select>
    <button type="button" aria-label="Zoom in" disabled={index === levels.length - 1} onClick={() => setZoom(levels[index + 1])}>+</button>
  </div>;
}
