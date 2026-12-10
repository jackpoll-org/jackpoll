"use client";

import { useMemo } from "react";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Switch } from "@/app/components/ui/switch";
import { useTranslation } from "@/app/i18n/context";
import { countDraws, poolCandidates, questionPoints } from "@/app/lib/survey/pools";
import type { QuestionPool } from "@/app/types/survey";
import { useBuilder } from "./builder-context";

export function PagePoolSettings({ sectionId }: { sectionId: string | null }) {
  const { t } = useTranslation();
  const { survey, updateSettings } = useBuilder();
  const { settings } = survey;
  const pools = settings.questionPools ?? [];
  const pool = pools.find((p) => (p.sectionId ?? null) === sectionId);
  const candidates = poolCandidates(survey, sectionId);
  const total = candidates.length;
  const id = `pool-${sectionId ?? "first"}`;

  function save(next: QuestionPool | null) {
    const others = pools.filter((p) => (p.sectionId ?? null) !== sectionId);
    const kept = next && { sectionId: next.sectionId, count: next.count, points: next.points };
    updateSettings({ questionPools: kept ? [...others, kept] : others });
  }

  if (settings.liveMode || (!pool && total < 2)) return null;

  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex items-center gap-2">
        <Switch
          id={id}
          checked={!!pool}
          onCheckedChange={(on) => save(on ? { sectionId, count: Math.max(1, total - 1) } : null)}
        />
        <Label htmlFor={id} className="font-normal">
          {t("builder.pool.toggle")}
        </Label>
      </div>
      {pool && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor={`${id}-count`} className="font-normal">
                {t("builder.pool.count")}
              </Label>
              <Input
                id={`${id}-count`}
                type="number"
                min={1}
                max={Math.max(1, total - 1)}
                className="w-20"
                value={pool.count}
                onChange={(e) => save({ ...pool, count: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
              />
              <span className="text-sm text-muted-foreground">{t("builder.pool.ofTotal", { total: String(total) })}</span>
            </div>
            {settings.isQuiz && (
              <div className="flex items-center gap-2">
                <Label htmlFor={`${id}-points`} className="font-normal">
                  {t("builder.pool.points")}
                </Label>
                <Input
                  id={`${id}-points`}
                  type="number"
                  min={0}
                  className="w-20"
                  value={pool.points ?? ""}
                  onChange={(e) =>
                    save({
                      ...pool,
                      points: e.target.value === "" ? null : Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    })
                  }
                />
              </div>
            )}
          </div>
          <PoolStatus pool={pool} points={candidates.map((q) => questionPoints(survey, q))} quiz={settings.isQuiz} />
        </>
      )}
    </div>
  );
}

function PoolStatus({ pool, points, quiz }: { pool: QuestionPool; points: number[]; quiz: boolean }) {
  const { t } = useTranslation();
  const key = points.join(",");
  const ways = useMemo(
    () => (quiz && pool.points != null && pool.count < points.length ? countDraws(key.split(",").map(Number), pool.count, pool.points) : 0),
    [key, quiz, pool.count, pool.points, points.length],
  );
  const vars = { n: String(pool.count), total: String(points.length), points: String(pool.points ?? "") };
  if (pool.count >= points.length) return <Note>{t("builder.pool.everyQuestion")}</Note>;
  if (!quiz) return <Note>{t("builder.pool.summary", vars)}</Note>;
  if (pool.points == null) {
    return new Set(points).size <= 1 ? (
      <Note>{t("builder.pool.summary", vars)}</Note>
    ) : (
      <Note tone="error">{t("builder.pool.needsPoints")}</Note>
    );
  }
  if (ways === 0) return <Note tone="error">{t("builder.pool.noDraw", vars)}</Note>;
  if (ways === 1) return <Note tone="warning">{t("builder.pool.oneDraw")}</Note>;
  return <Note>{t("builder.pool.summaryPoints", vars)}</Note>;
}

function Note({ tone, children }: { tone?: "error" | "warning"; children: React.ReactNode }) {
  const color = tone === "error" ? "text-destructive" : tone === "warning" ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground";
  return (
    <p role={tone ? "status" : undefined} className={`text-xs ${color}`}>
      {children}
    </p>
  );
}
