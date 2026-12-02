<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('import_items', function (Blueprint $table): void {
            $table->timestampTz('dismissed_at')->nullable()->after('replaced_by_import_item_id');
            $table->foreignId('dismissed_by_user_id')->nullable()->after('dismissed_at')
                ->constrained('users')->restrictOnDelete();
            $table->string('dismissal_reason')->nullable()->after('dismissed_by_user_id');
            $table->index(['workspace_id', 'dismissed_at'], 'import_items_scope_dismissed');
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement("ALTER TABLE import_items ADD CONSTRAINT import_items_dismissal_shape_check CHECK ((dismissed_at IS NULL AND dismissed_by_user_id IS NULL AND dismissal_reason IS NULL) OR (dismissed_at IS NOT NULL AND dismissed_by_user_id IS NOT NULL AND dismissal_reason = 'exact_duplicate'))");
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE import_items DROP CONSTRAINT import_items_dismissal_shape_check');
        }

        Schema::table('import_items', function (Blueprint $table): void {
            $table->dropIndex('import_items_scope_dismissed');
            $table->dropConstrainedForeignId('dismissed_by_user_id');
            $table->dropColumn(['dismissed_at', 'dismissal_reason']);
        });
    }
};
