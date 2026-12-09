import { Link } from 'react-router-dom';
import {
  Compass,
  FileSearch,
  LayoutDashboard,
  PlusCircle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export function DashboardSidebar({
  fullName,
  isAdmin,
}: {
  fullName: string;
  isAdmin: boolean;
}) {
  return (
    <aside className="recovr-card h-fit p-4" aria-label="Dashboard sidebar">
      <div className="mb-4 px-2">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-600">Workspace</p>
        <p className="mt-0.5 truncate font-display text-base font-bold text-slate-900">
          {fullName}
        </p>
      </div>

      <nav className="space-y-1.5" aria-label="Dashboard navigation">
        <Link
          to="/dashboard"
          className="flex items-center gap-2.5 rounded-btn bg-gradient-to-r from-[#5B35D5] to-[#7C4DFF] px-3.5 py-2.5 text-sm font-semibold text-white shadow-sm"
        >
          <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
          <span>Overview</span>
        </Link>
        <Link
          to="/report/lost"
          className="flex items-center gap-2.5 rounded-btn px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#F8F5FF]"
        >
          <PlusCircle className="h-4 w-4 text-[#6D4AE0]" aria-hidden="true" />
          <span>Report Lost Item</span>
        </Link>
        <Link
          to="/report/found"
          className="flex items-center gap-2.5 rounded-btn px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#F8F5FF]"
        >
          <Sparkles className="h-4 w-4 text-[#6D4AE0]" aria-hidden="true" />
          <span>Report Found Item</span>
        </Link>
        <Link
          to="/explore"
          className="flex items-center gap-2.5 rounded-btn px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#F8F5FF]"
        >
          <Compass className="h-4 w-4 text-[#6D4AE0]" aria-hidden="true" />
          <span>Explore Campus</span>
        </Link>
        <Link
          to="/matches"
          className="flex items-center gap-2.5 rounded-btn px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#F8F5FF]"
        >
          <FileSearch className="h-4 w-4 text-[#6D4AE0]" aria-hidden="true" />
          <span>Potential Matches</span>
        </Link>
        {isAdmin && (
          <Link
            to="/admin"
            className="flex items-center gap-2.5 rounded-btn px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#F8F5FF]"
          >
            <ShieldCheck className="h-4 w-4 text-[#6D4AE0]" aria-hidden="true" />
            <span>Admin Console</span>
          </Link>
        )}
      </nav>
    </aside>
  );
}
