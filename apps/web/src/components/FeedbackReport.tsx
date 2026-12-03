"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { downloadFeedback, feedbackReport, firstError, type FeedbackSnapshot } from "@/lib/api";
import { formatDateTime } from "@/lib/date";

const reasons = ["inaccurate", "incomplete", "unclear", "outdated", "other", "unspecified"];
const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });

export function FeedbackReport({ workspaceId }: { workspaceId: string }) {
  const [reason, setReason] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ key: string; data?: FeedbackSnapshot; error?: string }>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const key = JSON.stringify([workspaceId, reason, page]);
  useEffect(() => {
    let active = true;
    feedbackReport(workspaceId, reason, page)
      .then(data => { if (active) setResult({ key, data }); })
      .catch(error => { if (active) setResult({ key, error: firstError(error) }); });
    return () => { active = false; };
  }, [workspaceId, reason, page, key]);
  async function download(format: "csv" | "json") {
    setExporting(true);
    setExportError("");
    try { await downloadFeedback(workspaceId, format); }
    catch (error) { setExportError(firstError(error)); }
    finally { setExporting(false); }
  }
  const current = result?.key === key ? result : undefined;
  const data = current?.data;
  return <div className="grid gap-6">
    <header><p className="text-sm font-bold uppercase tracking-wider text-brand">Workspace review</p>
      <h1 className="mt-2 text-3xl font-semibold">Feedback</h1>
      <p className="mt-2 text-foreground-muted">Current answer ratings within the enabled question review period.</p></header>
    {current?.error ? <Notice tone="destructive">{current.error}</Notice> : !data ? <p role="status">Loading feedback…</p> : <>
      <Card><CardHeader><CardTitle>Answer ratings</CardTitle></CardHeader><CardContent className="grid gap-4">
        <p><strong className="text-4xl tabular-nums">{data.summary.total_rated}</strong> rated responses</p>
        {data.summary.total_rated > 0 ? <>
          <div aria-hidden="true" className="flex h-8 overflow-hidden rounded-md">
            <div className="bg-teal-600" style={{ width: `${100 * data.summary.helpful / data.summary.total_rated}%` }} />
            <div className="flex-1 bg-amber-500" />
          </div>
          <div className="flex flex-wrap justify-between gap-3">
            {(["helpful", "not_helpful"] as const).map(rating => <p key={rating}><span aria-hidden="true" className={`mr-2 inline-block size-3 rounded-sm ${rating === "helpful" ? "bg-teal-600" : "bg-amber-500"}`} />
              {rating === "helpful" ? "Helpful" : "Not helpful"} <strong>{data.summary[rating]} ({percent.format(data.summary[rating] / data.summary.total_rated)})</strong></p>)}
          </div>
        </> : <p>No answers have a current rating in this review period.</p>}
        <p className="text-sm text-foreground-muted">Unrated answers are excluded. Each rated answer counts once.</p>
      </CardContent></Card>
    </>}
    <Card><CardHeader><CardTitle>Negative feedback</CardTitle></CardHeader><CardContent className="grid gap-4">
      <label className="grid max-w-xs gap-1">Reason
        <select className="rounded-md border border-input bg-background p-2" value={reason} onChange={e => { setReason(e.target.value); setPage(1); }}>
          <option value="">All reasons</option>{reasons.map(r => <option key={r} value={r}>{r === "unspecified" ? "No reason given" : r}</option>)}
        </select></label>
      {data && <><p>{data.meta.total} matching responses</p>
        {data.data.length ? <ul className="grid gap-3">{data.data.map(row => <li className="grid gap-2 rounded-lg border border-border p-4" key={row.feedback_public_id}>
          <p><strong>{row.reason_code ?? "No reason given"}</strong> · {row.location_name ?? "Organisation-wide"}</p>
          <time dateTime={row.submitted_at}>{formatDateTime(row.submitted_at)}</time>
          <p className="whitespace-pre-wrap break-words">{row.comment ?? "No comment supplied."}</p>
          <Link prefetch={false} className="w-fit text-brand underline" href={`/app/workspaces/${workspaceId}/administration/question-review?run=${encodeURIComponent(row.run_public_id)}`}>Open in Question Audit</Link>
        </li>)}</ul> : <p>No negative feedback matches this selection.</p>}
        {data.meta.last_page > 1 && <div className="flex items-center gap-3"><Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          Page {page} of {data.meta.last_page}<Button disabled={page >= data.meta.last_page} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </>}
    </CardContent></Card>
    {data && <Card><CardHeader><CardTitle>Export rated responses</CardTitle></CardHeader><CardContent className="grid gap-3">
      <p>Includes all current ratings in the review period, across all reasons. Comments are included. Question and answer text are excluded.</p>
      <div className="flex gap-2">{(["csv", "json"] as const).map(format => <Button key={format} variant="outline" disabled={exporting} onClick={() => void download(format)}>Download {format.toUpperCase()}</Button>)}</div>
      {exportError && <Notice tone="destructive">{exportError}</Notice>}
    </CardContent></Card>}
  </div>;
}
