<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('workspace_memberships', function (Blueprint $table): void {
            $table->unique(['id', 'workspace_id'], 'workspace_memberships_id_workspace_unique');
        });

        Schema::create('workspace_membership_locations', function (Blueprint $table): void {
            $table->id();
            $table->unsignedBigInteger('workspace_id');
            $table->unsignedBigInteger('workspace_membership_id');
            $table->unsignedBigInteger('organisational_location_id');
            $table->timestamps();

            $table->foreign('workspace_id')->references('id')->on('workspaces')->cascadeOnDelete();
            $table->foreign(['workspace_membership_id', 'workspace_id'], 'membership_locations_membership_workspace_foreign')
                ->references(['id', 'workspace_id'])->on('workspace_memberships')->cascadeOnDelete();
            $table->foreign(['organisational_location_id', 'workspace_id'], 'membership_locations_location_workspace_foreign')
                ->references(['id', 'workspace_id'])->on('organisational_locations')->restrictOnDelete();
            $table->unique(
                ['workspace_membership_id', 'organisational_location_id'],
                'workspace_membership_locations_membership_location_unique',
            );
            $table->index(
                ['workspace_id', 'organisational_location_id'],
                'workspace_membership_locations_workspace_location_index',
            );
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workspace_membership_locations');
        Schema::table('workspace_memberships', function (Blueprint $table): void {
            $table->dropUnique('workspace_memberships_id_workspace_unique');
        });
    }
};
