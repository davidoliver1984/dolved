import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentLibraryTable } from "@/components/DocumentLibraryTable";
import { createBulkOperation, type DocumentFamilyPage } from "@/lib/api";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  createBulkOperation: vi.fn(),
  confirmBulkOperation: vi.fn(),
}));

const page: DocumentFamilyPage = {
  data: [{
    public_id: "family-1",
    name: "Medication procedure",
    description: null,
    category: { public_id: "category-1", name: "Clinical", status: "active" },
    tags: [{ public_id: "tag-1", name: "Medication", status: "active" }],
    owner: { public_id: "user-1", name: "David Oliver", needs_reassignment: false },
    review_due_date: "2027-03-31",
    last_meaningful_update: "2026-08-29T12:00:00Z",
    state: "current",
    scheduled_effective_from: null,
    version_count: 2,
    historical: false,
    current_version: {
      public_id: "document-2",
      technical_status: "indexed",
      source_filename: "medication-v2.pdf",
      media_type: "application/pdf",
      size_bytes: 428_000,
      checksum_verification_status: "verified",
      governance_status: "approved",
      effective_from: "2026-08-01T00:00:00Z",
      approved_at: "2026-08-01T00:00:00Z",
      withdrawn_at: null,
      extraction_warning_count: 1,
    },
  }],
  meta: { current_page: 1, last_page: 1, per_page: 25, total: 1 },
};

describe("DocumentLibraryTable", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);
  it("renders authoritative family rows for desktop and mobile with accessible filters", () => {
    render(<DocumentLibraryTable page={page} query={{}} workspacePublicId="workspace-1" />);
    expect(screen.getByRole("heading", { name: "Knowledge library" })).toBeDefined();
    expect(screen.getByRole("textbox", { name: "Search" })).toBeDefined();
    expect(screen.getAllByRole("link", { name: /Medication procedure/ })).toHaveLength(2);
    expect(screen.getAllByText("Current")).toHaveLength(2);
    expect(screen.getAllByText("David Oliver")).toHaveLength(2);
    expect(screen.getByText("Location filters help organise", { exact: false })).toBeDefined();
    expect(within(screen.getByRole("table")).getByText("medication-v2.pdf", { exact: false })).toBeDefined();
  });

  it("renders the truthful empty state", () => {
    render(<DocumentLibraryTable page={{ data: [], meta: { ...page.meta, total: 0 } }} query={{ search: "missing" }} workspacePublicId="workspace-1" />);
    expect(screen.getByText("No matching documents")).toBeDefined();
  });

  it("places import above the library and keeps saved views and selection in the compact filter toolbar", () => {
    render(<DocumentLibraryTable canManage currentSavedViewDefinition={{ search: "policy" }} initialSavedViews={[]} metadata={{ categories: [], tags: [], owners: [], locations: [] }} page={page} query={{ search: "policy" }} workspacePublicId="workspace-1" />);

    expect(screen.getByRole("link", { name: "Import documents" }).getAttribute("href")).toBe("/app/workspaces/workspace-1/documents/imports");
    expect(screen.getByRole("link", { name: "Import documents" }).closest("form")).toBeNull();
    expect(screen.getByRole("button", { name: "Select all" })).toBeDefined();
    expect(screen.queryByText("0 selected")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByText("1 selected")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByRole("button", { name: "Save current view" })).toBeDefined();
  });

  it("distinguishes current-page selection from a server-frozen all-filtered preflight", async () => {
    vi.mocked(createBulkOperation).mockResolvedValue({ data: {
      public_id: "operation-1", operation_type: "bulk_review_date_assignment", status: "awaiting_confirmation",
      selection_mode: "all_filtered", payload: { review_due_date: "2027-06-01" }, filters: { search: "medication" },
      membership_digest: "digest", confirmed_at: null, cancellation_requested_at: null,
      counts: { total: 3, eligible: 2, excluded: 1, open_attempts: 0, waiting_on_subordinate: 0, succeeded: 0, skipped: 0, failed_retryable: 0, failed_permanent: 0, cancelled: 0 },
      exclusions: { already_assigned: 1 },
      items: [
        { ordinal: 1, target_kind: "family", target_public_id: "family-1", target_display_label: "Medication procedure", eligibility_status: "eligible", exclusion_reason: null, execution_status: "eligible", terminal_reason: null, result_identity: null },
        { ordinal: 2, target_kind: "family", target_public_id: "family-2", target_display_label: "Medicines policy", eligibility_status: "eligible", exclusion_reason: null, execution_status: "eligible", terminal_reason: null, result_identity: null },
        { ordinal: 3, target_kind: "family", target_public_id: "family-3", target_display_label: "Medication archive", eligibility_status: "excluded", exclusion_reason: "already_assigned", execution_status: "excluded", terminal_reason: null, result_identity: null },
      ],
    } });
    render(<DocumentLibraryTable canManage metadata={{ categories: [], tags: [], owners: [], locations: [] }} page={{ ...page, meta: { ...page.meta, total: 3 } }} query={{ search: "medication" }} workspacePublicId="workspace-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.change(screen.getByLabelText("Review date"), { target: { value: "2027-06-01" } });
    expect(screen.queryByRole("button", { name: "Select all 3 filtered results" })).toBeNull();
    expect(screen.queryByText(/matching results will be frozen by the server/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review: Set review date" }));

    await waitFor(() => expect(createBulkOperation).toHaveBeenCalledWith("workspace-1", expect.objectContaining({
      selection_mode: "all_filtered", target_public_ids: [], filters: { search: "medication" },
      payload: { review_due_date: "2027-06-01" },
    })));
    expect(screen.getByRole("heading", { name: "Confirm Set review date" })).toBeDefined();
    expect(screen.getByText("Medication archive")).toBeDefined();
    expect(screen.getByText("Already assigned")).toBeDefined();
  });

  it("uses an explicit modal to configure bulk applicability", () => {
    render(<DocumentLibraryTable canManage metadata={{ categories: [], tags: [], owners: [], locations: [{ public_id: "location-1", name: "Oakfield Lodge" }] }} page={page} query={{}} workspacePublicId="workspace-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.change(screen.getByLabelText("Bulk action"), { target: { value: "bulk_applicability_change" } });

    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: "Selected registered locations" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Oakfield Lodge" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply selection" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("1 selected location")).toBeDefined();
    expect((screen.getByRole("button", { name: "Review: Change locations" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("labels the review control for the selected bulk action", () => {
    render(<DocumentLibraryTable canManage metadata={{ categories: [], tags: [], owners: [], locations: [] }} page={page} query={{}} workspacePublicId="workspace-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.change(screen.getByLabelText("Bulk action"), { target: { value: "bulk_category_assignment" } });

    expect(screen.getByRole("button", { name: "Review: Set category" })).toBeDefined();
  });

  it("reviews withdrawal of the selected current versions with a clear warning", async () => {
    vi.mocked(createBulkOperation).mockResolvedValue({ data: {
      public_id: "operation-withdraw", operation_type: "bulk_withdrawal", status: "awaiting_confirmation",
      selection_mode: "current_page", payload: {}, filters: {}, membership_digest: "digest",
      confirmed_at: null, cancellation_requested_at: null,
      counts: { total: 1, eligible: 1, excluded: 0, open_attempts: 0, waiting_on_subordinate: 0, succeeded: 0, skipped: 0, failed_retryable: 0, failed_permanent: 0, cancelled: 0 },
      exclusions: {},
      items: [{ ordinal: 1, target_kind: "family", target_public_id: "family-1", target_display_label: "Medication procedure", eligibility_status: "eligible", exclusion_reason: null, execution_status: "eligible", terminal_reason: null, result_identity: null }],
    } });
    render(<DocumentLibraryTable canManage metadata={{ categories: [], tags: [], owners: [], locations: [] }} page={page} query={{}} workspacePublicId="workspace-1" />);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Select Medication procedure" })[0]);
    fireEvent.change(screen.getByLabelText("Bulk action"), { target: { value: "bulk_withdrawal" } });
    fireEvent.click(screen.getByRole("button", { name: "Review: Withdraw current versions" }));

    await waitFor(() => expect(createBulkOperation).toHaveBeenCalledWith("workspace-1", expect.objectContaining({
      operation_type: "bulk_withdrawal", selection_mode: "current_page", target_public_ids: ["family-1"], payload: {},
    })));
    expect(screen.getByRole("heading", { name: "Confirm Withdraw current versions" })).toBeDefined();
    expect(screen.getByText("Those versions will stop being used for new answers.", { exact: false })).toBeDefined();
  });
});
