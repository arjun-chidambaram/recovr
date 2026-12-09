export function RecoveryDonut({
  openCount,
  matchedCount,
  claimingCount,
  returnedCount,
}: {
  openCount: number;
  matchedCount: number;
  claimingCount: number;
  returnedCount: number;
}) {
  const total = Math.max(1, openCount + matchedCount + claimingCount + returnedCount);
  const segments = [
    { label: 'Open', value: openCount, color: '#DDD2FA' },
    { label: 'Matched', value: matchedCount, color: '#8B5CF6' },
    { label: 'Claiming', value: claimingCount, color: '#6D4AE0' },
    { label: 'Returned', value: returnedCount, color: '#10B981' },
  ];

  const r = 42;
  const c = 2 * Math.PI * r;
  let accumulated = 0;

  return (
    <div className="flex flex-wrap items-center gap-6">
      <div className="relative h-32 w-32">
        <svg
          viewBox="0 0 112 112"
          className="h-32 w-32 -rotate-90"
          role="img"
          aria-label="Recovery status distribution"
        >
          <circle cx="56" cy="56" r={r} fill="none" stroke="#F8F5FF" strokeWidth="14" />
          {segments.map((seg) => {
            if (seg.value === 0) return null;
            const len = (seg.value / total) * c;
            const dashArray = `${len} ${c - len}`;
            const dashOffset = -accumulated;
            accumulated += len;
            return (
              <circle
                key={seg.label}
                cx="56"
                cy="56"
                r={r}
                fill="none"
                stroke={seg.color}
                strokeWidth="14"
                strokeDasharray={dashArray}
                strokeDashoffset={dashOffset}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display text-xl font-extrabold text-slate-900">
            {openCount + matchedCount + claimingCount + returnedCount}
          </span>
          <span className="text-[10px] font-semibold uppercase text-slate-600">Items</span>
        </div>
      </div>

      <ul className="space-y-2 text-xs font-medium text-slate-700">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: s.color }}
              aria-hidden="true"
            />
            <span>{s.label}:</span>
            <strong className="text-slate-900">{s.value}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
