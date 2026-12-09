import { Link } from 'react-router-dom';
import { Bell, Check } from 'lucide-react';
import type { NotificationRecord } from '../../types/database';

export function NotificationsCard({
  notifications,
  onMarkRead,
}: {
  notifications: NotificationRecord[];
  onMarkRead: (notifId: string) => void;
}) {
  return (
    <div className="recovr-card p-6">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900">
          <Bell className="h-5 w-5 text-[#6D4AE0]" aria-hidden="true" />
          <span>Recent Notifications</span>
        </h2>
        <span className="rounded-full bg-[#EDE7FF] px-2.5 py-0.5 text-xs font-bold text-[#4C1D95]">
          {notifications.filter((n) => !n.is_read).length} unread
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-600">
        In-app alerts persisted in Supabase (read/unread state; external push/email delivery is not configured).
      </p>

      {notifications.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">
          No notifications yet. Alerts appear here when matches, claims, or recoveries update.
        </p>
      ) : (
        <ul
          tabIndex={0}
          aria-label="Recent notifications list"
          className="mt-4 max-h-80 space-y-3 overflow-y-auto"
        >
          {notifications.map((n) => (
            <li
              key={n.id}
              className={`rounded-2xl border p-3.5 text-sm ${
                n.is_read
                  ? 'border-[#ECE6FB] bg-white'
                  : 'border-[#DDD2FA] bg-[#F8F5FF]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900">
                    {n.title}{' '}
                    {n.is_demo && (
                      <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                        DEMO DATA
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">{n.message}</p>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
                    {n.related_match_id && (
                      <Link
                        to={`/matches/${n.related_match_id}`}
                        className="text-[#5B35D5] hover:underline"
                      >
                        View Match
                      </Link>
                    )}
                    {n.related_claim_id && (
                      <Link
                        to={`/claims/${n.related_claim_id}`}
                        className="text-[#5B35D5] hover:underline"
                      >
                        Open Claim
                      </Link>
                    )}
                  </div>
                </div>
                {!n.is_read && (
                  <button
                    type="button"
                    onClick={() => onMarkRead(n.id)}
                    aria-label="Mark notification as read"
                    className="rounded-lg border border-[#DDD2FA] bg-white p-1.5 text-[#5B35D5] hover:bg-[#EDE7FF]"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
