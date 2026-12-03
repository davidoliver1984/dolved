<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Actions\Conversation\CreateConversation;
use App\Actions\Conversation\SubmitConversationMessage;
use App\Enums\MessageKind;
use App\Enums\MessageRole;
use App\Models\Message;
use App\Models\OrganisationalLocation;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceMembership;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Tests\TestCase;

final class FeedbackReportTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;
    private Workspace $workspace;
    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        Queue::fake();
        $this->owner = User::factory()->create();
        $this->workspace = Workspace::factory()->withOwner($this->owner)->create();
        $this->root = "/api/workspaces/{$this->workspace->public_id}/question-review";
    }

    private function enable(): void
    {
        $this->actingAs($this->owner)->putJson("$this->root/policy", [
            'enabled' => true, 'include_retrospective' => true, 'retrospective_days' => 1, 'privacy_confirmation' => true,
        ])->assertOk();
    }

    private function answer(?string $rating, ?string $reason = null, ?string $comment = null, ?Workspace $workspace = null, ?OrganisationalLocation $location = null): string
    {
        $workspace ??= $this->workspace;
        $c = app(CreateConversation::class)->handle($workspace, $this->owner, $location);
        $run = app(SubmitConversationMessage::class)->handle($c, $this->owner, 'Private question text', (string) Str::uuid());
        $message = Message::query()->create(['public_id' => (string) Str::uuid(), 'workspace_id' => $workspace->id,
            'conversation_id' => $c->id, 'ordinal' => 2, 'role' => MessageRole::Assistant,
            'kind' => MessageKind::GroundedAnswer, 'display_text' => 'Private answer text', 'in_reply_to_message_id' => $run->user_message_id]);
        $run->update(['assistant_message_id' => $message->id, 'completed_at' => now()]);
        if ($rating) {
            $this->actingAs($this->owner)->putJson("/api/workspaces/{$workspace->public_id}/conversations/{$c->public_id}/runs/{$run->public_id}/feedback",
                ['rating' => $rating, 'reason_code' => $reason, 'comment' => $comment])->assertOk();
        }

        return $run->public_id;
    }

    public function test_scope_counts_filter_and_export_contract(): void
    {
        $this->enable();
        $endpoint = "$this->root/feedback";
        $this->getJson($endpoint)->assertOk()->assertJsonPath('summary.total_rated', 0)->assertJsonCount(0, 'data');
        $comment = "=1+1, \"quoted\"\nnext line";
        $location = OrganisationalLocation::factory()->for($this->workspace)->create(['name' => 'West']);
        $run = $this->answer('not_helpful', 'unclear', $comment, location: $location);
        $this->answer('helpful');
        $this->answer(null);
        $old = $this->answer('not_helpful');
        DB::table('generation_runs')->where('public_id', $old)->update(['created_at' => now()->subDays(2)]);
        $this->answer('not_helpful', 'other', 'Foreign comment', Workspace::factory()->withOwner($this->owner)->create());
        $this->getJson("$endpoint?reason=unclear")->assertOk()->assertJsonPath('summary', ['helpful' => 1, 'not_helpful' => 1, 'total_rated' => 2])
            ->assertJsonCount(1, 'data')->assertJsonPath('data.0.run_public_id', $run);
        $this->getJson("$endpoint?reason=other")->assertOk()->assertJsonCount(0, 'data')->assertJsonPath('summary.total_rated', 2);
        $this->getJson("$endpoint?reason=unknown")->assertUnprocessable();
        $json = json_decode($this->getJson("$endpoint/export/json")->assertOk()->streamedContent(), true, flags: JSON_THROW_ON_ERROR);
        $this->assertSame('answer-feedback.v1', $json['schema_version']);
        $this->assertCount(2, $json['data']);
        $row = collect($json['data'])->firstWhere('run_public_id', $run);
        $this->assertSame($comment, $row['comment']);
        $this->assertSame('West', $row['location_name']);
        $this->assertSame($location->public_id, $row['location_public_id']);
        $this->assertSame(['schema_version', 'workspace_public_id', 'feedback_public_id', 'run_public_id', 'submitted_at', 'rating', 'reason_code', 'comment', 'location_public_id', 'location_name'], array_keys($row));
        $this->assertSame($this->workspace->public_id, $row['workspace_public_id']);
        $this->assertTrue(Str::isUuid($row['feedback_public_id']));
        $this->assertStringEndsWith('Z', $row['submitted_at']);
        $csv = fopen('php://temp', 'w+');
        fwrite($csv, $this->getJson("$endpoint/export/csv")->assertOk()->streamedContent());
        rewind($csv);
        $this->assertSame(array_keys($row), fgetcsv($csv, escape: ''));
        $comments = [];
        while (($cells = fgetcsv($csv, escape: '')) !== false) {
            $comments[] = $cells[7];
        }
        fclose($csv);
        $this->assertEqualsCanonicalizing(['', "'".$comment], $comments);
        foreach (['feedback_report_viewed', 'feedback_exported'] as $event) {
            $this->assertDatabaseHas('question_review_audit_events', ['workspace_id' => $this->workspace->id, 'actor_user_id' => $this->owner->id, 'event_type' => $event]);
        }
    }

    public function test_report_and_exports_require_active_workspace_review_permission(): void
    {
        $admin = User::factory()->create();
        WorkspaceMembership::factory()->for($this->workspace)->for($admin)->admin()->create();
        $outsider = User::factory()->create();
        $urls = ["$this->root/feedback", "$this->root/feedback/export/json", "$this->root/feedback/export/csv"];
        foreach ($urls as $url) {
            $this->getJson($url)->assertUnauthorized();
        }
        foreach ($urls as $url) {
            $this->actingAs($this->owner)->getJson($url)->assertForbidden();
        }
        $this->enable();
        foreach ($urls as $url) {
            $this->actingAs($outsider)->getJson($url)->assertNotFound();
            $this->actingAs($admin)->getJson($url)->assertForbidden();
        }
        DB::table('workspace_question_review_grants')->insert(['public_id' => (string) Str::uuid(), 'workspace_id' => $this->workspace->id,
            'user_id' => $admin->id, 'capability' => 'review', 'reason' => 'Review feedback', 'granted_by_user_id' => $this->owner->id]);
        $this->actingAs($admin)->getJson($urls[0])->assertOk();
        DB::table('workspace_question_review_grants')->update(['revoked_at' => now()]);
        $this->getJson($urls[1])->assertForbidden();
    }
}
