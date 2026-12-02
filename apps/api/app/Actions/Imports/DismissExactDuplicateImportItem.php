<?php

declare(strict_types=1);

namespace App\Actions\Imports;

use App\Enums\ImportBatchStatus;
use App\Exceptions\ImportPreflightException;
use App\Models\ImportBatch;
use App\Models\ImportItem;
use App\Models\User;
use App\Models\Workspace;
use Illuminate\Support\Facades\DB;

final readonly class DismissExactDuplicateImportItem
{
    public function __construct(
        private AssessImportItemMatches $matches,
        private RecordImportBatchProcessingOutcome $batchOutcome,
    ) {}

    public function handle(Workspace $workspace, ImportItem $item, User $actor): ImportItem
    {
        $dismissed = DB::transaction(function () use ($workspace, $item, $actor): ImportItem {
            $batch = ImportBatch::query()->lockForUpdate()->findOrFail($item->import_batch_id);
            $locked = ImportItem::query()->lockForUpdate()->findOrFail($item->id);

            if ($locked->dismissed_at !== null) {
                return $locked;
            }
            if ($locked->workspace_id !== $workspace->id
                || $batch->workspace_id !== $workspace->id
                || $batch->status !== ImportBatchStatus::Open
                || $batch->retention_expires_at->isPast()
                || $locked->replaced_by_import_item_id !== null
                || $locked->promotionAttempts()->exists()) {
                throw ImportPreflightException::conflict('dismissal_not_eligible');
            }

            $matches = $this->matches->handle($locked);
            if ($matches['exact_live_duplicates'] === []) {
                throw ImportPreflightException::conflict('exact_duplicate_required');
            }

            $locked->forceFill([
                'dismissed_at' => now(),
                'dismissed_by_user_id' => $actor->id,
                'dismissal_reason' => 'exact_duplicate',
            ])->save();

            return $locked;
        });
        $this->batchOutcome->forItem($dismissed);

        return $dismissed;
    }
}
