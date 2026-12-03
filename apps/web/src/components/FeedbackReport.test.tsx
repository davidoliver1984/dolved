import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FeedbackReport } from "./FeedbackReport";
import { downloadFeedback, feedbackReport, type FeedbackSnapshot } from "@/lib/api";

vi.mock("@/lib/api", () => ({ downloadFeedback: vi.fn(), feedbackReport: vi.fn(), firstError: (e: Error) => e.message }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const empty: FeedbackSnapshot = { summary: { total_rated: 0, helpful: 0, not_helpful: 0 }, data: [], meta: { total: 0, page: 1, last_page: 1 } };
it("shows an empty denominator without a percentage", async () => {
  vi.mocked(feedbackReport).mockResolvedValue(empty);
  render(<FeedbackReport workspaceId="w" />);
  expect(await screen.findByText(/No answers have a current rating/)).toBeTruthy();
  expect(screen.queryByText(/%/)).toBeNull();
  expect(screen.getByText(/No negative feedback matches/)).toBeTruthy();
});

it("shows shares of all rated answers, reasons, location and the audit destination", async () => {
  const summary = { total_rated: 4, helpful: 3, not_helpful: 1 };
  vi.mocked(feedbackReport).mockResolvedValueOnce({ summary, meta: { total: 1, page: 1, last_page: 1 },
    data: [{ feedback_public_id: "f", run_public_id: "r", submitted_at: "2026-12-01T00:00:00Z", reason_code: "other", comment: "Check wording", location_name: "West" }] })
    .mockResolvedValueOnce({ ...empty, summary });
  render(<FeedbackReport workspaceId="w" />);
  expect(await screen.findByText("3 (75%)")).toBeTruthy();
  expect(screen.getByText("1 (25%)")).toBeTruthy();
  expect(screen.getByText("Check wording")).toBeTruthy();
  expect(screen.getByText(/West/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open in Question Audit" }).getAttribute("href")).toBe("/app/workspaces/w/administration/question-review?run=r");
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "unclear" } });
  expect(await screen.findByText(/No negative feedback matches/)).toBeTruthy();
  expect(feedbackReport).toHaveBeenCalledWith("w", "unclear", 1);
  expect(screen.getByText("3 (75%)")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
  await waitFor(() => expect(downloadFeedback).toHaveBeenCalledWith("w", "csv"));
});

it("withholds results and downloads on access denial", async () => {
  vi.mocked(feedbackReport).mockRejectedValue(new Error("Access denied"));
  render(<FeedbackReport workspaceId="w" />);
  expect(await screen.findByText("Access denied")).toBeTruthy();
  expect(screen.queryByText("Download JSON")).toBeNull();
});
