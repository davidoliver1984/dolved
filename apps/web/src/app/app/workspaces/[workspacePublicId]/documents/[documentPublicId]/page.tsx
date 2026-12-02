import { notFound } from "next/navigation";
import { DocumentSourcePane } from "@/components/DocumentSourcePane";
import { initialWorkspaceDocument, userWorkspace } from "@/lib/server-api";

export default async function DocumentSourcePage({ params }: Readonly<{ params: Promise<{ documentPublicId: string; workspacePublicId: string }> }>) {
  const { documentPublicId, workspacePublicId } = await params;
  const [workspace, document] = await Promise.all([userWorkspace(workspacePublicId), initialWorkspaceDocument(workspacePublicId, documentPublicId)]);
  if (!workspace || !document || document.status !== "indexed") notFound();
  return <DocumentSourcePane document={document} workspaceName={workspace.name} workspacePublicId={workspacePublicId} />;
}
