import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionReviewAdministration } from "@/components/QuestionReviewAdministration";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

vi.mock("@/lib/api", () => ({
  createQuestionReviewSubject: vi.fn(),
  firstError: (error: unknown) => error instanceof Error ? error.message : "Request failed",
  questionReviewDetail: vi.fn(),
  questionReviewItems: vi.fn(async () => []),
  questionReviewKnowledgeGaps: vi.fn(async () => ({
    data: [{ public_id: "subject-fire", name: "Fire", status: "active", priority: "normal", question_count: 0, reviewed_count: 0, unresolved_count: 0, confirmed_gap_count: 0 }],
    description: "Reviewed findings",
  })),
  questionReviewPolicy: vi.fn(async () => ({ enabled: true, policy_version: "1", effective_from: "2026-12-02T00:00:00Z", review_from: "2026-12-02T00:00:00Z", retrospective_days: 0, can_manage: true, can_review: true, retrospective_default: "off" })),
  questionReviewPotentialGaps: vi.fn(async () => ({ data: [], description: "Potential content gaps" })),
  questionReviewSubjects: vi.fn(async () => [{ public_id: "subject-fire", name: "Fire", status: "active", priority: "normal" }]),
  updateQuestionReview: vi.fn(),
  updateQuestionReviewPolicy: vi.fn(),
}));

afterEach(cleanup);

describe("QuestionReviewAdministration", () => {
  it("stacks the three independently bordered supporting panels in the right column", async () => {
    render(<QuestionReviewAdministration workspaceId="workspace-1" />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Subjects" })).toBeTruthy());
    const subjectsCard = screen.getByRole("heading", { name: "Subjects" }).closest('[data-slot="card"]');
    const rightColumn = subjectsCard?.parentElement;
    expect(rightColumn).toBeTruthy();
    expect(rightColumn?.className).toContain("gap-5");
    expect(rightColumn?.getAttribute("data-slot")).toBeNull();
    expect(Array.from(rightColumn?.children ?? []).every((element) => element.getAttribute("data-slot") === "card")).toBe(true);
    expect(Array.from(rightColumn?.querySelectorAll('[data-slot="card-title"]') ?? []).map((element) => element.textContent)).toEqual([
      "Subjects",
      "Potential content gaps",
      "Reviewed findings",
    ]);
  });
});

it("opens a Feedback link through the purpose-audited detail request", async () => {
  const { questionReviewDetail } = await import("@/lib/api");
  vi.mocked(questionReviewDetail).mockRejectedValueOnce(new Error("Run unavailable"));
  render(<QuestionReviewAdministration workspaceId="workspace-1" initialRun="run-1" />);
  expect(await screen.findByText("Run unavailable")).toBeTruthy();
  expect(questionReviewDetail).toHaveBeenCalledWith("workspace-1", "run-1", "Investigate answer feedback");
});
