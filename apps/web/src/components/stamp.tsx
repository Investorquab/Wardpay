/** The verdict, as a rubber stamp on the invoice. */
export function Stamp({
  tone,
  children,
  detail,
  fresh = false,
  size = 'md',
}: {
  tone: 'approve' | 'refuse' | 'wait';
  children: React.ReactNode;
  detail?: React.ReactNode;
  fresh?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const text = size === 'lg' ? 'text-4xl sm:text-5xl' : size === 'sm' ? 'text-xs' : 'text-xl';
  return (
    <span className={`stamp ${text}`} data-tone={tone} data-fresh={fresh}>
      <span>{children}</span>
      {detail ? <small>{detail}</small> : null}
    </span>
  );
}
