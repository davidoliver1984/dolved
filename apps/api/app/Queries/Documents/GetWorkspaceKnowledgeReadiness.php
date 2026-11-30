<?php

declare(strict_types=1);

namespace App\Queries\Documents;

use App\Enums\DocumentApplicabilityScope;
use App\Enums\DocumentFamilyDeletionStatus;
use App\Enums\WorkspaceRole;
use App\Models\DocumentFamily;
use App\Models\User;
use App\Models\Workspace;
use App\Services\Workspaces\MemberKnowledgeScope;
use Illuminate\Database\Eloquent\Builder;

final class GetWorkspaceKnowledgeReadiness
{
    public function __construct(
        private BuildCurrentDocumentForFamily $currentDocument,
        private MemberKnowledgeScope $knowledgeScope,
    ) {}

    public function count(Workspace $workspace, User $user): int
    {
        return $this->query($workspace, $user)->distinct()->count('document_families.id');
    }

    /** @return list<array{family_public_id: string, question: string}> */
    public function starterQuestions(Workspace $workspace, User $user, int $limit = 3): array
    {
        return $this->query($workspace, $user)
            ->whereRaw("TRIM(document_families.name) <> ''")
            ->orderBy('document_families.name')
            ->orderBy('document_families.public_id')
            ->limit($limit)
            ->get(['document_families.public_id', 'document_families.name'])
            ->map(fn (DocumentFamily $family): array => [
                'family_public_id' => $family->public_id,
                'question' => "What are the key points in {$family->name}?",
            ])
            ->values()
            ->all();
    }

    /** @return Builder<DocumentFamily> */
    private function query(Workspace $workspace, User $user): Builder
    {
        $currentDocument = $this->currentDocument->handle();
        $membership = $workspace->memberships()->whereBelongsTo($user)->firstOrFail();

        if ($membership->role === WorkspaceRole::Member) {
            $locationIds = $this->knowledgeScope->authorisedApplicabilityLocationIdsFor($user, $workspace);
            $currentDocument->whereHas('applicabilitySnapshot', function (Builder $snapshot) use ($locationIds): void {
                $snapshot->where('scope', DocumentApplicabilityScope::Universal->value)
                    ->when($locationIds->isNotEmpty(), fn (Builder $query): Builder => $query->orWhereHas(
                        'locations',
                        fn (Builder $locations): Builder => $locations->whereKey($locationIds),
                    ));
            });
        }

        return DocumentFamily::query()
            ->where('document_families.workspace_id', $workspace->id)
            ->whereNull('document_families.tombstoned_at')
            ->whereDoesntHave('deletionOperations', fn (Builder $delete): Builder => $delete->whereIn('status', [
                DocumentFamilyDeletionStatus::Pending->value,
                DocumentFamilyDeletionStatus::Processing->value,
                DocumentFamilyDeletionStatus::PartiallyFailed->value,
            ]))
            ->whereExists($currentDocument);
    }
}
