<?php

declare(strict_types=1);

namespace App\Actions\Imports;

use App\Enums\DocumentGovernanceEventKey;
use App\Enums\DocumentStatus;
use App\Enums\ImportBatchStatus;
use App\Enums\ImportPreflightStatus;
use App\Enums\PromotionAttemptStatus;
use App\Models\Document;
use App\Models\ImportBatch;
use App\Models\ImportItem;
use App\Models\PromotionAttempt;
use App\Support\Documents\RecordDocumentGovernanceEvent;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

final readonly class RecordImportBatchProcessingOutcome
{
    public function __construct(private RecordDocumentGovernanceEvent $events) {}

    public function forDocument(Document|int $document): void
    {
        $documentId = $document instanceof Document ? $document->id : $document;
        $item = ImportItem::query()
            ->whereHas('promotionAttempts', fn ($query) => $query->where('committed_document_id', $documentId))
            ->first();

        if ($item instanceof ImportItem) {
            $this->forItem($item);
        }
    }

    public function forPromotionAttempt(PromotionAttempt $attempt): void
    {
        $item = $attempt->item()->first();
        if ($item instanceof ImportItem) {
            $this->forItem($item);
        }
    }

    public function forItem(ImportItem $item): void
    {
        $batch = $item->batch()->first();
        if ($batch instanceof ImportBatch) {
            $this->handle($batch);
        }
    }

    public function handle(ImportBatch $batch): void
    {
        DB::transaction(function () use ($batch): void {
            $locked = ImportBatch::query()
                ->with(['initiatedBy', 'workspace'])
                ->lockForUpdate()
                ->findOrFail($batch->id);
            $allItems = $locked->items()->with('promotionAttempts.committedDocument')->get();
            $items = $allItems->whereNull('replaced_by_import_item_id')->whereNull('dismissed_at')->values();
            $skippedCount = $allItems->whereNull('replaced_by_import_item_id')->whereNotNull('dismissed_at')->count();

            if ($allItems->isEmpty()) {
                return;
            }
            if ($items->contains(fn (ImportItem $item): bool => $item->preflight_status === ImportPreflightStatus::Pending)) {
                return;
            }

            $exceptionCount = $items->filter(fn (ImportItem $item): bool => $this->needsAttention($item))->count();
            if ($exceptionCount > 0) {
                $this->events->record(
                    $locked->workspace,
                    DocumentGovernanceEventKey::ImportBatchCompletedWithExceptions,
                    $locked->public_id,
                    $locked->public_id.':attention',
                    $this->payload($locked, $items, $skippedCount, $exceptionCount),
                );

                return;
            }

            $complete = $items->isEmpty()
                ? $skippedCount > 0
                : $items->every(fn (ImportItem $item): bool => $this->isIndexed($item));
            if (! $complete) {
                return;
            }

            if ($locked->status !== ImportBatchStatus::Resolved) {
                $locked->forceFill(['status' => ImportBatchStatus::Resolved])->save();
            }
            $this->events->record(
                $locked->workspace,
                DocumentGovernanceEventKey::ImportBatchCompleted,
                $locked->public_id,
                $locked->public_id.':completed',
                $this->payload($locked, $items, $skippedCount, 0),
            );
        });
    }

    private function needsAttention(ImportItem $item): bool
    {
        if ($item->preflight_status === ImportPreflightStatus::Rejected) {
            return true;
        }
        $attempt = $item->promotionAttempts->sortByDesc('id')->first();
        if ($attempt instanceof PromotionAttempt && in_array($attempt->status, [
            PromotionAttemptStatus::Conflict,
            PromotionAttemptStatus::Failed,
            PromotionAttemptStatus::Abandoned,
            PromotionAttemptStatus::Expired,
        ], true)) {
            return true;
        }

        return $attempt?->committedDocument?->status === DocumentStatus::Failed;
    }

    private function isIndexed(ImportItem $item): bool
    {
        $attempt = $item->promotionAttempts->sortByDesc('id')->first();

        return $attempt instanceof PromotionAttempt
            && $attempt->status === PromotionAttemptStatus::Committed
            && $attempt->committedDocument?->status === DocumentStatus::Indexed;
    }

    /** @param Collection<int, ImportItem> $items @return array<string, bool|int|string|null> */
    private function payload(ImportBatch $batch, Collection $items, int $skippedCount, int $exceptionCount): array
    {
        return [
            'initiating_user_public_id' => $batch->initiatedBy?->public_id,
            'approval_required' => false,
            'item_count' => $items->count() + $skippedCount,
            'added_count' => $items->filter(fn (ImportItem $item): bool => $this->isIndexed($item))->count(),
            'skipped_count' => $skippedCount,
            'exception_count' => $exceptionCount,
            'target_kind' => 'import_batch',
            'target_public_id' => $batch->public_id,
            'target_display_label' => ($items->count() + $skippedCount).' document import',
        ];
    }
}
