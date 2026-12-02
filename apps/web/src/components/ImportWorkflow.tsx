"use client";

import { Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, ExternalLink, FileCheck2, FileSearch, FileUp, FolderInput, LoaderCircle, ShieldCheck, UploadCloud, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import {
  adoptImport,
  createImportBatch,
  decideImport,
  dismissExactDuplicate,
  getImportBatch,
  importConfiguration,
  importMatches,
  listImportBatches,
  promoteImport,
  replaceImportFile,
  stageImportFile,
  validateDocumentFile,
  type ImportBatch,
  type ImportConfiguration,
  type ImportDefinition,
  type ImportItem,
  type ImportMatches,
  type ImportBatchSummary,
} from "@/lib/import-workflow";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const stages = [
  ["Select", FileUp], ["Stage", UploadCloud], ["Verify", ShieldCheck], ["Match", FileSearch],
  ["Review", FileCheck2], ["Index", FolderInput],
] as const;

type SelectedFile = { file: File; progress: number; error: string | null };
type ReviewState = { item: ImportItem; matches: ImportMatches; purpose: "decision" | "adoption"; position: number; total: number };

function itemStage(item: ImportItem): number {
  if (item.document?.status === "indexed") return 6;
  if (item.document || item.promotion) return 6;
  if (item.decision_ready) return 5;
  if (item.preflight_status === "verified") return 4;
  return 3;
}

function itemStatus(item: ImportItem): { label: string; tone: "success" | "pending" | "destructive" | "unavailable" | "info" } {
  if (item.dismissed_at) return { label: "Removed", tone: "unavailable" };
  if (item.replaced_by_import_item_public_id) return { label: "Replaced", tone: "unavailable" };
  if (item.preflight_status === "rejected") return { label: "Needs attention", tone: "destructive" };
  if (item.promotion?.status === "conflict" || item.promotion?.status === "failed") return { label: "Indexing stopped", tone: "destructive" };
  if (item.document?.status === "indexed") return { label: "Current", tone: "success" };
  if (item.document || item.promotion) return { label: "Indexing", tone: "pending" };
  if (item.decision_ready) return { label: "Reviewed", tone: "success" };
  if (item.preflight_status === "verified") return { label: "Ready for review", tone: "info" };
  return { label: "Verifying", tone: "pending" };
}

function activeImportItems(batch: ImportBatch): ImportItem[] {
  return batch.items.filter((item) => !item.replaced_by_import_item_public_id && !item.dismissed_at);
}

function batchSummary(batch: ImportBatch): ImportBatchSummary {
  if (batch.summary) return batch.summary;
  const active = activeImportItems(batch);
  const skipped = batch.items.filter((item) => item.dismissed_at && !item.replaced_by_import_item_public_id).length;
  const added = active.filter((item) => item.document?.status === "indexed").length;
  const needsAttention = active.filter((item) => item.preflight_status === "rejected" || ["conflict", "failed", "abandoned", "expired"].includes(item.promotion?.status ?? "") || item.document?.status === "failed").length;
  const waitingForReview = active.filter((item) => item.preflight_status === "verified" && !item.decision_ready && !item.promotion).length;
  const checking = active.filter((item) => item.preflight_status === "pending").length;
  const processing = Math.max(0, active.length - added - needsAttention - waitingForReview - checking);
  const state = batch.status === "resolved" || (active.length > 0 && added === active.length)
    ? "complete"
    : needsAttention ? "needs_attention" : waitingForReview ? "waiting_for_review" : checking ? "checking" : "indexing";
  const reviewed = active.filter((item) => item.preflight_status === "verified" && item.decision_ready && !item.promotion && !item.document).length;
  return { state: state === "indexing" && reviewed > 0 && reviewed === active.length ? "ready_to_finish" : state, total: active.length + skipped, added, skipped, checking, waiting_for_review: waitingForReview, reviewed, processing, needs_attention: needsAttention, previous_attempts: batch.items.length - active.length - skipped };
}

function reviewItems(batch: ImportBatch): ImportItem[] {
  return activeImportItems(batch).filter((item) => item.preflight_status === "verified" && !item.promotion && !item.document);
}

function nextDate(value: string | null): string {
  if (!value) return new Date().toISOString().slice(0, 10);
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function promotionProblem(reason: string): string {
  if (reason === "invalidated_predecessor") return "The suggested document or effective date is no longer valid. Review the match and choose a later date.";
  if (reason === "technical_exhaustion") return "Indexing could not finish after several attempts. Please try the review again.";
  return `Indexing stopped: ${reason.replaceAll("_", " ")}.`;
}

export function ImportWorkflow({ workspacePublicId, initialBatchPublicId }: Readonly<{ workspacePublicId: string; initialBatchPublicId?: string }>) {
  const [configuration, setConfiguration] = useState<ImportConfiguration | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [recentImportsOpen, setRecentImportsOpen] = useState(false);
  const reviewViewportRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const recent = await listImportBatches(workspacePublicId);
    setBatches(recent);
    if (batch) setBatch(await getImportBatch(workspacePublicId, batch.public_id));
  }, [batch, workspacePublicId]);

  useEffect(() => {
    void Promise.all([
      importConfiguration(workspacePublicId),
      listImportBatches(workspacePublicId),
      initialBatchPublicId ? getImportBatch(workspacePublicId, initialBatchPublicId) : Promise.resolve(null),
    ])
      .then(([nextConfiguration, recent, initialBatch]) => { setConfiguration(nextConfiguration); setBatches(recent); setBatch(initialBatch); })
      .catch(() => setError("The import workspace could not be loaded."));
  }, [initialBatchPublicId, workspacePublicId]);

  useEffect(() => {
    if (!batch || batch.items.every((item) => item.preflight_status !== "pending" && (!item.promotion || item.promotion.status === "committed") && (!item.document || ["indexed", "failed"].includes(item.document.status)))) return;
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 2000);
    return () => window.clearInterval(timer);
  }, [batch, refresh]);

  useEffect(() => {
    const viewport = reviewViewportRef.current;
    if (!viewport) return;
    if (typeof viewport.scrollTo === "function") viewport.scrollTo({ top: 0 });
    else viewport.scrollTop = 0;
  }, [review?.item.public_id]);

  const accepted = useMemo(() => configuration ? Object.keys(configuration.formats).map((extension) => `.${extension}`).join(",") : "", [configuration]);

  const chooseFiles = (selected: File[]) => {
    if (!configuration) return;
    const next: SelectedFile[] = [];
    const problems: string[] = [];
    for (const file of selected) {
      const problem = validateDocumentFile(file, configuration);
      if (problem) problems.push(problem); else next.push({ file, progress: 0, error: null });
    }
    setFiles(next);
    setError(problems[0] ?? null);
  };

  const begin = async () => {
    if (!configuration || files.length === 0) return;
    setBusy(true); setError(null);
    try {
      const created = await createImportBatch(workspacePublicId, files.map((entry) => entry.file));
      setBatch(created.batch);
      await Promise.all(created.uploads.map(async (entry, index) => {
        try {
          await stageImportFile(workspacePublicId, created.batch.public_id, entry.item_public_id, files[index].file, entry.upload, (progress) => {
            setFiles((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, progress } : candidate));
          });
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "Upload or verification could not be started.";
          setFiles((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, error: message } : candidate));
          setError(message);
        }
      }));
      const updated = await getImportBatch(workspacePublicId, created.batch.public_id);
      setBatch(updated);
      setBatches((current) => [updated, ...current.filter((item) => item.public_id !== updated.public_id)]);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "The import could not be started.");
    } finally { setBusy(false); }
  };

  const openReview = async (item: ImportItem, purpose: ReviewState["purpose"] = "decision") => {
    setBusy(true); setError(null);
    try {
      const queue = purpose === "decision" ? reviewItems(batch!) : [item];
      setReview({ item, matches: await importMatches(workspacePublicId, batch!.public_id, item.public_id), purpose, position: Math.max(1, queue.findIndex((candidate) => candidate.public_id === item.public_id) + 1), total: queue.length });
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Matching is not available yet."); }
    finally { setBusy(false); }
  };

  const submitReview = async (definition: ImportDefinition) => {
    if (!batch || !review) return;
    setBusy(true); setError(null);
    try {
      if (review.purpose === "adoption") await adoptImport(workspacePublicId, batch.public_id, review.item.public_id, definition);
      else await decideImport(workspacePublicId, batch.public_id, review.item.public_id, definition);
      const updated = await getImportBatch(workspacePublicId, batch.public_id);
      setBatch(updated);
      const queue = review.purpose === "decision" ? reviewItems(updated) : [];
      const currentIndex = queue.findIndex((item) => item.public_id === review.item.public_id);
      const ordered = currentIndex < 0 ? queue : [...queue.slice(currentIndex + 1), ...queue.slice(0, currentIndex)];
      const next = ordered.find((item) => !item.decision_ready);
      if (next) {
        const nextIndex = queue.findIndex((item) => item.public_id === next.public_id);
        setReview({ item: next, matches: await importMatches(workspacePublicId, batch.public_id, next.public_id), purpose: "decision", position: nextIndex + 1, total: queue.length });
      } else setReview(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The review could not be saved."); }
    finally { setBusy(false); }
  };

  const moveReview = async (direction: -1 | 1) => {
    if (!batch || !review || review.purpose !== "decision") return;
    const queue = reviewItems(batch);
    const currentIndex = queue.findIndex((candidate) => candidate.public_id === review.item.public_id);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= queue.length) return;
    const next = queue[nextIndex];
    setBusy(true); setError(null);
    try {
      setReview({ item: next, matches: await importMatches(workspacePublicId, batch.public_id, next.public_id), purpose: "decision", position: nextIndex + 1, total: queue.length });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Matching is not available yet."); }
    finally { setBusy(false); }
  };

  const finishReview = async () => {
    if (!batch) return;
    const ready = reviewItems(batch).filter((item) => item.decision_ready);
    if (ready.length === 0) return;
    setBusy(true); setError(null);
    try {
      for (const item of ready) await promoteImport(workspacePublicId, batch.public_id, item.public_id);
      const updated = await getImportBatch(workspacePublicId, batch.public_id);
      setBatch(updated);
      setBatches((current) => current.map((candidate) => candidate.public_id === updated.public_id ? updated : candidate));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The reviewed documents could not all be added to the library.");
      setBatch(await getImportBatch(workspacePublicId, batch.public_id));
    } finally { setBusy(false); }
  };

  const replaceRejectedSource = async (item: ImportItem, file: File) => {
    if (!batch || !configuration) return;
    const problem = validateDocumentFile(file, configuration);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      await replaceImportFile(workspacePublicId, batch.public_id, item.public_id, file, () => undefined);
      setReview(null);
      setBatch(await getImportBatch(workspacePublicId, batch.public_id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The corrected source could not be staged."); }
    finally { setBusy(false); }
  };

  const dismissDuplicate = async (item: ImportItem) => {
    if (!batch) return;
    setBusy(true); setError(null);
    try {
      await dismissExactDuplicate(workspacePublicId, batch.public_id, item.public_id);
      setReview(null);
      setBatch(await getImportBatch(workspacePublicId, batch.public_id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The duplicate could not be removed from this import."); }
    finally { setBusy(false); }
  };

  if (!configuration) return <Card><CardContent className="flex min-h-48 items-center justify-center gap-3"><LoaderCircle className="animate-spin text-brand" />Loading import workspace…</CardContent></Card>;

  return <div className="grid gap-6">
    <ol aria-label="Import stages" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {stages.map(([label, Icon], index) => <li className={cn("flex items-center gap-2 rounded-xl border border-transparent bg-surface-muted px-3 py-3 text-sm font-semibold text-foreground-muted", (batch ? Math.max(...activeImportItems(batch).map(itemStage), 1) : files.length ? 1 : 0) >= index + 1 && "border-brand/40 bg-brand-soft text-brand-strong shadow-panel")} key={label}><span className="grid size-7 place-items-center rounded-lg bg-surface-raised"><Icon className="size-4" /></span>{label}</li>)}
    </ol>

    {error ? <Notice tone="destructive"><div className="flex items-start gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0" /><span>{error}</span></div></Notice> : null}

    {!batch ? <Card className="border-brand/20">
      <CardHeader><CardTitle>Add documents</CardTitle><CardDescription>Select one file or a whole working set. Each source is verified, matched and reviewed before indexing begins.</CardDescription></CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid min-h-44 place-items-center rounded-xl border border-dashed border-brand/35 bg-surface-muted p-6 text-center transition-colors hover:border-brand/60 hover:bg-brand/5" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFiles(Array.from(event.dataTransfer.files)); }}>
          <div className="grid justify-items-center gap-3"><span className="grid size-12 place-items-center rounded-full bg-brand-soft text-brand"><UploadCloud /></span><strong>Drop documents here</strong><span className="text-sm text-foreground-muted">or choose from your device</span><label className={cn(buttonVariants({ variant: "secondary" }), "cursor-pointer")} htmlFor="import-files">Choose files</label><input accept={accepted} className="sr-only" id="import-files" multiple onChange={(event) => { chooseFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} type="file" /><small className="text-foreground-muted">PDF, Word, RTF, text or Markdown · up to {Math.floor(configuration.max_upload_bytes / 1024 / 1024)} MB each</small></div>
        </div>
        {files.length ? <div className="grid gap-3"><div className="flex items-center justify-between"><strong>{files.length} file{files.length === 1 ? "" : "s"} selected</strong><Button onClick={() => setFiles([])} size="sm" variant="ghost"><X />Clear</Button></div>{files.map(({ file, progress, error: itemError }) => <div className="rounded-lg border border-border bg-surface p-4" key={`${file.name}-${file.size}`}><div className="flex justify-between gap-3"><span className="min-w-0 truncate font-medium">{file.name}</span><span className="text-sm text-foreground-muted">{(file.size / 1024).toFixed(1)} KB</span></div>{progress ? <progress className="mt-3 h-2 w-full accent-brand" max="100" value={progress}>{progress}%</progress> : null}{itemError ? <p className="mt-2 text-sm text-destructive">{itemError}</p> : null}</div>)}<Button disabled={busy} onClick={begin}>{busy ? <LoaderCircle className="animate-spin" /> : <ChevronRight />}Stage and verify {files.length === 1 ? "document" : `${files.length} documents`}</Button></div> : null}
      </CardContent>
    </Card> : <ActiveBatch accepted={accepted} batch={batch} busy={busy} onAdopt={(item) => openReview(item, "adoption")} onFinish={finishReview} onNew={() => { setBatch(null); setFiles([]); setReview(null); }} onReplace={replaceRejectedSource} onReview={openReview} workspacePublicId={workspacePublicId} />}

    {review ? <Dialog onOpenChange={(open) => { if (!open) setReview(null); }} open>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto p-0" ref={reviewViewportRef}>
        <DialogHeader className="sr-only">
          <DialogTitle>{review.purpose === "adoption" ? "Review and resolve" : "Review document"}</DialogTitle>
          <DialogDescription>Confirm whether this is a new document or a new version, then check its details and locations.</DialogDescription>
        </DialogHeader>
        <ReviewPanel busy={busy} configuration={configuration} key={review.item.public_id} matches={review.matches} item={review.item} onCancel={() => setReview(null)} onDismiss={dismissDuplicate} onNext={() => void moveReview(1)} onPrevious={() => void moveReview(-1)} onSubmit={submitReview} position={review.position} purpose={review.purpose} total={review.total} workspacePublicId={workspacePublicId} />
      </DialogContent>
    </Dialog> : null}

    {batches.length ? <Card><button aria-expanded={recentImportsOpen} className="flex w-full items-center justify-between gap-4 rounded-xl p-5 text-left" onClick={() => setRecentImportsOpen((open) => !open)} type="button"><span><CardTitle>Recent imports</CardTitle><CardDescription className="mt-1.5">Resume an unfinished import or open its final summary.</CardDescription></span><ChevronDown aria-hidden="true" className={cn("size-5 shrink-0 text-foreground-muted transition-transform", recentImportsOpen && "rotate-180")} /></button>{recentImportsOpen ? <CardContent className="grid gap-2 border-t border-border pt-5">{batches.slice(0, 6).map((candidate) => { const summary = batchSummary(candidate); const complete = summary.state === "complete"; const attention = summary.state === "needs_attention"; return <button className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/60 px-4 text-left transition-colors hover:border-brand/30 hover:bg-surface-raised" key={candidate.public_id} onClick={() => { setBatch(candidate); setReview(null); }} type="button"><span><strong>{summary.total} document{summary.total === 1 ? "" : "s"}</strong><span className="ml-2 text-sm text-foreground-muted">{new Date(candidate.created_at).toLocaleDateString()}</span></span><StatusBadge status={complete ? "success" : attention ? "destructive" : "pending"}>{complete ? "Complete" : attention ? "Needs attention" : "In progress"}</StatusBadge></button>; })}</CardContent> : null}</Card> : null}
  </div>;
}

function ActiveBatch({ accepted, batch, busy, onAdopt, onFinish, onNew, onReplace, onReview, workspacePublicId }: Readonly<{ accepted: string; batch: ImportBatch; busy: boolean; onAdopt: (item: ImportItem) => void; onFinish: () => void; onNew: () => void; onReplace: (item: ImportItem, file: File) => void; onReview: (item: ImportItem) => void; workspacePublicId: string }>) {
  const active = activeImportItems(batch);
  const previous = batch.items.filter((item) => !active.includes(item));
  const completionPrevious = previous.filter((item) => Boolean(item.replaced_by_import_item_public_id));
  const summary = batchSummary(batch);
  const visible = active.filter((item) => item.document?.status !== "indexed");
  const heading = summary.state === "needs_attention" ? "Import needs attention" : summary.state === "waiting_for_review" ? "Review documents" : summary.state === "checking" ? "Checking documents" : "Adding documents to the library";

  if (summary.state === "complete") return <Card className="border-success/40"><CardContent className="grid justify-items-center gap-5 py-10 text-center"><span className="grid size-16 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 className="size-9" /></span><div><CardTitle>Import complete</CardTitle><CardDescription className="mt-2">{summary.added} added to the library{summary.skipped ? ` · ${summary.skipped} skipped` : ""}.</CardDescription></div><div className="flex flex-wrap justify-center gap-3"><Link className={buttonVariants()} href={`/app/workspaces/${workspacePublicId}/documents`}>View library</Link><Button onClick={onNew} variant="outline"><FileUp />Import more documents</Button></div><details className="w-full rounded-xl border border-border bg-surface-muted/50 p-4 text-left"><summary className="cursor-pointer font-semibold">View summary</summary><ul className="mt-3 divide-y divide-border">{batch.items.filter((item) => !item.replaced_by_import_item_public_id).map((item) => { const status = itemStatus(item); return <li className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4" key={item.public_id}><span className="truncate font-medium">{item.filename}</span><StatusBadge status={status.tone}>{status.label}</StatusBadge><span className="text-sm text-foreground-muted">{item.document?.added_at ? new Date(item.document.added_at).toLocaleDateString() : "Not added"}</span></li>; })}</ul></details>{completionPrevious.length ? <PreviousAttempts items={completionPrevious} /> : null}</CardContent></Card>;

  if (summary.state === "ready_to_finish") return <Card className="border-success/40"><CardContent className="grid justify-items-center gap-5 py-10 text-center"><span className="grid size-16 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 className="size-9" /></span><div><CardTitle>All documents reviewed</CardTitle><CardDescription className="mt-2">Review any document again if needed, then finish to start adding them to the library.</CardDescription></div><Button disabled={busy} onClick={onFinish}><Check />{busy ? "Starting…" : "Finish review and add documents"}</Button><ul className="w-full divide-y divide-border rounded-xl border border-border bg-surface-muted/50 px-4 text-left">{reviewItems(batch).map((item) => <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={item.public_id}><span className="min-w-0 truncate font-medium">{item.filename}</span><div className="flex items-center gap-3"><StatusBadge status="success">Reviewed</StatusBadge><Button disabled={busy} onClick={() => onReview(item)} size="sm" variant="outline">Review again</Button></div></li>)}</ul></CardContent></Card>;

  return <Card><CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between"><div><CardTitle>{heading}</CardTitle><CardDescription>{summary.state === "needs_attention" ? `${summary.needs_attention} document${summary.needs_attention === 1 ? "" : "s"} need a decision before this import can finish.` : summary.state === "waiting_for_review" ? `${summary.reviewed} of ${summary.reviewed + summary.waiting_for_review} reviewed · ${summary.waiting_for_review} remaining. Use the arrows to move between documents; saving keeps them available until you finish the review.` : "You can leave this page while processing continues and return from Recent imports."}</CardDescription></div><Button onClick={onNew} size="sm" variant="outline"><FileUp />New import</Button></CardHeader><CardContent>{summary.state === "needs_attention" ? <Notice className="mb-4" tone="warning">The documents already added are safe. Resolve the items below to complete this import.</Notice> : null}{visible.length ? <ul className="grid gap-3">{visible.map((item) => { const status = itemStatus(item); return <li className="rounded-xl border border-border bg-surface p-4" key={item.public_id}><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><strong className="block truncate">{item.filename}</strong><p className="mt-1 text-sm text-foreground-muted">{status.label}</p></div><StatusBadge status={status.tone}>{status.label}</StatusBadge></div>{item.preflight_status === "rejected" ? <><Notice className="mt-4" tone="destructive">This source could not be verified: {item.preflight_rejection_reason?.replaceAll("_", " ")}.</Notice><label className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "mt-3 cursor-pointer")} htmlFor={`replacement-${item.public_id}`}><FileUp />Choose a replacement file</label><input accept={accepted} className="sr-only" id={`replacement-${item.public_id}`} onChange={(event) => { const file = event.target.files?.[0]; if (file) onReplace(item, file); event.target.value = ""; }} type="file" /></> : null}{item.preflight_status === "verified" && !item.promotion && !item.document ? <Button className="mt-4" disabled={busy} onClick={() => onReview(item)} size="sm"><FileSearch />{item.decision_ready ? "Review again" : "Review document"}</Button> : null}{item.promotion?.reason ? <><Notice className="mt-4" tone="destructive">{promotionProblem(item.promotion.reason)}</Notice>{item.promotion.status === "conflict" ? <Button className="mt-3" disabled={busy} onClick={() => onAdopt(item)} size="sm" variant="outline"><FileSearch />Review and resolve</Button> : null}</> : null}{item.document ? <p className="mt-4 text-sm text-foreground-muted">Indexing is continuing automatically.</p> : null}</li>; })}</ul> : <Notice tone="info">Processing is continuing automatically.</Notice>}{summary.added ? <details className="mt-4 rounded-xl border border-border bg-surface-muted/50 p-4"><summary className="cursor-pointer font-semibold">Already added ({summary.added})</summary><ul className="mt-3 grid gap-2">{active.filter((item) => item.document?.status === "indexed").map((item) => <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-sm" key={item.public_id}><span className="min-w-0 truncate">{item.filename}</span><StatusBadge status="success">Added</StatusBadge></li>)}</ul></details> : null}{previous.length ? <PreviousAttempts items={previous} /> : null}</CardContent></Card>;
}

function PreviousAttempts({ items }: Readonly<{ items: ImportItem[] }>) {
  return <details className="mt-4 w-full rounded-xl border border-border bg-surface-muted/50 p-4 text-left"><summary className="cursor-pointer font-semibold">Previous attempts ({items.length})</summary><ul className="mt-3 grid gap-2">{items.map((item) => { const status = itemStatus(item); return <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-sm" key={item.public_id}><span className="min-w-0 truncate">{item.filename}</span><StatusBadge status={status.tone}>{status.label}</StatusBadge></li>; })}</ul></details>;
}

function ReviewPanel({ busy, configuration, item, matches, onCancel, onDismiss, onNext, onPrevious, onSubmit, position, purpose, total, workspacePublicId }: Readonly<{ busy: boolean; configuration: ImportConfiguration; item: ImportItem; matches: ImportMatches; onCancel: () => void; onDismiss: (item: ImportItem) => void; onNext: () => void; onPrevious: () => void; onSubmit: (definition: ImportDefinition) => void; position: number; purpose: ReviewState["purpose"]; total: number; workspacePublicId: string }>) {
  const exactTitleCandidate = matches.family_candidates.find((candidate) => candidate.score_basis_points === 10_000);
  const saved = item.decision_definition;
  const savedMode = saved?.family.mode;
  const [mode, setMode] = useState<"new" | "successor">(savedMode ?? (exactTitleCandidate ? "successor" : "new"));
  const [familyId, setFamilyId] = useState(saved?.family.mode === "successor" ? saved.family.family_public_id : exactTitleCandidate?.family_id ?? "");
  const [title, setTitle] = useState(saved?.family.mode === "new" ? saved.family.title : item.filename.replace(/\.[^.]+$/, ""));
  const [description, setDescription] = useState(saved?.metadata.description ?? "");
  const [ownerId, setOwnerId] = useState(saved?.metadata.owner_user_public_id ?? configuration.review_options.current_user_public_id);
  const [categoryId, setCategoryId] = useState(saved?.metadata.category_public_id ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState(saved?.effective_from ?? nextDate(exactTitleCandidate?.current_effective_from ?? null));
  const [applicabilityMode, setApplicabilityMode] = useState<"universal" | "selected">(saved?.applicability.location_public_ids.length ? "selected" : "universal");
  const [locationIds, setLocationIds] = useState<string[]>(saved?.applicability.location_public_ids ?? []);
  const selectedCandidate = matches.family_candidates.find((candidate) => candidate.family_id === familyId);
  const minimumEffectiveFrom = mode === "successor" ? nextDate(selectedCandidate?.current_effective_from ?? null) : undefined;
  const effectiveDateInvalid = Boolean(minimumEffectiveFrom && effectiveFrom < minimumEffectiveFrom);

  const progressHeader = <div className="sticky top-0 z-20 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 bg-brand px-4 py-3 pr-14 text-white shadow-panel">
    <Button aria-label="Review previous document" className="text-white hover:bg-white/15 hover:text-white" disabled={busy || purpose !== "decision" || position <= 1} onClick={onPrevious} size="icon" variant="ghost"><ChevronLeft /></Button>
    <div className="min-w-0 text-center"><strong className="block">{purpose === "decision" ? `Reviewing document ${position} of ${total}` : "Reviewing document"}</strong><span className="block truncate text-sm text-white/80">{item.filename}</span></div>
    <Button aria-label="Review next document" className="text-white hover:bg-white/15 hover:text-white" disabled={busy || purpose !== "decision" || position >= total} onClick={onNext} size="icon" variant="ghost"><ChevronRight /></Button>
  </div>;

  if (matches.exact_live_duplicates.length) { const existing = matches.exact_live_duplicates[0]; return <>{progressHeader}<Card className="border-0"><CardHeader className="pr-16"><CardTitle>Duplicate found</CardTitle><CardDescription>{item.filename} is identical to a document already in the library. No second copy has been added.</CardDescription></CardHeader><CardContent><Notice tone="warning">Open the existing document in a separate window to review it without leaving this import. If you selected the wrong file, remove this item and start a new import with the correct file.</Notice><div className="mt-4 flex flex-wrap gap-3"><Link className={buttonVariants({ variant: "secondary" })} href={`/source-preview/workspaces/${workspacePublicId}/documents/${existing.document_id}`} rel="noopener noreferrer" target="_blank"><ExternalLink />Open existing document</Link><Button disabled={busy} onClick={() => onDismiss(item)} variant="destructive">Remove from this import</Button><Button onClick={onCancel} variant="outline">Close review</Button></div></CardContent></Card></>; }

  const definition: ImportDefinition = {
    family: mode === "new" ? { mode: "new", title } : { mode: "successor", family_public_id: familyId },
    metadata: { category_public_id: categoryId || null, description: description || null, owner_user_public_id: ownerId, publisher_label: null, review_due_date: null, source_url: null, tag_public_ids: [] },
    applicability: { location_public_ids: applicabilityMode === "selected" ? locationIds : [] }, effective_from: effectiveFrom,
  };
  return <>{progressHeader}<Card className="border-0"><CardHeader className="pr-16"><CardTitle>{purpose === "adoption" ? "Review and resolve" : item.decision_ready ? "Review again" : "Review"} {item.filename}</CardTitle><CardDescription>{purpose === "adoption" ? "Review the details and restart indexing." : "Save this review and continue through the batch. Nothing is added until every document has been reviewed and you finish the review."}</CardDescription></CardHeader><CardContent className="grid gap-5"><div className="grid gap-3 rounded-xl border border-border bg-surface p-4"><strong>Document or version</strong>{matches.family_candidates.length ? <div className="grid gap-2">{matches.family_candidates.map((candidate) => <div className="flex items-start gap-3 rounded-lg border border-border p-3" key={candidate.family_id}><input aria-label={`Add as a new version of ${candidate.title}`} checked={mode === "successor" && familyId === candidate.family_id} name="family" onChange={() => { setMode("successor"); setFamilyId(candidate.family_id); setEffectiveFrom(nextDate(candidate.current_effective_from)); }} type="radio" /><span><strong>{candidate.title}</strong><span className="block text-sm text-foreground-muted">Possible existing document · {Math.round(candidate.score_basis_points / 100)}% filename/title match</span></span></div>)}</div> : null}<div className="flex items-start gap-3 rounded-lg border border-border p-3"><input aria-label="Create a new document" checked={mode === "new"} name="family" onChange={() => { setMode("new"); setEffectiveFrom(nextDate(null)); }} type="radio" /><span><strong>Create a new document</strong><span className="block text-sm text-foreground-muted">Use this when the file is not an update to an existing document.</span></span></div></div>
    {mode === "new" ? <FormField id="import-family-title" label="Family title"><Input onChange={(event) => setTitle(event.target.value)} value={title} /></FormField> : null}
    <FormField help="Optional" id="import-description" label="Description"><Textarea onChange={(event) => setDescription(event.target.value)} value={description} /></FormField>
    <div className="grid gap-4 sm:grid-cols-3"><FormField id="import-owner" label="Owner"><select className="min-h-11 rounded-md border border-input bg-background px-3" onChange={(event) => setOwnerId(event.target.value)} value={ownerId}>{configuration.review_options.owners.map((option) => <option key={option.public_id} value={option.public_id}>{option.name}</option>)}</select></FormField><FormField help="Optional" id="import-category" label="Category"><select className="min-h-11 rounded-md border border-input bg-background px-3" onChange={(event) => setCategoryId(event.target.value)} value={categoryId}><option value="">Uncategorised</option>{configuration.review_options.categories.map((option) => <option key={option.public_id} value={option.public_id}>{option.name}</option>)}</select></FormField><FormField help={effectiveDateInvalid ? `Choose ${minimumEffectiveFrom} or later.` : mode === "successor" ? "Must be later than the current version." : undefined} id="import-effective-from" label="Effective from"><Input min={minimumEffectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} type="date" value={effectiveFrom} /></FormField></div>
    <fieldset className="grid gap-3 rounded-xl border border-border bg-surface p-4">
      <legend className="px-1 font-semibold">Where does this document apply?</legend>
      <p className="text-sm text-foreground-muted">Choose where this document should be used. Location names found inside the file will not change this selection.</p>
      <div className="flex items-start gap-3 rounded-lg border border-border p-3">
        <input aria-labelledby={`applicability-universal-label-${item.public_id}`} checked={applicabilityMode === "universal"} id={`applicability-universal-${item.public_id}`} name={`applicability-${item.public_id}`} onChange={() => { setApplicabilityMode("universal"); setLocationIds([]); }} type="radio" />
        <label htmlFor={`applicability-universal-${item.public_id}`} id={`applicability-universal-label-${item.public_id}`}><strong>Organisation-wide</strong><span className="block text-sm text-foreground-muted">Use this document across the whole organisation.</span></label>
      </div>
      <div className="flex items-start gap-3 rounded-lg border border-border p-3">
        <input aria-labelledby={`applicability-selected-label-${item.public_id}`} checked={applicabilityMode === "selected"} id={`applicability-selected-${item.public_id}`} name={`applicability-${item.public_id}`} onChange={() => setApplicabilityMode("selected")} type="radio" />
        <label htmlFor={`applicability-selected-${item.public_id}`} id={`applicability-selected-label-${item.public_id}`}><strong>Selected registered locations</strong><span className="block text-sm text-foreground-muted">Choose one or more locations below.</span></label>
      </div>
      {applicabilityMode === "selected" ? configuration.review_options.locations.length ? <div className="grid gap-2 rounded-lg bg-surface-raised p-3 sm:grid-cols-2">
        {configuration.review_options.locations.map((location) => <label className="flex min-h-10 items-center gap-3" htmlFor={`applicability-location-${item.public_id}-${location.public_id}`} key={location.public_id}><input checked={locationIds.includes(location.public_id)} id={`applicability-location-${item.public_id}-${location.public_id}`} onChange={(event) => setLocationIds((current) => event.target.checked ? [...current, location.public_id] : current.filter((id) => id !== location.public_id))} type="checkbox" />{location.name}</label>)}
      </div> : <Notice tone="warning">No registered locations are available. Add locations in workspace administration or choose organisation-wide.</Notice> : null}
    </fieldset>
    <details className="rounded-lg border border-border p-4"><summary className="cursor-pointer font-semibold">Advanced metadata</summary><p className="mt-3 text-sm text-foreground-muted">Optional publisher, source URL, review date and tags remain empty unless deliberately supplied. They are never inferred from the filename.</p></details>
    <div className="flex flex-wrap gap-3"><Button disabled={!ownerId || effectiveDateInvalid || (mode === "new" ? !title.trim() : !familyId) || (applicabilityMode === "selected" && locationIds.length === 0)} onClick={() => onSubmit(definition)}><Check />{purpose === "adoption" ? "Save and resolve" : item.decision_ready ? "Update review" : "Save review"}</Button><Button onClick={onCancel} variant="outline">Cancel</Button></div>
  </CardContent></Card></>;
}
