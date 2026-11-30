<?php

declare(strict_types=1);

namespace App\Notifications;

use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Notifications\Messages\MailMessage;

final class BrandedVerifyEmail extends VerifyEmail
{
    /** @param array<string, mixed> $branding */
    public function __construct(private readonly array $branding) {}

    public function toMail($notifiable): MailMessage
    {
        $url = $this->verificationUrl($notifiable);
        $brandName = is_string($this->branding['display_name'] ?? null) ? $this->branding['display_name'] : 'Dolved';
        $senderName = is_string($this->branding['sender_display_name'] ?? null) && $this->branding['sender_display_name'] !== ''
            ? $this->branding['sender_display_name'] : $brandName;
        $accentColour = is_string($this->branding['accent_colour'] ?? null) ? $this->branding['accent_colour'] : '#008466';
        $accentForeground = is_string($this->branding['accent_foreground'] ?? null) ? $this->branding['accent_foreground'] : '#FFFFFF';
        $linkColour = is_string($this->branding['primary_colour'] ?? null) ? $this->branding['primary_colour'] : '#006C4D';
        $logoUrl = is_array($this->branding['primary_logo'] ?? null) && is_string($this->branding['primary_logo']['url'] ?? null)
            ? $this->branding['primary_logo']['url'] : null;

        return (new MailMessage)
            ->from((string) config('mail.from.address'), $senderName)
            ->subject("Verify your email address for {$brandName}")
            ->action('Verify email address', $url)
            ->view(['html' => 'mail.verification.html', 'text' => 'mail.verification.text'], [
                'mailSubject' => "Verify your email address for {$brandName}",
                'brandName' => $brandName,
                'logoUrl' => $logoUrl,
                'accentColour' => $accentColour,
                'accentForeground' => $accentForeground,
                'linkColour' => $linkColour,
                'actionUrl' => $url,
                'footerText' => is_string($this->branding['footer_text'] ?? null) ? $this->branding['footer_text'] : null,
                'supportContact' => is_string($this->branding['support_contact'] ?? null) ? $this->branding['support_contact'] : null,
            ]);
    }
}
