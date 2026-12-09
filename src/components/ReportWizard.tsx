import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { processReport, type ProcessReportResponse } from '../lib/api';
import { prepareUploadImage, type PreparedImage } from '../lib/imageUtils';
import { supabase } from '../lib/supabase';
import {
  CAMPUSES,
  CAMPUS_BUILDINGS,
  CLUE_CATEGORIES,
  ITEM_CATEGORIES,
  type ClueCategory,
} from '../types/database';

interface ClueDraft {
  category: ClueCategory;
  prompt_hint: string;
  answer: string;
}

const DEFAULT_CLUES: ClueDraft[] = [
  { category: 'sticker_or_mark', prompt_hint: '', answer: '' },
  { category: 'case_or_accessory', prompt_hint: '', answer: '' },
  { category: 'damage_or_wear', prompt_hint: '', answer: '' },
];

export function ReportWizard({ reportType }: { reportType: 'lost' | 'found' }) {
  const { user } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const hasNavigatedStepRef = useRef(false);

  useEffect(() => {
    if (!hasNavigatedStepRef.current) {
      hasNavigatedStepRef.current = true;
      return;
    }
    stepHeadingRef.current?.focus();
  }, [step]);

  // Step 1
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('bottles');
  const [description, setDescription] = useState('');
  const [preparedImage, setPreparedImage] = useState<PreparedImage | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  // Step 2
  const [campusId, setCampusId] = useState('main-campus');
  const [location, setLocation] = useState('');
  const [eventAt, setEventAt] = useState(() => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  });

  // Step 3
  const [clues, setClues] = useState<ClueDraft[]>(DEFAULT_CLUES);

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [retryingAi, setRetryingAi] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  const [pipelineResult, setPipelineResult] = useState<ProcessReportResponse | null>(null);

  const isLost = reportType === 'lost';
  const headingWord = isLost ? 'Lost' : 'Found';

  if (!user) {
    return (
      <div className="recovr-card mx-auto max-w-xl p-8 text-center">
        <Lock className="mx-auto mb-3 h-10 w-10 text-[#6D4AE0]" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Sign in to report a {reportType} item
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Your report, private verification clues, and uploaded photos are protected per account.
        </p>
        <Link
          to="/auth"
          className="recovr-btn-primary mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
        >
          Go to Sign in
        </Link>
      </div>
    );
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImageError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareUploadImage(file);
      setPreparedImage(prepared);
    } catch (err) {
      setPreparedImage(null);
      setImageError(err instanceof Error ? err.message : 'Invalid image file.');
    }
  };

  const validateStep1 = (): string | null => {
    if (title.trim().length < 3) return 'Please enter an item title (at least 3 characters).';
    if (description.trim().length < 8) return 'Please add a short description (at least 8 characters).';
    if (!preparedImage) return 'Please upload a clear photograph (JPEG, PNG, or WebP, max 5 MB).';
    return null;
  };

  const validateStep2 = (): string | null => {
    if (location.trim().length < 2) return 'Please specify the campus location.';
    if (!eventAt) return 'Please provide the date and time.';
    return null;
  };

  const validateStep3 = (): string | null => {
    for (let i = 0; i < 3; i++) {
      if (clues[i].answer.trim().length < 2) {
        return `Please enter a secret verification answer for Clue #${i + 1}.`;
      }
    }
    return null;
  };

  const handleNext = () => {
    setSubmitError(null);
    if (step === 1) {
      const err = validateStep1();
      if (err) return setSubmitError(err);
      setStep(2);
    } else if (step === 2) {
      const err = validateStep2();
      if (err) return setSubmitError(err);
      setStep(3);
    }
  };

  const handleClueChange = (idx: number, field: keyof ClueDraft, value: string) => {
    setClues((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, [field]: value } : c))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const err1 = validateStep1();
    const err2 = validateStep2();
    const err3 = validateStep3();
    if (err1 || err2 || err3) {
      setSubmitError(err1 || err2 || err3);
      return;
    }

    setSubmitting(true);
    try {
      let itemId = createdItemId;

      if (!itemId) {
        const ext = preparedImage!.file.name.split('.').pop() || 'jpg';
        const storagePath = `${user.id}/${crypto.randomUUID()}.${ext}`;

        const { error: uploadErr } = await supabase.storage
          .from('item-photos')
          .upload(storagePath, preparedImage!.file, {
            contentType: preparedImage!.mimeType,
            upsert: false,
          });

        if (uploadErr) {
          throw new Error(`Photo upload failed: ${uploadErr.message}`);
        }

        const table = isLost ? 'lost_items' : 'found_items';
        const timeCol = isLost ? 'lost_at' : 'found_at';

        const { data: insertedItem, error: insertErr } = await supabase
          .from(table)
          .insert({
            user_id: user.id,
            campus_id: campusId,
            title: title.trim(),
            description: description.trim(),
            category,
            location: location.trim(),
            [timeCol]: new Date(eventAt).toISOString(),
            image_path: storagePath,
            is_demo: false,
          })
          .select('id')
          .single();

        if (insertErr || !insertedItem) {
          throw new Error(`Failed to save report: ${insertErr?.message}`);
        }

        itemId = insertedItem.id as string;
        setCreatedItemId(itemId);

        const { error: privErr } = await supabase.from('item_private_details').insert({
          item_type: reportType,
          lost_item_id: isLost ? itemId : null,
          found_item_id: isLost ? null : itemId,
          owner_user_id: user.id,
          clues: clues.map((c) => ({
            category: c.category,
            prompt_hint: c.prompt_hint.trim() || undefined,
            answer: c.answer.trim(),
          })),
          is_demo: false,
        });

        if (privErr) {
          throw new Error(`Failed to save private verification clues: ${privErr.message}`);
        }
      }

      try {
        const result = await processReport(reportType, itemId);
        setPipelineResult(result);
      } catch (edgeErr) {
        const edgeMsg =
          edgeErr instanceof Error
            ? edgeErr.message
            : 'Vision Detective is temporarily unavailable.';
        setPipelineResult({
          aiPending: true,
          aiError: edgeMsg,
          aiErrorCode: 'AI_UNAVAILABLE',
          aiNextStep:
            'Your report and private verification clues are safely saved. Click "Retry AI Analysis" below or retry later from your Dashboard.',
          vision: null,
          matches: [],
          steps: [
            'Report and private clues saved to Supabase database.',
            'Vision Detective did not complete; report marked AI Analysis Pending without fabricated attributes.',
          ],
        });
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to submit report and run Vision Detective.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryAi = async () => {
    if (!createdItemId || retryingAi) return;
    setRetryingAi(true);
    try {
      const result = await processReport(reportType, createdItemId);
      setPipelineResult(result);
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Vision Detective retry failed. Please try again shortly.';
      setPipelineResult((prev) =>
        prev
          ? {
              ...prev,
              aiPending: true,
              aiError: errMsg,
              aiNextStep:
                'Your report remains saved. Try again in a few moments or retry later from your Dashboard.',
            }
          : null
      );
    } finally {
      setRetryingAi(false);
    }
  };

  if (pipelineResult) {
    const vision = pipelineResult.vision;
    const analysis = vision?.analysis ?? null;
    const isAiPending = Boolean(pipelineResult.aiPending || !vision || !analysis);
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="recovr-card p-6 sm:p-8" aria-live="polite">
          <div className="flex items-start gap-3">
            {isAiPending ? (
              <Clock className="mt-1 h-7 w-7 shrink-0 text-amber-600" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-1 h-7 w-7 shrink-0 text-emerald-600" aria-hidden="true" />
            )}
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {isAiPending
                  ? `${headingWord} Report Saved (AI Analysis Pending)`
                  : `${headingWord} Report Analyzed & Saved`}
              </h1>
              {vision ? (
                <p className="mt-1 text-sm text-slate-600">
                  Vision Detective analyzed your photo with{' '}
                  <code className="rounded bg-[#F8F5FF] px-1.5 py-0.5 text-xs font-semibold text-[#6D4AE0]">
                    {vision.modelName}
                  </code>{' '}
                  {vision.cached ? '(from SHA-256 cache)' : '(live call)'}.
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-600">
                  Your report and private verification clues have been saved without waiting for Gemini AI.
                </p>
              )}
            </div>
          </div>

          {isAiPending && (
            <div
              role="alert"
              className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    AI Analysis Pending
                    {pipelineResult.aiErrorCode ? ` (${pipelineResult.aiErrorCode})` : ''}
                  </p>
                  <p className="mt-0.5 text-amber-900">
                    {pipelineResult.aiError || 'Gemini Vision is currently unavailable.'}
                  </p>
                  {pipelineResult.aiNextStep && (
                    <p className="mt-1 text-xs text-amber-800">{pipelineResult.aiNextStep}</p>
                  )}
                </div>
              </div>
              {createdItemId && (
                <button
                  type="button"
                  onClick={handleRetryAi}
                  disabled={retryingAi}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-btn bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {retryingAi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {retryingAi ? 'Retrying AI Analysis...' : 'Retry AI Analysis'}
                </button>
              )}
            </div>
          )}

          {analysis?.needs_clearer_photo && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
              <div>
                <p className="font-semibold">Low photo confidence ({Math.round(analysis.confidence * 100)}%)</p>
                <p>{analysis.warning || 'Please upload a clearer photo if matching results are incomplete.'}</p>
              </div>
            </div>
          )}

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/60 p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Extracted Visual Attributes
              </h2>
              {analysis ? (
                <>
                  <dl className="mt-3 space-y-1.5 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Category</dt>
                      <dd className="font-semibold text-slate-900">{analysis.category}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Colour</dt>
                      <dd className="font-semibold text-slate-900">
                        {analysis.colour}
                        {analysis.secondary_colour ? ` / ${analysis.secondary_colour}` : ''}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Shape</dt>
                      <dd className="font-semibold text-slate-900">{analysis.shape}</dd>
                    </div>
                    {analysis.material && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">Material</dt>
                        <dd className="font-semibold text-slate-900">{analysis.material}</dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Brand</dt>
                      <dd className="font-semibold text-slate-900">{analysis.brand || 'Not legible'}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Vision Confidence</dt>
                      <dd className="font-semibold text-[#6D4AE0]">
                        {Math.round(analysis.confidence * 100)}%
                      </dd>
                    </div>
                  </dl>
                  {analysis.distinguishing_features.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {analysis.distinguishing_features.map((feat, i) => (
                        <span
                          key={i}
                          className="rounded-full border border-[#DDD2FA] bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700"
                        >
                          {feat}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-3 text-sm text-slate-600">
                  AI visual extraction is pending. No visual attributes have been fabricated — use
                  &ldquo;Retry AI Analysis&rdquo; above or from your Dashboard once Gemini Vision recovers.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-[#ECE6FB] bg-white p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Agent Orchestration Trace
              </h2>
              {pipelineResult.traceId && (
                <p className="mt-1 font-mono text-[11px] text-slate-500">
                  Trace ID: {pipelineResult.traceId}
                </p>
              )}
              <ul className="mt-3 space-y-2 text-sm text-slate-700">
                {pipelineResult.steps.map((s, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#7C4DFF]" aria-hidden="true" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-6 rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/40 p-4">
            <h2 className="font-display text-base font-bold text-slate-900">
              Potential Matches Found: {pipelineResult.matches.length}
            </h2>
            {pipelineResult.matches.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600">
                No counterpart reports scored 50 or above yet. Recovery Coordinator will notify you
                automatically as soon as a matching item is reported.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {pipelineResult.matches.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECE6FB] bg-white px-4 py-3"
                  >
                    <div>
                      <span className="text-sm font-semibold text-slate-900">
                        Match Score: {Math.round(m.score)}/100
                      </span>
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                          m.confidence_label === 'high'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-violet-50 text-[#6D4AE0]'
                        }`}
                      >
                        {m.confidence_label === 'high' ? 'High (75+)' : 'Medium (50–74)'}
                      </span>
                    </div>
                    <Link
                      to={`/matches/${m.id}`}
                      className="recovr-btn-primary px-4 py-1.5 text-xs font-semibold"
                    >
                      Inspect Match
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link to="/matches" className="recovr-btn-primary px-5 py-2.5 text-sm font-semibold">
              View All Matches
            </Link>
            <Link to="/dashboard" className="recovr-btn-secondary px-5 py-2.5 text-sm font-semibold">
              Go to Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6">
        <h1 className="font-display text-3xl font-extrabold text-slate-900">
          Report <span className="text-[#7C4DFF]">{headingWord}</span> Item
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {isLost
            ? 'Upload a photo and 3 private clues so our detectives can match and verify ownership.'
            : 'Upload a photo and 3 hidden details only the true owner will know.'}
        </p>
      </div>

      {/* 3-Step Indicator */}
      <ol aria-label="Report steps" className="mb-6 grid grid-cols-3 gap-2">
        {[
          { num: 1, label: 'Item details' },
          { num: 2, label: 'Location & time' },
          { num: 3, label: 'Verification clue' },
        ].map((item) => {
          const active = step === item.num;
          const done = step > item.num;
          return (
            <li
              key={item.num}
              className={`rounded-2xl border px-3 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
                active
                  ? 'border-[#7C4DFF] bg-gradient-to-r from-[#6D4AE0] to-[#8B5CF6] text-white'
                  : done
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-[#ECE6FB] bg-white text-slate-600'
              }`}
            >
              <span className="mr-1.5">{item.num}.</span>
              {item.label}
            </li>
          );
        })}
      </ol>

      <form onSubmit={handleSubmit} className="recovr-card p-6 sm:p-8">
        {submitError && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-5 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">Action needed</p>
              <p>{submitError}</p>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            <h2
              ref={stepHeadingRef}
              tabIndex={-1}
              className="font-display text-lg font-bold text-slate-900 focus:outline-none"
            >
              Step 1: Item details &amp; photograph
            </h2>
            <div>
              <label htmlFor="item-title" className="block text-sm font-semibold text-slate-800">
                Item Title
              </label>
              <input
                id="item-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isLost ? 'e.g. Navy Hydro Flask 32oz' : 'e.g. Blue Insulated Water Bottle'}
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="item-category" className="block text-sm font-semibold text-slate-800">
                Category
              </label>
              <select
                id="item-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              >
                {ITEM_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="item-description" className="block text-sm font-semibold text-slate-800">
                Public Description
              </label>
              <textarea
                id="item-description"
                rows={3}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe visible traits (colour, size, material). Keep secret clues for Step 3!"
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="item-photo" className="block text-sm font-semibold text-slate-800">
                Item Photograph (JPEG, PNG, or WebP, max 5 MB)
              </label>
              <div className="mt-1.5 rounded-2xl border-2 border-dashed border-[#DDD2FA] bg-[#F8F5FF]/50 p-4 text-center">
                <input
                  id="item-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="mx-auto block w-full max-w-xs text-xs text-slate-700 file:mr-3 file:rounded-xl file:border-0 file:bg-[#EDE7FF] file:px-3 file:py-2 file:text-xs file:font-semibold file:text-[#4C1D95]"
                />
                {imageError && (
                  <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
                    {imageError}
                  </p>
                )}
                {preparedImage ? (
                  <div className="mt-4 flex flex-col items-center gap-2">
                    <img
                      src={preparedImage.previewUrl}
                      alt="Preview of uploaded item photograph"
                      className="max-h-52 rounded-2xl border border-[#ECE6FB] object-contain"
                    />
                    <span className="text-xs text-slate-600">
                      Compressed to {Math.round(preparedImage.compressedBytes / 1024)} KB (from{' '}
                      {Math.round(preparedImage.originalBytes / 1024)} KB)
                    </span>
                  </div>
                ) : (
                  <div className="mt-3 flex items-center justify-center gap-1.5 text-xs text-slate-600">
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    <span>Auto-compressed to &le;1600px &amp; &lt;500 KB before private upload</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <h2
              ref={stepHeadingRef}
              tabIndex={-1}
              className="font-display text-lg font-bold text-slate-900 focus:outline-none"
            >
              Step 2: Campus location &amp; time
            </h2>

            <div>
              <label htmlFor="item-campus" className="block text-sm font-semibold text-slate-800">
                Campus Zone
              </label>
              <select
                id="item-campus"
                value={campusId}
                onChange={(e) => setCampusId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              >
                {CAMPUSES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="item-location" className="block text-sm font-semibold text-slate-800">
                Campus Location (Building or Spot)
              </label>
              <div className="relative mt-1.5">
                <MapPin
                  className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="item-location"
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Science Library 2nd Floor, Study Pod 4"
                  className="w-full rounded-xl border border-[#DDD2FA] bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick campus building presets">
                {(CAMPUS_BUILDINGS[campusId] ?? []).map((bldg) => (
                  <button
                    key={bldg}
                    type="button"
                    onClick={() => setLocation(bldg)}
                    className="rounded-full border border-[#DDD2FA] bg-[#F8F5FF] px-2.5 py-1 text-xs font-medium text-[#4C1D95] hover:bg-[#EDE7FF]"
                  >
                    {bldg}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="item-time" className="block text-sm font-semibold text-slate-800">
                Date &amp; Time {isLost ? 'Last Seen' : 'Found'}
              </label>
              <input
                id="item-time"
                type="datetime-local"
                required
                value={eventAt}
                onChange={(e) => setEventAt(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h2
              ref={stepHeadingRef}
              tabIndex={-1}
              className="font-display text-lg font-bold text-slate-900 focus:outline-none"
            >
              Step 3: Private ownership verification clues
            </h2>
            <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF] p-4 text-xs text-slate-700">
              <strong className="text-[#4C1D95]">Privacy Guarantee:</strong> These 3 clues are
              stored in an isolated table (<code className="font-mono">item_private_details</code>).
              Public listings and AI prompts never see your secret answers.
            </div>

            {clues.map((clue, idx) => (
              <fieldset
                key={idx}
                className="rounded-2xl border border-[#ECE6FB] bg-white p-4 space-y-3"
              >
                <legend className="px-1 text-xs font-bold uppercase tracking-wider text-[#6D4AE0]">
                  Private Clue #{idx + 1}
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`clue-cat-${idx}`}
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Clue Category
                    </label>
                    <select
                      id={`clue-cat-${idx}`}
                      value={clue.category}
                      onChange={(e) => handleClueChange(idx, 'category', e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      {CLUE_CATEGORIES.map((cc) => (
                        <option key={cc.value} value={cc.value}>
                          {cc.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor={`clue-hint-${idx}`}
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Optional Area Hint (safe to ask about)
                    </label>
                    <input
                      id={`clue-hint-${idx}`}
                      type="text"
                      value={clue.prompt_hint}
                      onChange={(e) => handleClueChange(idx, 'prompt_hint', e.target.value)}
                      placeholder="e.g. Back panel or inner zip"
                      className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor={`clue-ans-${idx}`}
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Secret Answer (checked deterministically on server)
                  </label>
                  <input
                    id={`clue-ans-${idx}`}
                    type="text"
                    required
                    value={clue.answer}
                    onChange={(e) => handleClueChange(idx, 'answer', e.target.value)}
                    placeholder="e.g. NASA Apollo rocket sticker"
                    className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </fieldset>
            ))}
          </div>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              className="recovr-btn-secondary inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </button>
          ) : (
            <span />
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={handleNext}
              className="recovr-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold"
            >
              Next
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="recovr-btn-primary inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Running Vision &amp; Matching Detectives...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {createdItemId ? 'Retry AI Analysis' : `Submit ${headingWord} Report`}
                </>
              )}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
