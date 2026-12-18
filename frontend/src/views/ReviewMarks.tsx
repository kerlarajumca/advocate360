import { useRef, useState, type PointerEvent } from 'react';

export type MarkKind = 'circle' | 'highlight';
export const penColors = { red: '#d22639', blue: '#205dcc', green: '#13864b', purple: '#772ab4', yellow: '#ffd900' } as const;
export type PenColor = keyof typeof penColors;
export function markColor(mark: { color?: PenColor; kind: MarkKind }) {
  return penColors[mark.color ?? (mark.kind === 'highlight' ? 'yellow' : 'red')];
}
export type ReviewMark = {
  id: string;
  page: number;
  kind: MarkKind;
  color?: PenColor;
  x: number;
  y: number;
  width: number;
  height: number;
  note: string;
  resolved: boolean;
};

type Point = { x: number; y: number };

function point(event: PointerEvent<SVGSVGElement>): Point {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
    y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
  };
}

export function ReviewMarks({ page, marks, tool, color, onDraw, onSelect }: {
  page: number;
  marks: ReviewMark[];
  tool: MarkKind | null;
  color: PenColor;
  onDraw: (mark: ReviewMark) => void;
  onSelect: (id: string) => void;
}) {
  const start = useRef<{ point: Point; pointer: number; kind: MarkKind } | null>(null);
  const [draft, setDraft] = useState<ReviewMark | null>(null);

  function shape(event: PointerEvent<SVGSVGElement>, origin: NonNullable<typeof start.current>): ReviewMark {
    const end = point(event);
    return {
      id: '', page, kind: origin.kind, color,
      x: Math.min(origin.point.x, end.x), y: Math.min(origin.point.y, end.y),
      width: Math.abs(origin.point.x - end.x), height: Math.abs(origin.point.y - end.y),
      note: '', resolved: false,
    };
  }

  function finish(event: PointerEvent<SVGSVGElement>, commit: boolean) {
    if (start.current?.pointer !== event.pointerId) return;
    const mark = shape(event, start.current);
    start.current = null;
    setDraft(null);
    if (commit && mark.width >= 0.005 && mark.height >= 0.005) {
      onDraw({ ...mark, id: crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2) });
    }
  }

  return <svg className={tool ? 'review-marks drawing' : 'review-marks'} aria-hidden="true"
    viewBox="0 0 1000 1000" preserveAspectRatio="none"
    onPointerDown={(event) => {
      if (!tool || event.button !== 0 || start.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { point: point(event), pointer: event.pointerId, kind: tool };
    }}
    onPointerMove={(event) => {
      if (start.current?.pointer === event.pointerId) setDraft(shape(event, start.current));
    }}
    onPointerUp={(event) => finish(event, true)}
    onPointerCancel={(event) => finish(event, false)}
    onLostPointerCapture={(event) => finish(event, false)}>
    {[...marks.filter((mark) => mark.page === page), ...(draft ? [draft] : [])].map((mark) => {
      const { id, x, y, width, height, resolved, kind } = mark;
      const style = { opacity: resolved ? 0.3 : 1 };
      const select = !tool && id ? () => onSelect(id) : undefined;
      return kind === 'circle'
        ? <ellipse key={id} cx={(x + width / 2) * 1000} cy={(y + height / 2) * 1000}
          rx={width * 500} ry={height * 500} fill="none" stroke={markColor(mark)} strokeWidth="3" vectorEffect="non-scaling-stroke" style={style}
          className={select ? 'review-mark-target' : undefined} onClick={select} />
        : <rect key={id} x={x * 1000} y={y * 1000} width={width * 1000} height={height * 1000}
          fill={markColor(mark)} fillOpacity="0.38" style={style} className={select ? 'review-mark-target' : undefined} onClick={select} />;
    })}
  </svg>;
}
