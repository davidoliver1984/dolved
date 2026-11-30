<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\Document;
use App\Models\OrganisationalLocation;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceMembership;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class MemberKnowledgeScopeTest extends TestCase
{
    use RefreshDatabase;

    public function test_administrator_assigns_member_question_locations_and_server_enforces_them(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $workspace = Workspace::factory()->withOwner($owner)->create();
        $membership = WorkspaceMembership::factory()->for($workspace)->for($member)->member()->create();
        $riverside = OrganisationalLocation::factory()->for($workspace)->create(['name' => 'Riverside', 'kind' => 'site']);
        $oakfield = OrganisationalLocation::factory()->for($workspace)->create(['name' => 'Oakfield', 'kind' => 'site']);

        $this->actingAs($owner)->putJson(
            "/api/workspaces/{$workspace->public_id}/memberships/{$membership->public_id}/locations",
            ['location_public_ids' => [$riverside->public_id]],
        )->assertOk()->assertJsonPath('data.membership.locations.0.name', 'Riverside');

        $this->actingAs($member)->getJson("/api/workspaces/{$workspace->public_id}/chat-locations")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.public_id', $riverside->public_id);
        $this->postJson("/api/workspaces/{$workspace->public_id}/conversations", [
            'selected_location_id' => $oakfield->public_id,
        ])->assertNotFound();
        $riversideConversation = $this->postJson("/api/workspaces/{$workspace->public_id}/conversations", [
            'selected_location_id' => $riverside->public_id,
        ])->assertCreated()->assertJsonPath('data.site_context.name', 'Riverside')->json('data.public_id');
        $this->postJson("/api/workspaces/{$workspace->public_id}/conversations", [
            'selected_location_id' => null,
        ])->assertCreated()->assertJsonPath('data.site_context.name', 'Organisation-wide');

        $membership->assignedLocations()->detach($riverside->id);
        $this->postJson("/api/workspaces/{$workspace->public_id}/conversations/{$riversideConversation}/messages", [
            'message' => 'What is the local procedure?',
            'idempotency_key' => 'location-access-withdrawn-1',
        ])->assertNotFound();
    }

    public function test_member_can_open_universal_and_assigned_source_but_not_another_location_source(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $workspace = Workspace::factory()->withOwner($owner)->create();
        $membership = WorkspaceMembership::factory()->for($workspace)->for($member)->member()->create();
        $riverside = OrganisationalLocation::factory()->for($workspace)->create(['name' => 'Riverside', 'kind' => 'site']);
        $oakfield = OrganisationalLocation::factory()->for($workspace)->create(['name' => 'Oakfield', 'kind' => 'site']);
        $membership->assignedLocations()->attach($riverside->id, ['workspace_id' => $workspace->id]);

        $universal = Document::factory()->for($workspace)->create();
        $riversideDocument = Document::factory()->for($workspace)->create();
        $oakfieldDocument = Document::factory()->for($workspace)->create();
        $this->makeSpecific($riversideDocument, $riverside, $workspace->id);
        $this->makeSpecific($oakfieldDocument, $oakfield, $workspace->id);

        $this->actingAs($member)
            ->getJson("/api/workspaces/{$workspace->public_id}/documents/{$universal->public_id}")->assertOk();
        $this->getJson("/api/workspaces/{$workspace->public_id}/documents/{$riversideDocument->public_id}")->assertOk();
        $this->getJson("/api/workspaces/{$workspace->public_id}/documents/{$oakfieldDocument->public_id}")->assertForbidden();
    }

    public function test_ordinary_member_cannot_access_document_management_surfaces(): void
    {
        $member = User::factory()->create();
        $workspace = Workspace::factory()->withOwner()->create();
        WorkspaceMembership::factory()->for($workspace)->for($member)->member()->create();

        $this->actingAs($member)->getJson("/api/workspaces/{$workspace->public_id}/documents")->assertForbidden();
        $this->getJson("/api/workspaces/{$workspace->public_id}/document-library")->assertForbidden();
        $this->getJson("/api/workspaces/{$workspace->public_id}/document-metadata")->assertForbidden();
        $this->getJson("/api/workspaces/{$workspace->public_id}/imports/configuration")->assertForbidden();
        $this->getJson("/api/workspaces/{$workspace->public_id}/governance-actionable-work")->assertForbidden();
    }

    private function makeSpecific(Document $document, OrganisationalLocation $location, int $workspaceId): void
    {
        $snapshotId = DB::table('document_applicability_snapshots')->where('document_id', $document->id)->value('id');
        DB::table('document_applicability_snapshots')->where('id', $snapshotId)->update(['scope' => 'specific']);
        DB::table('document_applicability_locations')->insert([
            'workspace_id' => $workspaceId,
            'document_applicability_snapshot_id' => $snapshotId,
            'organisational_location_id' => $location->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
