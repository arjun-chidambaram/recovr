import { Mail, MapPin } from 'lucide-react';
import type { RecoveryRecord } from '../../types/database';

export interface ContactDetails {
  claimant_name: string;
  claimant_email: string;
  finder_name: string;
  finder_email: string;
}

export function RecoveryHandoffPanel({
  claimStatus,
  recovery,
  contact,
  canCoordinate,
  handoffLocation,
  handoffNotes,
  submitting,
  onLocationChange,
  onNotesChange,
  onUpdateRecovery,
}: {
  claimStatus: string;
  recovery: RecoveryRecord | null;
  contact: ContactDetails | null;
  canCoordinate: boolean;
  handoffLocation: string;
  handoffNotes: string;
  submitting: boolean;
  onLocationChange: (val: string) => void;
  onNotesChange: (val: string) => void;
  onUpdateRecovery: (status: 'handoff_scheduled' | 'successfully_returned') => void;
}) {
  return (
    <div className="recovr-card p-6 sm:p-8 space-y-5">
      <div>
        <h2 className="font-display text-lg font-bold text-slate-900">
          Unlocked Handoff Contact Details
        </h2>
        {contact ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF] p-4 text-sm">
              <span className="text-xs font-bold uppercase text-[#5B35D5]">Owner (Claimant)</span>
              <p className="mt-1 font-semibold text-slate-900">{contact.claimant_name}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-700">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                {contact.claimant_email}
              </p>
            </div>
            <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF] p-4 text-sm">
              <span className="text-xs font-bold uppercase text-[#5B35D5]">Finder</span>
              <p className="mt-1 font-semibold text-slate-900">{contact.finder_name}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-700">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                {contact.finder_email}
              </p>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-600">Loading approved contact details...</p>
        )}
      </div>

      <div className="border-t border-[#ECE6FB] pt-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold text-slate-900">
            Recovery Coordinator Handoff
          </h3>
          <span className="rounded-full bg-[#EDE7FF] px-3 py-1 text-xs font-bold text-[#4C1D95]">
            Status: {recovery?.status || 'awaiting_handoff'}
          </span>
        </div>

        {canCoordinate && claimStatus !== 'returned' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="handoff-loc"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Campus Handoff Location
                </label>
                <div className="relative mt-1">
                  <MapPin
                    className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500"
                    aria-hidden="true"
                  />
                  <input
                    id="handoff-loc"
                    type="text"
                    value={handoffLocation}
                    onChange={(e) => onLocationChange(e.target.value)}
                    className="w-full rounded-xl border border-[#DDD2FA] bg-white py-2 pl-9 pr-3 text-sm text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="handoff-notes"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Coordination Notes
                </label>
                <input
                  id="handoff-notes"
                  type="text"
                  value={handoffNotes}
                  onChange={(e) => onNotesChange(e.target.value)}
                  placeholder="e.g. Meet at 3:00 PM by Security Desk"
                  className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => onUpdateRecovery('handoff_scheduled')}
                className="recovr-btn-secondary px-4 py-2 text-xs font-semibold"
              >
                Schedule Handoff
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => onUpdateRecovery('successfully_returned')}
                className="recovr-btn-primary px-5 py-2 text-xs font-semibold"
              >
                Mark Successfully Returned
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
