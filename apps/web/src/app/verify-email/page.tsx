import Link from "next/link";
import type { CSSProperties } from "react";
import { ResendVerificationButton } from "@/components/ResendVerificationButton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { pendingInvitationBranding } from "@/lib/server-api";

type Props = { searchParams?: Promise<{ next?: string }> };

export default async function VerifyEmailPage({ searchParams = Promise.resolve({}) }: Props = {}) {
  const { next } = await searchParams;
  const invitationEntry = typeof next === "string" && /^\/invitations\/[A-Za-z0-9_-]+$/.test(next) ? next : undefined;
  const invitationToken = invitationEntry?.slice("/invitations/".length);
  const branding = invitationToken ? await pendingInvitationBranding(invitationToken) : null;
  const brand = branding?.configuration;
  return (
    <main className="grid min-h-screen place-items-center bg-background p-6" style={brand ? { "--brand": brand.primary_colour, "--ring": brand.accent_colour } as CSSProperties : undefined}>
      <Card className="w-full max-w-xl">
        <CardHeader>
          {brand?.primary_logo ? <img alt={brand.logo_label} className="mb-5 max-h-16 max-w-48 object-contain object-left" src={brand.primary_logo.url} /> : brand ? <strong className="mb-4 text-xl">{brand.display_name}</strong> : null}
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand">One quick check</p>
          <h1 className="mt-2 text-3xl font-semibold">Verify your email address</h1>
        </CardHeader>
        <CardContent className="grid gap-5">
          <p className="text-foreground-muted">
            We sent a signed verification link to your inbox. Open it to continue
            {brand ? ` to ${brand.display_name}` : ""}.
          </p>
          <ResendVerificationButton invitationToken={invitationToken} />
          <Button asChild className="w-fit" variant="link">
            <Link href={invitationEntry ? `/login?next=${encodeURIComponent(invitationEntry)}` : "/login"}>Return to sign in</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
