<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Actions\Imports\RecordImportBatchProcessingOutcome;
use App\Enums\DocumentStatus;
use App\Enums\ImportBatchStatus;
use App\Enums\ImportMatchStatus;
use App\Enums\ImportPreflightStatus;
use App\Enums\PromotionActorType;
use App\Enums\PromotionAttemptStatus;
use App\Enums\PromotionOperationKind;
use App\Models\Document;
use App\Models\DocumentFamily;
use App\Models\ImportBatch;
use App\Models\ImportDecisionSnapshot;
use App\Models\ImportItem;
use App\Models\PromotionAttempt;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceMembership;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Tests\TestCase;

final class ImportBatchCompletionTest extends TestCase
{
    use RefreshDatabase;

    public function test_batch_completes_only_after_every_committed_document_is_indexed(): void
    {
        Queue::fake();
        $user = User::factory()->create();
        $workspace = Workspace::factory()->create(['created_by_user_id' => $user->id]);
        WorkspaceMembership::factory()->for($workspace)->for($user)->admin()->create();
        $batch = ImportBatch::query()->create([
            'public_id' => (string) Str::uuid(),
            'workspace_id' => $workspace->id,
            'initiated_by_user_id' => $user->id,
            'status' => ImportBatchStatus::Open,
            'retention_expires_at' => now()->addDays(7),
        ]);
        $item = ImportItem::query()->create([
            'public_id' => (string) Str::uuid(),
            'import_batch_id' => $batch->id,
            'workspace_id' => $workspace->id,
            'staged_object_key' => 'imports/test/source',
            'source_filename' => 'Safeguarding.pdf',
            'declared_media_type' => 'application/pdf',
            'source_checksum_sha256' => str_repeat('a', 64),
            'media_type' => 'application/pdf',
            'size_bytes' => 100,
            'preflight_status' => ImportPreflightStatus::Verified,
            'match_status' => ImportMatchStatus::Resolved,
        ]);
        $canonical = '{}';
        $snapshot = ImportDecisionSnapshot::query()->create([
            'public_id' => (string) Str::uuid(),
            'import_item_id' => $item->id,
            'schema_version' => 1,
            'canonical_definition' => $canonical,
            'digest_sha256' => hash('sha256', $canonical),
            'actor_user_id' => $user->id,
        ]);
        $item->forceFill(['current_decision_snapshot_id' => $snapshot->id])->save();
        $family = DocumentFamily::factory()->for($workspace)->create(['owner_user_id' => $user->id]);
        $document = Document::factory()->for($workspace)->for($family, 'family')->create([
            'status' => DocumentStatus::Processing,
            'source_filename' => 'Safeguarding.pdf',
        ]);
        PromotionAttempt::query()->create([
            'public_id' => (string) Str::uuid(),
            'import_item_id' => $item->id,
            'workspace_id' => $workspace->id,
            'decision_snapshot_id' => $snapshot->id,
            'attempt_ordinal' => 1,
            'status' => PromotionAttemptStatus::Committed,
            'reserved_object_key' => 'documents/test/source',
            'actor_type' => PromotionActorType::Human,
            'actor_user_id' => $user->id,
            'operation_kind' => PromotionOperationKind::Promote,
            'client_idempotency_key' => 'completion-test',
            'request_digest_sha256' => str_repeat('b', 64),
            'committed_document_id' => $document->id,
        ]);

        $outcome = app(RecordImportBatchProcessingOutcome::class);
        $outcome->handle($batch);
        $this->assertSame(ImportBatchStatus::Open, $batch->refresh()->status);
        $this->assertDatabaseMissing('document_governance_events', ['correlation_id' => $batch->public_id]);

        $document->forceFill(['status' => DocumentStatus::Indexed])->save();
        $outcome->forDocument($document);
        $outcome->forDocument($document);

        $this->assertSame(ImportBatchStatus::Resolved, $batch->refresh()->status);
        $this->assertDatabaseCount('document_governance_events', 1);
        $this->assertDatabaseHas('document_governance_events', [
            'workspace_id' => $workspace->id,
            'event_key' => 'import.batch.completed',
            'correlation_id' => $batch->public_id,
            'occurrence_key' => $batch->public_id.':completed',
        ]);
    }
}
