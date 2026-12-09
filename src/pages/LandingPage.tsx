import { Link } from 'react-router-dom';
import { Building2, Compass, PlusCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { HeroCube } from '../components/HeroCube';

export function LandingPage() {
  return (
    <div className="space-y-12">
      {/* Hero Section */}
      <section className="recovr-card overflow-hidden p-6 sm:p-10 lg:p-12">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#ECE6FB] bg-[#F8F5FF] px-3.5 py-1 text-xs font-semibold text-[#6D4AE0]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Recovr — The Lost &amp; Found Detective</span>
            </div>
            <h1 className="mt-4 font-display text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
              Recover lost campus items with{' '}
              <span className="text-[#7C4DFF]">detective</span> precision.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600">
              Four specialized AI &amp; deterministic agents work together—analyzing item photos
              with Gemini Vision, scoring matches across time and campus location, and verifying
              ownership through private clues before revealing any contact details.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                to="/report/lost"
                className="recovr-btn-primary inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold"
              >
                <PlusCircle className="h-4 w-4" aria-hidden="true" />
                Report lost item
              </Link>
              <Link
                to="/explore"
                className="recovr-btn-secondary inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                Explore found items
              </Link>
            </div>
          </div>

          <HeroCube />
        </div>
      </section>

      {/* Three Trust Points */}
      <section aria-label="Platform capabilities" className="grid gap-6 md:grid-cols-3">
        <div className="recovr-card p-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EDE7FF] text-[#6D4AE0]">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-lg font-bold text-slate-900">
            AI-powered matching
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Vision Detective extracts structured attributes from photographs, then our deterministic
            Matching Detective scores category, visual traits, description, location, and time.
          </p>
        </div>

        <div className="recovr-card p-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EDE7FF] text-[#6D4AE0]">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-lg font-bold text-slate-900">
            Secure verification
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Private clues live in an RLS-protected table that AI never sees. Contact details unlock
            only after deterministic server-side ownership checks pass.
          </p>
        </div>

        <div className="recovr-card p-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EDE7FF] text-[#6D4AE0]">
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-lg font-bold text-slate-900">
            Campus wide
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Track reports from libraries, labs, dining halls, and dorms with instant match alerts,
            admin escalation for partial scores, and coordinated handoff status.
          </p>
        </div>
      </section>
    </div>
  );
}
