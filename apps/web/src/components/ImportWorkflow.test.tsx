import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImportWorkflow } from "@/components/ImportWorkflow";
import type { ImportBatch, ImportMatches } from "@/lib/import-workflow";

const configuration = {
  formats: { pdf: ["application/pdf"] },
  max_upload_bytes: 25 * 1024 * 1024,
  upload_concurrency: 3,
  retention_days: 7,
  review_options: {
    categories: [], tags: [], locations: [
      { public_id: "location-cedar", name: "Cedar House" },
      { public_id: "location-oakfield", name: "Oakfield" },
    ],
    owners: [{ public_id: "owner-1", name: "David Oliver" }],
    current_user_public_id: "owner-1",
  },
};

const { adoptImport, decideImport, dismissExactDuplicate, getImportBatch, importMatches, listImportBatches, promoteImport, replaceImportFile } = vi.hoisted(() => ({
  adoptImport: vi.fn(async () => undefined),
  decideImport: vi.fn(async () => undefined),
  dismissExactDuplicate: vi.fn(async () => undefined),
  getImportBatch: vi.fn<() => Promise<ImportBatch>>(),
  importMatches: vi.fn<() => Promise<ImportMatches>>(async () => ({
    profile_version: "import-match-v1",
    exact_live_duplicates: [],
    deleted_duplicates: [],
    applicability_only_redirect_document_id: null,
    family_candidates: [],
  })),
  listImportBatches: vi.fn<() => Promise<ImportBatch[]>>(async () => []),
  promoteImport: vi.fn(async () => undefined),
  replaceImportFile: vi.fn(async () => undefined),
}));
vi.mock("@/lib/import-workflow", async () => {
  const actual = await vi.importActual<typeof import("@/lib/import-workflow")>("@/lib/import-workflow");
  return {
    ...actual,
    adoptImport,
    decideImport,
    dismissExactDuplicate,
    getImportBatch,
    importMatches,
    importConfiguration: vi.fn(async () => configuration),
    listImportBatches,
    promoteImport,
    replaceImportFile,
  };
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function openRecentImports() {
  const toggle = await screen.findByRole("button", { name: /Recent imports/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
}

describe("ImportWorkflow", () => {
  it("presents the streamlined six-stage flow before upload", async () => {
    render(<ImportWorkflow workspacePublicId="workspace-1" />);

    await waitFor(() => expect(screen.getByText("Add documents")).toBeTruthy());
    for (const stage of ["Select", "Stage", "Verify", "Match", "Review", "Index"]) {
      expect(screen.getByText(stage)).toBeTruthy();
    }
    expect(screen.queryByText("Promote")).toBeNull();
    expect(screen.getByText(/before indexing begins/)).toBeTruthy();
  });

  it("validates a source locally and makes the staging action explicit", async () => {
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await waitFor(() => expect(screen.getByLabelText(/choose files/i)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(/choose files/i), {
      target: { files: [new File(["source"], "Medication policy.pdf", { type: "application/pdf" })] },
    });

    expect(screen.getByText("Medication policy.pdf")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Stage and verify document/ })).toBeTruthy();
  });

  it("reports only the honest coarse progress available after promotion", async () => {
    listImportBatches.mockResolvedValueOnce([{
      public_id: "batch-1",
      status: "open",
      retention_expires_at: "2026-09-07T12:00:00Z",
      created_at: "2026-08-31T12:00:00Z",
      items: [
        {
          public_id: "item-queued", filename: "Queued.pdf", declared_media_type: "application/pdf", size_bytes: 100,
          preflight_status: "verified", preflight_rejection_reason: null, match_status: "resolved", decision_ready: true,
          promotion: { public_id: "promotion-queued", status: "committed", reason: null },
          document: { public_id: "document-queued", status: "pending" },
        },
        {
          public_id: "item-processing", filename: "Processing.pdf", declared_media_type: "application/pdf", size_bytes: 100,
          preflight_status: "verified", preflight_rejection_reason: null, match_status: "resolved", decision_ready: true,
          promotion: { public_id: "promotion-processing", status: "committed", reason: null },
          document: { public_id: "document-processing", status: "processing" },
        },
        {
          public_id: "item-indexed", filename: "Indexed.pdf", declared_media_type: "application/pdf", size_bytes: 100,
          preflight_status: "verified", preflight_rejection_reason: null, match_status: "resolved", decision_ready: true,
          promotion: { public_id: "promotion-indexed", status: "committed", reason: null },
          document: { public_id: "document-indexed", status: "indexed" },
        },
      ],
    }]);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /3 documents/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /3 documents/ }));

    expect(screen.getAllByText("Indexing").length).toBeGreaterThan(0);
    expect(screen.getByText("Already added (1)")).toBeTruthy();
    expect(screen.getAllByText(/Indexing is continuing automatically/)).toHaveLength(2);
    expect(screen.queryByText(/Stage \d of 6/)).toBeNull();
  });

  it("offers an explicit revised-decision adoption action for a terminal conflict", async () => {
    const conflicted: ImportBatch = {
      public_id: "batch-conflict",
      status: "open",
      retention_expires_at: "2026-09-07T12:00:00Z",
      created_at: "2026-08-31T12:00:00Z",
      items: [{
        public_id: "item-conflict", filename: "Controlled drugs.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "verified", preflight_rejection_reason: null, match_status: "resolved", decision_ready: true,
        promotion: { public_id: "promotion-conflict", status: "conflict", reason: "authorization_changed" },
        document: null,
      }],
    };
    listImportBatches.mockResolvedValueOnce([conflicted]);
    getImportBatch.mockResolvedValue(conflicted);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review and resolve" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Review and resolve Controlled drugs.pdf" })).toBeTruthy());
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save and resolve" }));

    await waitFor(() => expect(adoptImport).toHaveBeenCalledWith(
      "workspace-1",
      "batch-conflict",
      "item-conflict",
      expect.objectContaining({ family: { mode: "new", title: "Controlled drugs" } }),
    ));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("requires an explicit applicability choice and supports multiple registered locations", async () => {
    const reviewable: ImportBatch = {
      public_id: "batch-applicability",
      status: "open",
      retention_expires_at: "2026-11-28T12:00:00Z",
      created_at: "2026-11-21T12:00:00Z",
      items: [{
        public_id: "item-applicability", filename: "Site procedure.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", decision_ready: false,
        promotion: null, document: null,
      }],
    };
    listImportBatches.mockResolvedValueOnce([reviewable]);
    getImportBatch.mockResolvedValue(reviewable);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review document" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Where does this document apply?" })).toBeTruthy());
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Selected registered locations/));
    const save = screen.getByRole("button", { name: "Save review" });
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByLabelText("Cedar House"));
    fireEvent.click(screen.getByLabelText("Oakfield"));
    expect(save.hasAttribute("disabled")).toBe(false);
  });

  it("keeps reviewed documents available until the batch review is explicitly finished", async () => {
    const reviewable: ImportBatch = {
      public_id: "batch-auto-index",
      status: "open",
      retention_expires_at: "2026-11-28T12:00:00Z",
      created_at: "2026-11-21T12:00:00Z",
      items: [{
        public_id: "item-auto-index", filename: "Medication policy.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", decision_ready: false,
        promotion: null, document: null,
      }],
    };
    const definition = {
      family: { mode: "new" as const, title: "Medication policy" },
      metadata: { category_public_id: null, description: "Reviewed description", owner_user_public_id: "owner-1", publisher_label: null, review_due_date: null, source_url: null, tag_public_ids: [] },
      applicability: { location_public_ids: [] },
      effective_from: "2026-11-22",
    };
    const reviewed: ImportBatch = {
      ...reviewable,
      summary: { state: "ready_to_finish", total: 1, added: 0, skipped: 0, checking: 0, waiting_for_review: 0, reviewed: 1, processing: 1, needs_attention: 0, previous_attempts: 0 },
      items: [{ ...reviewable.items[0], decision_ready: true, match_status: "resolved", decision_definition: definition }],
    };
    const indexing: ImportBatch = {
      ...reviewable,
      summary: { state: "indexing", total: 1, added: 0, skipped: 0, checking: 0, waiting_for_review: 0, reviewed: 0, processing: 1, needs_attention: 0, previous_attempts: 0 },
      items: [{ ...reviewed.items[0], promotion: { public_id: "promotion-1", status: "reserved", reason: null } }],
    };
    listImportBatches.mockResolvedValueOnce([reviewable]);
    getImportBatch.mockResolvedValueOnce(reviewed).mockResolvedValueOnce(indexing);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review document" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save review" }));

    await waitFor(() => expect(decideImport).toHaveBeenCalledWith(
      "workspace-1", "batch-auto-index", "item-auto-index", expect.objectContaining({ family: { mode: "new", title: "Medication policy" } }),
    ));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(promoteImport).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "All documents reviewed" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Review again" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Review again Medication policy.pdf" })).toBeTruthy());
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("Reviewed description");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Finish review and add documents" }));
    await waitFor(() => expect(promoteImport).toHaveBeenCalledWith("workspace-1", "batch-auto-index", "item-auto-index"));
  });

  it("does not silently select a weak family match as a new version", async () => {
    const reviewable: ImportBatch = {
      public_id: "batch-weak-match", status: "open", retention_expires_at: "2026-11-28T12:00:00Z", created_at: "2026-11-21T12:00:00Z",
      items: [{
        public_id: "item-weak-match", filename: "Infection prevention control.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", decision_ready: false, promotion: null, document: null,
      }],
    };
    listImportBatches.mockResolvedValueOnce([reviewable]);
    getImportBatch.mockResolvedValue(reviewable);
    importMatches.mockResolvedValueOnce({
      profile_version: "import-match-v1", exact_live_duplicates: [], deleted_duplicates: [], applicability_only_redirect_document_id: null,
      family_candidates: [{ family_id: "data-protection", title: "Data protection standard", score_basis_points: 6300, current_effective_from: "2026-11-25T00:00:00Z" }],
    });
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review document" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());

    expect((screen.getByLabelText("Create a new document") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Add as a new version of Data protection standard") as HTMLInputElement).checked).toBe(false);
  });

  it("closes the review modal from its top-right close control", async () => {
    const reviewable: ImportBatch = {
      public_id: "batch-close-review",
      status: "open",
      retention_expires_at: "2026-11-28T12:00:00Z",
      created_at: "2026-11-21T12:00:00Z",
      items: [{
        public_id: "item-close-review", filename: "Fire procedure.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", decision_ready: false,
        promotion: null, document: null,
      }],
    };
    listImportBatches.mockResolvedValueOnce([reviewable]);
    getImportBatch.mockResolvedValue(reviewable);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review document" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the existing document or removes an exact duplicate without offering replacement", async () => {
    const duplicate: ImportBatch = {
      public_id: "batch-duplicate",
      status: "open",
      retention_expires_at: "2026-09-07T12:00:00Z",
      created_at: "2026-08-31T12:00:00Z",
      items: [{
        public_id: "item-duplicate", filename: "Policy.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", decision_ready: false,
        promotion: null, document: null,
      }],
    };
    listImportBatches.mockResolvedValueOnce([duplicate]);
    getImportBatch.mockResolvedValue(duplicate);
    importMatches.mockResolvedValueOnce({
      profile_version: "import-match-v1",
      exact_live_duplicates: [{ document_id: "document-existing", family_id: "family-existing", status: "indexed" }],
      deleted_duplicates: [],
      applicability_only_redirect_document_id: null,
      family_candidates: [],
    });
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review document" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Duplicate found" })).toBeTruthy());
    const existingDocument = screen.getByRole("link", { name: "Open existing document" });
    expect(existingDocument.getAttribute("href")).toBe("/source-preview/workspaces/workspace-1/documents/document-existing");
    expect(existingDocument.getAttribute("target")).toBe("_blank");
    expect(existingDocument.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByLabelText("Choose corrected file")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove from this import" }));

    await waitFor(() => expect(dismissExactDuplicate).toHaveBeenCalledWith("workspace-1", "batch-duplicate", "item-duplicate"));
    expect(replaceImportFile).not.toHaveBeenCalled();
  });

  it("offers a replacement only when source verification rejected the file", async () => {
    const rejected: ImportBatch = {
      public_id: "batch-rejected", status: "open", retention_expires_at: "2026-12-09T12:00:00Z", created_at: "2026-12-02T12:00:00Z",
      items: [{
        public_id: "item-rejected", filename: "Broken.pdf", declared_media_type: "application/pdf", size_bytes: 100,
        preflight_status: "rejected", preflight_rejection_reason: "checksum_mismatch", match_status: "pending", decision_ready: false,
        promotion: null, document: null,
      }],
    };
    listImportBatches.mockResolvedValueOnce([rejected]);
    getImportBatch.mockResolvedValue(rejected);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /1 document/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /1 document/ }));
    const corrected = new File(["corrected"], "Corrected.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Choose a replacement file"), { target: { files: [corrected] } });

    await waitFor(() => expect(replaceImportFile).toHaveBeenCalledWith(
      "workspace-1", "batch-rejected", "item-rejected", corrected, expect.any(Function),
    ));
  });

  it("collapses replaced and removed attempts instead of rendering full duplicate cards", async () => {
    const history: ImportBatch = {
      public_id: "batch-history", status: "open", retention_expires_at: "2026-12-09T12:00:00Z", created_at: "2026-12-02T12:00:00Z",
      items: [
        { public_id: "item-replaced", filename: "Policy.pdf", declared_media_type: "application/pdf", size_bytes: 100, preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", replaced_by_import_item_public_id: "item-current", decision_ready: false, promotion: null, document: null },
        { public_id: "item-removed", filename: "Policy.pdf", declared_media_type: "application/pdf", size_bytes: 100, preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", dismissed_at: "2026-12-02T12:05:00Z", dismissal_reason: "exact_duplicate", decision_ready: false, promotion: null, document: null },
        { public_id: "item-current", filename: "Corrected.pdf", declared_media_type: "application/pdf", size_bytes: 100, preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", decision_ready: false, promotion: null, document: null },
      ],
    };
    listImportBatches.mockResolvedValueOnce([history]);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /2 documents/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /2 documents/ }));
    expect(screen.getByText("Previous attempts (2)")).toBeTruthy();
    expect(screen.getByText("Corrected.pdf")).toBeTruthy();
  });

  it("shows a clear final state with an expandable secure summary", async () => {
    const complete: ImportBatch = {
      public_id: "batch-complete", status: "resolved", retention_expires_at: "2026-12-09T12:00:00Z", created_at: "2026-12-02T12:00:00Z",
      summary: { state: "complete", total: 2, added: 1, skipped: 1, checking: 0, waiting_for_review: 0, reviewed: 0, processing: 0, needs_attention: 0, previous_attempts: 0 },
      items: [
        { public_id: "item-added", filename: "Safeguarding.pdf", declared_media_type: "application/pdf", size_bytes: 100, preflight_status: "verified", preflight_rejection_reason: null, match_status: "resolved", decision_ready: true, promotion: { public_id: "promotion-added", status: "committed", reason: null }, document: { public_id: "document-added", status: "indexed", added_at: "2026-12-02T10:30:00Z" } },
        { public_id: "item-skipped", filename: "Duplicate.pdf", declared_media_type: "application/pdf", size_bytes: 100, preflight_status: "verified", preflight_rejection_reason: null, match_status: "pending", dismissed_at: "2026-12-02T10:31:00Z", dismissal_reason: "exact_duplicate", decision_ready: false, promotion: null, document: null },
      ],
    };
    listImportBatches.mockResolvedValueOnce([complete]);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /2 documents/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /2 documents/ }));
    expect(screen.getByRole("heading", { name: "Import complete" })).toBeTruthy();
    expect(screen.getByText("1 added to the library · 1 skipped.")).toBeTruthy();
    expect(screen.getByText("View summary")).toBeTruthy();
    expect(screen.getByRole("link", { name: "View library" }).getAttribute("href")).toBe("/app/workspaces/workspace-1/documents");
  });

  it("moves directly to the next document after saving a review", async () => {
    const item = (id: string, filename: string) => ({
      public_id: id, filename, declared_media_type: "application/pdf", size_bytes: 100,
      preflight_status: "verified" as const, preflight_rejection_reason: null, match_status: "pending" as const,
      decision_ready: false, promotion: null, document: null,
    });
    const initial: ImportBatch = {
      public_id: "batch-sequence", status: "open", retention_expires_at: "2026-12-09T12:00:00Z", created_at: "2026-12-02T12:00:00Z",
      items: [item("item-first", "First.pdf"), item("item-second", "Second.pdf")],
    };
    const updated: ImportBatch = {
      ...initial,
      items: [{ ...item("item-first", "First.pdf"), decision_ready: true, match_status: "resolved" }, item("item-second", "Second.pdf")],
    };
    listImportBatches.mockResolvedValueOnce([initial]);
    getImportBatch.mockResolvedValue(updated);
    render(<ImportWorkflow workspacePublicId="workspace-1" />);
    await openRecentImports();

    await waitFor(() => expect(screen.getByRole("button", { name: /2 documents/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /2 documents/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Review document" })[0]);
    await waitFor(() => expect(screen.getByText("Reviewing document 1 of 2")).toBeTruthy());
    expect((screen.getByLabelText("Family title") as HTMLInputElement).value).toBe("First");
    fireEvent.click(screen.getByRole("button", { name: "Review next document" }));
    await waitFor(() => expect(screen.getByText("Reviewing document 2 of 2")).toBeTruthy());
    expect((screen.getByLabelText("Family title") as HTMLInputElement).value).toBe("Second");
    fireEvent.click(screen.getByRole("button", { name: "Review previous document" }));
    await waitFor(() => expect(screen.getByText("Reviewing document 1 of 2")).toBeTruthy());
    expect((screen.getByLabelText("Family title") as HTMLInputElement).value).toBe("First");
    fireEvent.click(screen.getByRole("button", { name: "Save review" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Review Second.pdf" })).toBeTruthy());
    expect(screen.getByText("Reviewing document 2 of 2")).toBeTruthy();
    expect((screen.getByLabelText("Family title") as HTMLInputElement).value).toBe("Second");
    fireEvent.click(screen.getByRole("button", { name: "Review previous document" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Review again First.pdf" })).toBeTruthy());
    expect(screen.getByText("Reviewing document 1 of 2")).toBeTruthy();
  });
});
