import { notFound } from "next/navigation";
import { FeedbackReport } from "@/components/FeedbackReport";
import { userWorkspace } from "@/lib/server-api";

export default async function FeedbackPage({ params }: Readonly<{ params: Promise<{ workspacePublicId: string }> }>) {
  const { workspacePublicId } = await params;
  const workspace = await userWorkspace(workspacePublicId);
  if (!workspace?.can_review_questions) notFound();
  return <FeedbackReport key={workspacePublicId} workspaceId={workspacePublicId} />;
}
