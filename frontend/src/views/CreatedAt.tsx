const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export function CreatedAt({ value }: { value?: string }) {
  if (!value) return <>—</>;
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}
