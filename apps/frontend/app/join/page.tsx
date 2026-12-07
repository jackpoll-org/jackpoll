"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AccessCodeRunGate } from "@/app/components/survey-player/run-gate";
import { useResolveAccessCode } from "@/app/hooks/survey";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Spinner } from "@/app/components/ui/spinner";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/app/components/ui/card";
import { LanguageSwitcher } from "@/app/components/common/language-switcher";
import { RespondentThemeToggle } from "@/app/components/survey-player/respondent-theme-toggle";
import { surveyBackgroundStyle } from "@/app/components/survey-player/branding-frame";
import { LegalLinks } from "@/app/components/legal/legal-links";
import { useTranslation } from "@/app/i18n/context";
import { useForceLightTheme } from "@/app/components/app-theme-provider";
import { forcesLightTheme } from "@/app/lib/theme/public-theme";
import type { Survey } from "@/app/types/survey";

/** Public entry page: enter an access code to open a survey (issue #15). */
export default function JoinPage() {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const resolve = useResolveAccessCode();
  useForceLightTheme(!!survey && forcesLightTheme(survey.settings));

  // A `?code=` (e.g. from the lobby QR) prefills and opens the survey directly.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const c = search.get("code");
    if (!c) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCode(c.toUpperCase());
    resolve
      .mutateAsync({ code: c.trim(), runId: search.get("run") ?? undefined })
      .then(setSurvey)
      .catch((err) => setError(err instanceof Error ? err.message : t("join.notFound")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!code.trim()) return;
    try {
      const result = await resolve.mutateAsync({ code: code.trim() });
      setSurvey(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("join.notFound"));
    }
  }

  if (survey) {
    return (
      <div className="min-h-svh bg-background px-4 py-8" style={surveyBackgroundStyle(survey)}>
        <div className="mx-auto w-full max-w-2xl">
          <div className="mb-4 flex items-center justify-between gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSurvey(null);
                setCode("");
                setError(null);
              }}
            >
              <ArrowLeft className="size-4" />
              {t("common.back")}
            </Button>
            <div className="flex gap-1">
              <RespondentThemeToggle />
              <LanguageSwitcher withIcon />
            </div>
          </div>
          <AccessCodeRunGate survey={survey} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4 px-4">
      <Link
        href="/surveys"
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("nav.backToSurveys")}
      </Link>
      <Card className="w-full max-w-sm">
        <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle>{t("join.title")}</CardTitle>
          <LanguageSwitcher />
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="code">{t("join.label")}</Label>
              <Input
                id="code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ABCD2345"
                autoComplete="off"
                autoFocus
                className="text-center font-mono text-lg tracking-widest"
              />
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
            <Button type="submit" disabled={resolve.isPending || !code.trim()}>
              {resolve.isPending && <Spinner className="size-4" />}
              {t("join.open")}
            </Button>
          </form>
        </CardContent>
      </Card>
      <LegalLinks />
    </div>
  );
}
