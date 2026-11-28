/** A short numbered "how this page works" strip. Only for real sequences. */
export function Steps({ items, label }: { items: Array<[string, string]>; label: string }) {
  return (
    <ol aria-label={label} className="mb-6 grid gap-3 sm:grid-cols-3">
      {items.map(([title, body], i) => (
        <li key={title} className="flex gap-3 rounded border border-rule bg-sheet/60 p-3">
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full border border-ink text-sm font-bold"
          >
            {i + 1}
          </span>
          <span className="text-sm leading-snug">
            <span className="block font-semibold">{title}</span>
            <span className="text-ink-soft">{body}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
