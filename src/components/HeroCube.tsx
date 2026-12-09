import { KeyRound, Laptop, ShieldCheck, Sparkles, Tag } from 'lucide-react';

export function HeroCube() {
  return (
    <div className="relative flex min-h-[340px] items-center justify-center py-8" aria-hidden="true">
      {/* Glowing lavender platform */}
      <div
        className="absolute bottom-6 h-24 w-72 rounded-full opacity-80 blur-2xl"
        style={{
          background:
            'radial-gradient(circle, rgba(124,77,255,0.42) 0%, rgba(167,139,250,0.22) 55%, transparent 80%)',
        }}
      />
      <div className="absolute bottom-10 h-10 w-64 rounded-[100%] border border-violetBrand-500/20 bg-gradient-to-r from-lavender-100/90 via-white/90 to-lavender-100/90 shadow-glow" />

      {/* Floating detective badges */}
      <div className="float-chip-1 absolute left-2 top-6 z-20 flex items-center gap-2 rounded-2xl border border-[#ECE6FB] bg-white/95 px-3.5 py-2 shadow-card sm:left-6">
        <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#EDE7FF] text-[#6D4AE0]">
          <Sparkles className="h-4 w-4" />
        </div>
        <div className="text-xs">
          <div className="font-semibold text-slate-900">Gemini Vision</div>
          <div className="text-slate-600">Attributes extracted</div>
        </div>
      </div>

      <div className="float-chip-2 absolute right-2 top-16 z-20 flex items-center gap-2 rounded-2xl border border-[#ECE6FB] bg-white/95 px-3.5 py-2 shadow-card sm:right-4">
        <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
          <ShieldCheck className="h-4 w-4" />
        </div>
        <div className="text-xs">
          <div className="font-semibold text-slate-900">Private Clues</div>
          <div className="text-slate-600">3/3 verified</div>
        </div>
      </div>

      <div className="float-chip-1 absolute bottom-16 left-4 z-20 flex items-center gap-1.5 rounded-xl border border-[#ECE6FB] bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm sm:left-10">
        <KeyRound className="h-3.5 w-3.5 text-[#7C4DFF]" />
        <span>Campus Keys</span>
      </div>

      <div className="float-chip-2 absolute bottom-20 right-4 z-20 flex items-center gap-1.5 rounded-xl border border-[#ECE6FB] bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm sm:right-10">
        <Tag className="h-3.5 w-3.5 text-[#7C4DFF]" />
        <span>92% Match Score</span>
      </div>

      {/* 3D Glass Cube holding the lost item */}
      <div className="cube-scene relative z-10">
        <div className="cube-3d">
          <div className="cube-face cube-face-back" />
          <div className="cube-face cube-face-left" />
          <div className="cube-face cube-face-right" />
          <div className="cube-face cube-face-top" />
          <div className="cube-face cube-face-bottom" />
          {/* Item suspended inside the cube */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6D4AE0] to-[#8B5CF6] text-white shadow-glow">
              <Laptop className="h-10 w-10" />
            </div>
          </div>
          <div className="cube-face cube-face-front" />
        </div>
      </div>
    </div>
  );
}
