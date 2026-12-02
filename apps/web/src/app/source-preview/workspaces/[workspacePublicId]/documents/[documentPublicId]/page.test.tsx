import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { currentUserMock, initialWorkspaceDocumentMock, notFoundMock, platformAccessMock, redirectMock, userWorkspaceMock } = vi.hoisted(() => ({
  currentUserMock: vi.fn(),
  initialWorkspaceDocumentMock: vi.fn(),
  notFoundMock: vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }),
  platformAccessMock: vi.fn(),
  redirectMock: vi.fn(() => { throw new Error("NEXT_REDIRECT"); }),
  userWorkspaceMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: notFoundMock, redirect: redirectMock }));
vi.mock("@/lib/server-api", () => ({
  currentUser: currentUserMock,
  initialWorkspaceDocument: initialWorkspaceDocumentMock,
  platformAccess: platformAccessMock,
  userWorkspace: userWorkspaceMock,
}));

import StandaloneDocumentSourcePage from "./page";

const params = Promise.resolve({ workspacePublicId: "workspace-1", documentPublicId: "document-1" });
const document = {
  public_id: "document-1", source_filename: "Medication procedure.pdf", media_type: "application/pdf", size_bytes: 2048,
  status: "indexed", governance_status: "approved", failure_category: null, failure_message: null, extraction_warnings: [],
  capabilities: { retry: false, delete: true }, created_at: "2026-08-21T10:00:00Z", updated_at: "2026-08-21T10:00:00Z",
};

describe("standalone document source route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    platformAccessMock.mockResolvedValue({ ok: true, status: 200 });
    currentUserMock.mockResolvedValue({ public_id: "user-1" });
    userWorkspaceMock.mockResolvedValue({ public_id: "workspace-1", name: "Alderbridge", role: "owner" });
    initialWorkspaceDocumentMock.mockResolvedValue(document);
  });

  it("renders the authorised source pane without application navigation", async () => {
    render(await StandaloneDocumentSourcePage({ params }));
    expect(screen.getByRole("heading", { name: "Medication procedure.pdf", level: 1 })).toBeTruthy();
    expect(screen.getByTitle("Source: Medication procedure.pdf")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("redirects an unauthenticated visitor before loading the document", async () => {
    platformAccessMock.mockResolvedValue({ ok: false, status: 401 });
    await expect(StandaloneDocumentSourcePage({ params })).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith("/login");
    expect(initialWorkspaceDocumentMock).not.toHaveBeenCalled();
  });

  it("conceals an inaccessible document", async () => {
    initialWorkspaceDocumentMock.mockResolvedValue(null);
    await expect(StandaloneDocumentSourcePage({ params })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalledOnce();
  });
});
