<?php

declare(strict_types=1);

namespace App\Queries\Workspaces;

use App\Models\Workspace;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\StreamedResponse;

final class FeedbackReport
{
    public const VERSION = 'answer-feedback.v1';

    private const FIELDS = ['schema_version', 'workspace_public_id', 'feedback_public_id', 'run_public_id',
        'submitted_at', 'rating', 'reason_code', 'comment', 'location_public_id', 'location_name'];

    private Builder $query;

    public function __construct(private Workspace $workspace, \DateTimeInterface $reviewFrom)
    {
        $this->query = DB::table('answer_feedback as f')
            ->join('generation_runs as r', fn ($j) => $j->on('r.id', '=', 'f.generation_run_id')->on('r.workspace_id', '=', 'f.workspace_id'))
            ->join('conversations as c', fn ($j) => $j->on('c.id', '=', 'r.conversation_id')->on('c.workspace_id', '=', 'f.workspace_id'))
            ->leftJoin('organisational_locations as l', fn ($j) => $j->on('l.id', '=', 'c.selected_location_id')->on('l.workspace_id', '=', 'f.workspace_id'))
            ->where('f.workspace_id', $workspace->id)->where('r.created_at', '>=', $reviewFrom)
            ->whereIn('f.rating', ['helpful', 'not_helpful']);
    }

    private function rows(): Builder
    {
        return (clone $this->query)->select(['f.public_id as feedback_public_id', 'r.public_id as run_public_id',
            'f.submitted_at', 'f.rating', 'f.reason_code', 'f.comment', 'l.public_id as location_public_id', 'l.name as location_name'])
            ->orderByDesc('f.submitted_at')->orderByDesc('f.public_id');
    }

    private function row(object $record): array
    {
        return ['schema_version' => self::VERSION, 'workspace_public_id' => $this->workspace->public_id,
            ...((array) $record), 'submitted_at' => CarbonImmutable::parse($record->submitted_at)->utc()->toISOString()];
    }

    public function page(?string $reason): array
    {
        $counts = (clone $this->query)->selectRaw('f.rating, count(*) as n')->groupBy('f.rating')->pluck('n', 'rating');
        $negative = $this->rows()->where('f.rating', 'not_helpful');
        if ($reason === 'unspecified') {
            $negative->whereNull('f.reason_code');
        } elseif ($reason !== null) {
            $negative->where('f.reason_code', $reason);
        }
        $page = $negative->paginate(25);

        return ['summary' => ['helpful' => (int) ($counts['helpful'] ?? 0), 'not_helpful' => (int) ($counts['not_helpful'] ?? 0),
            'total_rated' => (int) $counts->sum()], 'data' => array_map($this->row(...), $page->items()),
            'meta' => ['page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total()]];
    }

    public function download(string $format): StreamedResponse
    {
        return response()->streamDownload(function () use ($format): void {
            $out = fopen('php://output', 'wb');
            if ($format === 'csv') {
                fputcsv($out, self::FIELDS, ',', '"', '', "\r\n");
            } else {
                fwrite($out, '{"schema_version":"'.self::VERSION.'","data":[');
            }
            $first = true;
            foreach ($this->rows()->cursor() as $record) {
                $row = $this->row($record);
                if ($format === 'csv') {
                    $cells = array_map(static function ($key) use ($row): string {
                        $value = (string) ($row[$key] ?? '');

                        return preg_match('/^(?:[\x00-\x20]*[=+@-]|[\t\r\n])/u', $value) ? "'".$value : $value;
                    }, self::FIELDS);
                    fputcsv($out, $cells, ',', '"', '', "\r\n");
                } else {
                    fwrite($out, ($first ? '' : ',').json_encode($row, JSON_THROW_ON_ERROR));
                }
                $first = false;
            }
            if ($format === 'json') {
                fwrite($out, ']}');
            }
            fclose($out);
        }, self::VERSION.'.'.$format, ['Content-Type' => $format === 'csv' ? 'text/csv; charset=UTF-8' : 'application/json',
            'Cache-Control' => 'private, no-store']);
    }
}
