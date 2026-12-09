import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Loader2, Lock, MapPin, Search, Tag } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getSignedPhotoUrls } from '../lib/api';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { ITEM_CATEGORIES, type PublicItem } from '../types/database';

export function ExplorePage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'found' | 'lost'>('found');
  const [dataMode, setDataMode] = useState<'live' | 'demo'>('live');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [items, setItems] = useState<PublicItem[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!isSupabaseConfigured) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const view = tab === 'found' ? 'public_found_items' : 'public_lost_items';
        const { data, error: fetchErr } = await supabase
          .from(view)
          .select('*')
          .eq('is_demo', dataMode === 'demo')
          .order('created_at', { ascending: false })
          .limit(50);

        if (fetchErr) throw fetchErr;
        const rows = (data ?? []) as PublicItem[];
        if (!active) return;
        setItems(rows);

        if (user && rows.length > 0) {
          const paths = rows.map((r) => r.image_path).filter((p): p is string => Boolean(p));
          if (paths.length > 0) {
            const urls = await getSignedPhotoUrls(paths).catch(() => ({}));
            if (active) setSignedUrls(urls);
          }
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load public items.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [tab, dataMode, user]);

  const filtered = items.filter((item) => {
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.location.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-slate-900">
            Explore <span className="text-[#7C4DFF]">Campus</span> Items
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Public views exclude all private verification clues and personal contact details.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-2xl border border-[#ECE6FB] bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('found')}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                tab === 'found'
                  ? 'bg-gradient-to-r from-[#6D4AE0] to-[#8B5CF6] text-white'
                  : 'text-slate-700'
              }`}
            >
              Found Items
            </button>
            <button
              type="button"
              onClick={() => setTab('lost')}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                tab === 'lost'
                  ? 'bg-gradient-to-r from-[#6D4AE0] to-[#8B5CF6] text-white'
                  : 'text-slate-700'
              }`}
            >
              Lost Items
            </button>
          </div>

          <div className="flex rounded-2xl border border-[#ECE6FB] bg-white p-1">
            <button
              type="button"
              onClick={() => setDataMode('live')}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                dataMode === 'live' ? 'bg-[#EDE7FF] text-[#4C1D95]' : 'text-slate-600'
              }`}
            >
              Live Reports
            </button>
            <button
              type="button"
              onClick={() => setDataMode('demo')}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                dataMode === 'demo' ? 'bg-amber-100 text-amber-900' : 'text-slate-600'
              }`}
            >
              DEMO DATA
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="recovr-card grid gap-4 p-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label htmlFor="explore-search" className="block text-xs font-semibold text-slate-700">
            Search items, brands, or campus buildings
          </label>
          <div className="relative mt-1">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="explore-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search e.g. Hydro Flask, Science Library..."
              className="w-full rounded-xl border border-[#DDD2FA] bg-white py-2 pl-9 pr-3 text-sm text-slate-900"
            />
          </div>
        </div>

        <div>
          <label htmlFor="explore-category" className="block text-xs font-semibold text-slate-700">
            Filter by category
          </label>
          <select
            id="explore-category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="all">All categories</option>
            {ITEM_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && (
        <div className="recovr-card flex items-center justify-center gap-2 p-10 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
          <span>Loading campus reports...</span>
        </div>
      )}

      {error && (
        <div role="alert" className="recovr-card border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error}
        </div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <div className="recovr-card p-10 text-center">
          <p className="font-display text-lg font-bold text-slate-900">
            No {dataMode === 'demo' ? 'DEMO DATA ' : ''}
            {tab} items match your filters
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Try switching between Live Reports and DEMO DATA, or submit a new report.
          </p>
          <Link
            to={tab === 'found' ? '/report/found' : '/report/lost'}
            className="recovr-btn-primary mt-4 inline-flex px-5 py-2.5 text-sm font-semibold"
          >
            Report {tab} item
          </Link>
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const imgUrl = item.image_path ? signedUrls[item.image_path] : undefined;
            const dateStr = item.found_at || item.lost_at || item.created_at;
            return (
              <article key={item.id} className="recovr-card flex flex-col overflow-hidden">
                <div className="relative h-48 bg-[#F8F5FF]">
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={`${item.title} uploaded photo`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-slate-600">
                      <Lock className="h-5 w-5 text-[#7C4DFF]" aria-hidden="true" />
                      <span>
                        {user
                          ? 'Photo stored in private bucket'
                          : 'Sign in to view private bucket photos'}
                      </span>
                    </div>
                  )}
                  <div className="absolute left-3 top-3 flex gap-1.5">
                    <span className="rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#4C1D95] shadow-sm">
                      {item.status}
                    </span>
                    {item.is_demo && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 shadow-sm">
                        DEMO DATA
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <h2 className="font-display text-lg font-bold text-slate-900">{item.title}</h2>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-600">{item.description}</p>

                  <div className="mt-4 space-y-1.5 text-xs text-slate-600">
                    <div className="flex items-center gap-1.5">
                      <Tag className="h-3.5 w-3.5 text-[#7C4DFF]" aria-hidden="true" />
                      <span>{item.category}</span>
                      {item.ai_analysis?.colour && (
                        <span className="text-slate-600">• {item.ai_analysis.colour}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-[#7C4DFF]" aria-hidden="true" />
                      <span>{item.location}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-[#7C4DFF]" aria-hidden="true" />
                      <span>{new Date(dateStr).toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
