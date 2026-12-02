import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DocumentSourcePane } from "@/components/DocumentSourcePane";
import { currentUser, initialWorkspaceDocument, platformAccess, userWorkspace } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Document preview",
  robots: { index: false, follow: false },
};

export default async function StandaloneDocumentSourcePage({ params }: Readonly<{ params: Promise<{ documentPublicId: string; workspacePublicId: string }> }>) {
  const access = await platformAccess();
  if (access.status === 401) redirect("/login");
  if (access.status === 403) redirect("/verify-email");
  if (!access.ok) throw new Error("The platform API is unavailable.");
  if (!await currentUser()) redirect("/login");

  const { documentPublicId, workspacePublicId } = await params;
  const [workspace, document] = await Promise.all([userWorkspace(workspacePublicId), initialWorkspaceDocument(workspacePublicId, documentPublicId)]);
  if (!workspace || !document || document.status !== "indexed") notFound();

  return <main className="min-h-screen bg-background p-4 sm:p-6"><DocumentSourcePane document={document} workspaceName={workspace.name} workspacePublicId={workspacePublicId} /></main>;
}
