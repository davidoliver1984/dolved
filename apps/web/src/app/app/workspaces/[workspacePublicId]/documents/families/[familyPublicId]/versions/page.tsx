import { notFound } from "next/navigation";
import { DocumentFamilyDetail } from "@/components/DocumentFamilyDetail";
import { initialDocumentFamilyDetail, userWorkspace } from "@/lib/server-api";

export default async function DocumentFamilyVersionsPage({ params }: Readonly<{ params: Promise<{ familyPublicId: string; workspacePublicId: string }> }>) {
  const { familyPublicId, workspacePublicId } = await params;
  const workspace = await userWorkspace(workspacePublicId);
  if (!workspace || workspace.role === "member") notFound();
  const detail = await initialDocumentFamilyDetail(workspacePublicId, familyPublicId);
  if (!detail) notFound();
  return <DocumentFamilyDetail detail={detail} workspacePublicId={workspacePublicId} />;
}
