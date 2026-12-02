<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Enums\ChecksumVerificationStatus;
use App\Enums\DocumentStatus;
use App\Enums\ImportBatchStatus;
use App\Enums\ImportMatchStatus;
use App\Enums\ImportPreflightStatus;
use App\Models\Document;
use App\Models\DocumentFamily;
use App\Models\ImportBatch;
use App\Models\ImportItem;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceMembership;
use App\Services\Documents\ImportStagingStorage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

final class ImportWorkflowApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_administrator_can_create_a_private_import_batch_and_resume_it(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        $storage = $this->mock(ImportStagingStorage::class);
        $storage->shouldReceive('createUploadRequest')->twice()->andReturn([
            'url' => 'http://object-storage.test/staged',
            'method' => 'PUT',
            'headers' => ['Content-Type' => 'application/pdf'],
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
        ]);

        $response = $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [
                ['filename' => 'Medication policy.pdf', 'media_type' => 'application/pdf', 'size_bytes' => 1200],
                ['filename' => 'Safeguarding policy.pdf', 'media_type' => 'application/pdf', 'size_bytes' => 2400],
            ],
        ]);

        $response->assertCreated()
            ->assertJsonCount(2, 'data.batch.items')
            ->assertJsonCount(2, 'data.uploads')
            ->assertJsonMissingPath('data.batch.items.0.staged_object_key')
            ->assertJsonMissingPath('data.batch.workspace_id');
        $batchId = $response->json('data.batch.public_id');

        $this->actingAs($user)->getJson("{$this->importsUrl($workspace)}/{$batchId}")
            ->assertOk()->assertJsonPath('data.public_id', $batchId)
            ->assertJsonPath('data.items.0.preflight_status', 'pending');
        $this->assertDatabaseCount('import_batches', 1);
        $this->assertDatabaseCount('import_items', 2);
    }

    public function test_configuration_is_bounded_and_cross_workspace_batches_are_concealed(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        [, $other] = $this->memberWorkspace();
        $batch = ImportBatch::query()->create([
            'public_id' => fake()->uuid(),
            'workspace_id' => $other->id,
            'initiated_by_user_id' => $other->created_by_user_id,
            'status' => ImportBatchStatus::Open,
            'retention_expires_at' => now()->addDays(7),
        ]);

        $this->actingAs($user)->getJson("{$this->importsUrl($workspace)}/configuration")
            ->assertOk()
            ->assertJsonPath('data.retention_days', 7)
            ->assertJsonMissingPath('data.staging_disk')
            ->assertJsonMissingPath('data.review_options.owners.0.email');
        $this->actingAs($user)->getJson("{$this->importsUrl($workspace)}/{$batch->public_id}")
            ->assertNotFound();
    }

    public function test_invalid_files_fail_before_any_import_identity_is_created(): void
    {
        [$user, $workspace] = $this->memberWorkspace();

        $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [['filename' => 'unsafe.csv', 'media_type' => 'text/csv', 'size_bytes' => 10]],
        ])->assertUnprocessable()->assertJsonValidationErrors(['files.0.media_type']);

        $this->assertDatabaseCount('import_batches', 0);
        $this->assertDatabaseCount('import_items', 0);
    }

    public function test_rejected_source_can_be_replaced_once_inside_the_same_batch(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        $storage = $this->mock(ImportStagingStorage::class);
        $storage->shouldReceive('createUploadRequest')->twice()->andReturn([
            'url' => 'http://object-storage.test/staged',
            'method' => 'PUT',
            'headers' => ['Content-Type' => 'text/plain'],
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
        ]);

        $created = $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [['filename' => 'Policy.txt', 'media_type' => 'text/plain', 'size_bytes' => 100]],
        ])->assertCreated();
        $batchId = $created->json('data.batch.public_id');
        $originalId = $created->json('data.batch.items.0.public_id');
        ImportItem::query()->where('public_id', $originalId)->update([
            'preflight_status' => ImportPreflightStatus::Rejected->value,
            'preflight_rejection_reason' => 'corrupt_structure',
        ]);

        $replacement = $this->actingAs($user)->postJson("{$this->importsUrl($workspace)}/{$batchId}/items/{$originalId}/replacements", [
            'filename' => 'Policy corrected.txt',
            'media_type' => 'text/plain',
            'size_bytes' => 110,
        ])->assertCreated();

        $replacementId = $replacement->json('data.item_public_id');
        $this->actingAs($user)->getJson("{$this->importsUrl($workspace)}/{$batchId}")
            ->assertOk()
            ->assertJsonPath('data.items.0.replaced_by_import_item_public_id', $replacementId)
            ->assertJsonPath('data.items.1.public_id', $replacementId);
        $this->assertDatabaseCount('import_items', 2);
    }

    public function test_verified_source_cannot_create_replacement_lineage(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        $storage = $this->mock(ImportStagingStorage::class);
        $storage->shouldReceive('createUploadRequest')->once()->andReturn([
            'url' => 'http://object-storage.test/staged',
            'method' => 'PUT',
            'headers' => ['Content-Type' => 'text/plain'],
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
        ]);

        $created = $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [['filename' => 'Policy.txt', 'media_type' => 'text/plain', 'size_bytes' => 100]],
        ])->assertCreated();
        $batchId = $created->json('data.batch.public_id');
        $itemId = $created->json('data.batch.items.0.public_id');
        ImportItem::query()->where('public_id', $itemId)->update([
            'source_checksum_sha256' => str_repeat('a', 64),
            'media_type' => 'text/plain',
            'size_bytes' => 100,
            'preflight_status' => ImportPreflightStatus::Verified->value,
        ]);

        $this->actingAs($user)->postJson("{$this->importsUrl($workspace)}/{$batchId}/items/{$itemId}/replacements", [
            'filename' => 'Policy.txt',
            'media_type' => 'text/plain',
            'size_bytes' => 100,
        ])->assertConflict()->assertJsonPath('error.code', 'replacement_not_eligible');

        $this->assertDatabaseCount('import_items', 1);
        $this->assertNull(ImportItem::query()->where('public_id', $itemId)->value('replaced_by_import_item_id'));
    }

    public function test_saved_review_remains_visible_and_ready_for_explicit_batch_finish(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        $storage = $this->mock(ImportStagingStorage::class);
        $storage->shouldReceive('createUploadRequest')->once()->andReturn([
            'url' => 'http://object-storage.test/staged',
            'method' => 'PUT',
            'headers' => ['Content-Type' => 'application/pdf'],
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
        ]);
        $created = $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [['filename' => 'Medication policy.pdf', 'media_type' => 'application/pdf', 'size_bytes' => 100]],
        ])->assertCreated();
        $batchId = $created->json('data.batch.public_id');
        $itemId = $created->json('data.batch.items.0.public_id');
        ImportItem::query()->where('public_id', $itemId)->update([
            'source_checksum_sha256' => str_repeat('d', 64),
            'media_type' => 'application/pdf',
            'size_bytes' => 100,
            'preflight_status' => ImportPreflightStatus::Verified->value,
        ]);
        $definition = [
            'family' => ['mode' => 'new', 'title' => 'Medication policy'],
            'metadata' => [
                'category_public_id' => null,
                'description' => 'Reviewed description',
                'owner_user_public_id' => $user->public_id,
                'publisher_label' => null,
                'review_due_date' => null,
                'source_url' => null,
                'tag_public_ids' => [],
            ],
            'applicability' => ['location_public_ids' => []],
            'effective_from' => now()->toDateString(),
        ];

        $this->actingAs($user)->postJson("{$this->importsUrl($workspace)}/{$batchId}/items/{$itemId}/decision", [
            'definition' => $definition,
        ])->assertCreated();

        $this->actingAs($user)->getJson("{$this->importsUrl($workspace)}/{$batchId}")
            ->assertOk()
            ->assertJsonPath('data.summary.state', 'ready_to_finish')
            ->assertJsonPath('data.summary.reviewed', 1)
            ->assertJsonPath('data.summary.waiting_for_review', 0)
            ->assertJsonPath('data.items.0.decision_ready', true)
            ->assertJsonPath('data.items.0.decision_definition.family.title', 'Medication policy')
            ->assertJsonPath('data.items.0.decision_definition.metadata.description', 'Reviewed description')
            ->assertJsonPath('data.items.0.promotion', null);
    }

    public function test_exact_duplicate_can_be_removed_from_active_import_idempotently(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        $storage = $this->mock(ImportStagingStorage::class);
        $storage->shouldReceive('createUploadRequest')->once()->andReturn([
            'url' => 'http://object-storage.test/staged',
            'method' => 'PUT',
            'headers' => ['Content-Type' => 'application/pdf'],
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
        ]);
        $created = $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [['filename' => 'Policy.pdf', 'media_type' => 'application/pdf', 'size_bytes' => 100]],
        ])->assertCreated();
        $batchId = $created->json('data.batch.public_id');
        $itemId = $created->json('data.batch.items.0.public_id');
        $checksum = str_repeat('b', 64);
        ImportItem::query()->where('public_id', $itemId)->update([
            'source_checksum_sha256' => $checksum,
            'media_type' => 'application/pdf',
            'size_bytes' => 100,
            'preflight_status' => ImportPreflightStatus::Verified->value,
            'match_status' => ImportMatchStatus::Pending->value,
        ]);
        $family = DocumentFamily::factory()->for($workspace)->create();
        Document::factory()->for($workspace)->for($family, 'family')->create([
            'status' => DocumentStatus::Indexed,
            'source_checksum_sha256' => $checksum,
            'checksum_verification_status' => ChecksumVerificationStatus::Verified,
        ]);
        $url = "{$this->importsUrl($workspace)}/{$batchId}/items/{$itemId}/dismiss";

        $this->actingAs($user)->postJson($url)->assertOk()
            ->assertJsonPath('data.dismissal_reason', 'exact_duplicate');
        $this->actingAs($user)->postJson($url)->assertOk()
            ->assertJsonPath('data.dismissal_reason', 'exact_duplicate');
        $this->actingAs($user)->getJson("{$this->importsUrl($workspace)}/{$batchId}")->assertOk()
            ->assertJsonPath('data.items.0.dismissal_reason', 'exact_duplicate')
            ->assertJsonPath('data.status', 'resolved')
            ->assertJsonPath('data.summary.state', 'complete')
            ->assertJsonPath('data.summary.added', 0)
            ->assertJsonPath('data.summary.skipped', 1);
        $this->assertNotNull(ImportItem::query()->where('public_id', $itemId)->value('dismissed_at'));
        $this->assertDatabaseHas('document_governance_events', [
            'workspace_id' => $workspace->id,
            'event_key' => 'import.batch.completed',
            'correlation_id' => $batchId,
            'occurrence_key' => $batchId.':completed',
        ]);
    }

    public function test_non_duplicate_cannot_be_removed_as_an_exact_duplicate(): void
    {
        [$user, $workspace] = $this->memberWorkspace();
        $storage = $this->mock(ImportStagingStorage::class);
        $storage->shouldReceive('createUploadRequest')->once()->andReturn([
            'url' => 'http://object-storage.test/staged',
            'method' => 'PUT',
            'headers' => ['Content-Type' => 'text/plain'],
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
        ]);
        $created = $this->actingAs($user)->postJson($this->importsUrl($workspace), [
            'files' => [['filename' => 'Unique.txt', 'media_type' => 'text/plain', 'size_bytes' => 100]],
        ])->assertCreated();
        $batchId = $created->json('data.batch.public_id');
        $itemId = $created->json('data.batch.items.0.public_id');
        ImportItem::query()->where('public_id', $itemId)->update([
            'source_checksum_sha256' => str_repeat('c', 64),
            'media_type' => 'text/plain',
            'size_bytes' => 100,
            'preflight_status' => ImportPreflightStatus::Verified->value,
        ]);

        $this->actingAs($user)->postJson("{$this->importsUrl($workspace)}/{$batchId}/items/{$itemId}/dismiss")
            ->assertConflict()->assertJsonPath('error.code', 'exact_duplicate_required');

        $this->assertNull(ImportItem::query()->where('public_id', $itemId)->value('dismissed_at'));
    }

    /** @return array{User, Workspace} */
    private function memberWorkspace(): array
    {
        $user = User::factory()->create();
        $workspace = Workspace::factory()->create(['created_by_user_id' => $user->id]);
        WorkspaceMembership::factory()->for($workspace)->for($user)->admin()->create();

        return [$user, $workspace];
    }

    private function importsUrl(Workspace $workspace): string
    {
        return "/api/workspaces/{$workspace->public_id}/imports";
    }
}
