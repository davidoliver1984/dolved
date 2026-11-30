<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        $this->dropConstraints();
        $this->addConstraints(true);
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        if (DB::table('bulk_operations')->where('operation_type', 'bulk_withdrawal')->exists()) {
            throw new RuntimeException('Bulk withdrawal records must be retained; this migration cannot be rolled back after use.');
        }

        $this->dropConstraints();
        $this->addConstraints(false);
    }

    private function dropConstraints(): void
    {
        DB::statement('ALTER TABLE bulk_operation_items DROP CONSTRAINT bulk_operation_items_result_shape_check');
        DB::statement('ALTER TABLE bulk_operation_items DROP CONSTRAINT bulk_operation_items_exclusion_reason_check');
        DB::statement('ALTER TABLE bulk_operation_items DROP CONSTRAINT bulk_operation_items_target_shape_check');
        DB::statement('ALTER TABLE bulk_operations DROP CONSTRAINT bulk_operations_type_check');
    }

    private function addConstraints(bool $includeWithdrawal): void
    {
        $operationTypes = "'bulk_approval','bulk_promotion','bulk_applicability_change','bulk_owner_assignment','bulk_category_assignment','bulk_tag_change','bulk_review_date_assignment'";
        $familyTypes = "'bulk_applicability_change','bulk_owner_assignment','bulk_category_assignment','bulk_tag_change','bulk_review_date_assignment'";
        $localTypes = "'bulk_approval','bulk_owner_assignment','bulk_category_assignment','bulk_tag_change','bulk_review_date_assignment'";
        $exclusionReasons = "'not_indexed','already_approved_or_current','withdrawn','authorization_insufficient','preflight_not_verified','match_unresolved','readiness_criteria_incomplete','no_authoritative_predecessor','no_op_unchanged_applicability','invalid_or_retired_location','requested_owner_not_active_member','current_owner_already_matches','category_archived_or_deleted','already_assigned','add_remove_replace_no_op','tag_limit_exceeded','invalid_date','same_existing_date'";

        if ($includeWithdrawal) {
            $operationTypes .= ",'bulk_withdrawal'";
            $familyTypes .= ",'bulk_withdrawal'";
            $localTypes .= ",'bulk_withdrawal'";
            $exclusionReasons .= ",'no_current_version'";
        }

        DB::statement("ALTER TABLE bulk_operations ADD CONSTRAINT bulk_operations_type_check CHECK (operation_type IN ({$operationTypes}))");
        DB::statement("ALTER TABLE bulk_operation_items ADD CONSTRAINT bulk_operation_items_target_shape_check CHECK ((target_reference_status = 'live' AND ((operation_type = 'bulk_approval' AND target_kind = 'version' AND target_document_id IS NOT NULL AND target_family_id IS NULL AND target_import_item_id IS NULL) OR (operation_type = 'bulk_promotion' AND target_kind = 'import_item' AND target_import_item_id IS NOT NULL AND target_family_id IS NULL AND target_document_id IS NULL) OR (operation_type IN ({$familyTypes}) AND target_kind = 'family' AND target_family_id IS NOT NULL AND target_document_id IS NULL AND target_import_item_id IS NULL))) OR (target_reference_status = 'target_deleted' AND target_family_id IS NULL AND target_document_id IS NULL AND target_import_item_id IS NULL))");
        DB::statement("ALTER TABLE bulk_operation_items ADD CONSTRAINT bulk_operation_items_exclusion_reason_check CHECK (exclusion_reason IS NULL OR exclusion_reason IN ({$exclusionReasons}))");
        DB::statement("ALTER TABLE bulk_operation_items ADD CONSTRAINT bulk_operation_items_result_shape_check CHECK (execution_status <> 'succeeded' OR ((operation_type IN ('bulk_promotion','bulk_applicability_change') AND result_identity IS NOT NULL) OR (operation_type IN ({$localTypes}) AND result_identity IS NULL)))");
    }
};
