import { notFound } from "next/navigation";
import { RoutedChatWorkspace } from "@/components/RoutedChatWorkspace";
import { userWorkspace, workspaceChatLocations } from "@/lib/server-api";

export default async function WorkspacePage({ params }: Readonly<{ params: Promise<{ workspacePublicId: string }> }>) {
  const { workspacePublicId } = await params;
  const workspace = await userWorkspace(workspacePublicId);
  if (!workspace) notFound();
  const locations = await workspaceChatLocations(workspacePublicId);
  return <RoutedChatWorkspace conversationId={null} locations={locations} workspaceId={workspace.public_id} workspaceName={workspace.name} />;
}
