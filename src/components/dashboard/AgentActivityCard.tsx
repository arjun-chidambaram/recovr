import { Activity } from 'lucide-react';

export interface AgentLogRow {
  id: string;
  agent_name: string;
  action: string;
  status: string;
  case_trace_id?: string | null;
  duration_ms: number | null;
  error_message: string | null;
  is_demo: boolean;
  created_at: string;
}

export function AgentActivityCard({
  agentLogs,
  isDemo,
}: {
  agentLogs: AgentLogRow[];
  isDemo: boolean;
}) {
  return (
    <div className="recovr-card p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900">
        <Activity className="h-5 w-5 text-[#6D4AE0]" aria-hidden="true" />
        <span>Agent Activity Log</span>
      </h2>
      {agentLogs.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">
          No agent executions recorded yet for {isDemo ? 'DEMO DATA' : 'live'} reports.
        </p>
      ) : (
        <ul
          tabIndex={0}
          aria-label="Agent activity entries"
          className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs"
        >
          {agentLogs.map((log) => (
            <li
              key={log.id}
              className="rounded-xl border border-[#ECE6FB] bg-white px-3.5 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  {log.agent_name} • {log.action}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    log.status === 'succeeded' || log.status === 'cached'
                      ? 'bg-emerald-50 text-emerald-800'
                      : log.status === 'failed'
                      ? 'bg-rose-50 text-rose-800'
                      : 'bg-[#EDE7FF] text-[#4C1D95]'
                  }`}
                >
                  {log.status}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-slate-600">
                <span>{new Date(log.created_at).toLocaleTimeString()}</span>
                {log.duration_ms !== null && <span>• {log.duration_ms} ms</span>}
                {log.case_trace_id && (
                  <span className="rounded bg-[#F8F5FF] px-1.5 py-0.5 font-mono text-[10px] text-[#4C1D95]">
                    trace:{log.case_trace_id.slice(0, 8)}
                  </span>
                )}
                {log.error_message && <span>• {log.error_message.slice(0, 80)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
