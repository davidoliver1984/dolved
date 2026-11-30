<?php

declare(strict_types=1);

namespace App\Services\Workspaces;

use App\Enums\DocumentApplicabilityScope;
use App\Enums\WorkspaceRole;
use App\Models\Document;
use App\Models\OrganisationalLocation;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceMembership;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Collection as SupportCollection;

final class MemberKnowledgeScope
{
    /** @return Collection<int, OrganisationalLocation> */
    public function availableLocations(User $user, Workspace $workspace): Collection
    {
        $membership = $this->membership($user, $workspace);
        if ($membership->role !== WorkspaceRole::Member) {
            return $workspace->organisationalLocations()
                ->whereNull('retired_at')
                ->orderBy('name')
                ->get();
        }

        return $membership->assignedLocations()
            ->whereNull('organisational_locations.retired_at')
            ->orderBy('organisational_locations.name')
            ->get();
    }

    public function canUseLocation(User $user, Workspace $workspace, OrganisationalLocation $location): bool
    {
        if ($location->workspace_id !== $workspace->id || $location->retired_at !== null) {
            return false;
        }

        $membership = $this->membership($user, $workspace);
        if ($membership->role !== WorkspaceRole::Member) {
            return true;
        }

        return $membership->assignedLocations()->whereKey($location->id)->exists();
    }

    public function canViewDocument(User $user, Document $document): bool
    {
        $membership = $this->membership($user, $document->workspace);
        if ($membership->role !== WorkspaceRole::Member) {
            return true;
        }

        $snapshot = $document->loadMissing('applicabilitySnapshot.locations')->applicabilitySnapshot;
        if ($snapshot === null || $snapshot->scope === DocumentApplicabilityScope::Universal) {
            return true;
        }

        $authorisedApplicabilityLocationIds = $this->authorisedApplicabilityLocationIds($membership);
        if ($authorisedApplicabilityLocationIds->isEmpty()) {
            return false;
        }

        return $snapshot->locations->pluck('id')
            ->intersect($authorisedApplicabilityLocationIds)
            ->isNotEmpty();
    }

    /** @return SupportCollection<int, int> */
    public function authorisedApplicabilityLocationIdsFor(User $user, Workspace $workspace): SupportCollection
    {
        $membership = $this->membership($user, $workspace);

        if ($membership->role !== WorkspaceRole::Member) {
            return $workspace->organisationalLocations()->pluck('id');
        }

        return $this->authorisedApplicabilityLocationIds($membership);
    }

    /** @return SupportCollection<int, int> */
    private function authorisedApplicabilityLocationIds(WorkspaceMembership $membership): SupportCollection
    {
        $locations = OrganisationalLocation::query()
            ->where('workspace_id', $membership->workspace_id)
            ->get(['id', 'parent_id'])
            ->keyBy('id');
        $assignedIds = $membership->assignedLocations()->pluck('organisational_locations.id');
        $authorised = collect();

        foreach ($assignedIds as $assignedId) {
            $current = $locations->get($assignedId);
            while ($current !== null) {
                $authorised->push($current->id);
                $current = $current->parent_id === null ? null : $locations->get($current->parent_id);
            }
        }

        return $authorised->unique()->values();
    }

    private function membership(User $user, Workspace $workspace): WorkspaceMembership
    {
        return $workspace->memberships()->whereBelongsTo($user)->firstOrFail();
    }
}
