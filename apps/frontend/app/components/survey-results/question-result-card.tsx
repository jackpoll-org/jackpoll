"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/app/components/ui/card";
import { InlineText } from "@/app/components/common/inline-text";
import { Badge } from "@/app/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import { cn } from "@/lib/utils";
import { uploadFileUrl } from "@/app/lib/survey/api";
import { labelMap, rawLabels } from "@/app/lib/survey/export";
import { groupTextAnswers, groupDateAnswers } from "@/app/lib/survey/results";
import { formatDateOnly } from "@/app/lib/survey/format";
import { remainingFor } from "@/app/lib/survey/quota";
import { dateConfig } from "@/app/components/question-types/editors/date-editor";
import type { Question, QuestionResult } from "@/app/types/survey";
import { useTranslation } from "@/app/i18n/context";
import {
  ResultBarChart,
  ResultLineChart,
  ResultPieChart,
  ResultStackedBarChart,
  type BarDatum,
} from "./result-charts";
import { WordcloudResult } from "./wordcloud-result";
import {
  allowedChartTypes,
  CHART_LABEL_KEY,
  resolveResultChart,
  type ChartType,
} from "@/app/lib/survey/result-chart";
import { choiceCountsToWords, countsToWords } from "@/app/lib/results/wordcloud";
import { resolvePalette } from "@/app/lib/results/palette";

export type { ChartType };

/** A chart with a per-question type picker (issue #87). Opens with the
 *  question's configured default (public #1); switching here is a temporary
 *  view override. Reports the selected type upward (via `onTypeChange`) so the
 *  PDF export can match it (#). */
function SelectableChart({
  data,
  allowed,
  defaultType,
  colors,
  onTypeChange,
}: {
  data: BarDatum[];
  allowed: ChartType[];
  defaultType: ChartType;
  colors?: string[] | null;
  onTypeChange?: (type: ChartType) => void;
}) {
  const { t } = useTranslation();
  const [type, setType] = useState<ChartType>(defaultType);

  useEffect(() => {
    onTypeChange?.(type);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  return (
    <div className="grid gap-2">
      <div className="flex justify-end">
        <Select value={type} onValueChange={(v) => setType(v as ChartType)}>
          <SelectTrigger className="h-7 w-28 text-xs" aria-label={t("results.chartType")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {allowed.map((ct) => (
              <SelectItem key={ct} value={ct} className="text-xs">
                {t(CHART_LABEL_KEY[ct])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {type === "bar" && <ResultBarChart data={data} />}
      {type === "pie" && <ResultPieChart data={data} colors={colors} />}
      {type === "donut" && <ResultPieChart data={data} donut colors={colors} />}
      {type === "line" && <ResultLineChart data={data} />}
      {type === "wordcloud" && <ChoiceWordcloud data={data} colors={colors} />}
    </div>
  );
}

/** Choice results as a word cloud (public #2): option labels sized by votes,
 *  relative to the most-picked option so large audiences still read well. */
function ChoiceWordcloud({ data, colors }: { data: BarDatum[]; colors?: string[] | null }) {
  const { t } = useTranslation();
  const words = choiceCountsToWords(data);
  return (
    <WordcloudResult
      words={words}
      countLabel={t("wordcloud.optionCount", { count: String(words.length) })}
      colors={colors}
      scale="relative"
    />
  );
}

interface QuestionResultCardProps {
  result: QuestionResult;
  question?: Question;
  /** Survey palette; the question's own palette takes precedence. */
  colors?: string[] | null;
  action?: ReactNode;
  /** Reports the on-screen chart type selection so PDF export can match it (#). */
  onChartTypeChange?: (questionId: string, type: ChartType) => void;
}

function EmptyState() {
  const { t } = useTranslation();
  return (
    <p className="py-6 text-center text-sm text-muted-foreground">
      {t("results.noAnswers")}
    </p>
  );
}

/** Remaining capacity per capped option (issue #38). */
function QuotaSummary({ question }: { question?: Question }) {
  const { t } = useTranslation();
  const capped = (question?.options ?? []).filter((o) => o.capacity != null);
  if (capped.length === 0) return null;
  return (
    <div className="grid gap-1 border-t pt-3">
      <p className="text-xs font-medium text-muted-foreground">{t("results.remainingCapacity")}</p>
      {capped.map((o) => {
        const remaining = remainingFor(o) ?? 0;
        return (
          <div key={o.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate"><InlineText text={o.label} /></span>
            <Badge variant={remaining === 0 ? "destructive" : "secondary"}>
              {remaining === 0
                ? t("results.choice.full")
                : t("results.choice.remaining", {
                    remaining: String(remaining),
                    capacity: String(o.capacity),
                  })}
            </Badge>
          </div>
        );
      })}
    </div>
  );
}

export function QuestionResultCard({
  result,
  question,
  colors: surveyColors,
  action,
  onChartTypeChange,
}: QuestionResultCardProps) {
  const { t, locale } = useTranslation();
  const colors = resolvePalette(question, surveyColors);
  const labels = labelMap(question);
  const label = (id: string) => labels[id] ?? id;
  const formatted = rawLabels(question);

  function body() {
    if (result.answered === 0) return <EmptyState />;

    switch (result.type) {
      case "multiple-choice":
      case "dropdown":
      case "checkboxes":
      case "ranking": {
        const data: BarDatum[] = Object.entries(result.optionCounts ?? {}).map(
          ([id, count]) => ({ label: label(id), formatted: formatted[id], count }),
        );
        const defaultType = resolveResultChart(question, result.type);
        return (
          <div className="grid gap-3">
            <SelectableChart
              // Remount when the question or its default changes, so a view
              // override never leaks onto the next question (presenter view).
              key={`${result.questionId}:${defaultType}`}
              data={data}
              allowed={allowedChartTypes(result.type)}
              defaultType={defaultType}
              colors={colors}
              onTypeChange={(t) => onChartTypeChange?.(result.questionId, t)}
            />
            <QuotaSummary question={question} />
          </div>
        );
      }

      case "slider":
      case "rating": {
        // optionCounts is a value → count histogram; keys are the numbers.
        const data: BarDatum[] = Object.entries(result.optionCounts ?? {}).map(
          ([value, count]) => ({ label: value, count }),
        );
        const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
        const defaultType = resolveResultChart(question, result.type);
        return (
          <div className="grid gap-3">
            <SelectableChart
              key={`${result.questionId}:${defaultType}`}
              data={data}
              allowed={allowedChartTypes(result.type)}
              defaultType={defaultType}
              colors={colors}
              onTypeChange={(t) => onChartTypeChange?.(result.questionId, t)}
            />
            {result.average != null && (
              <div className="flex gap-4 text-sm">
                <span>
                  <span className="text-muted-foreground">{t("results.average")}:</span>{" "}
                  <span className="font-medium tabular-nums">{fmt(result.average)}</span>
                </span>
                {result.median != null && (
                  <span>
                    <span className="text-muted-foreground">{t("results.median")}:</span>{" "}
                    <span className="font-medium tabular-nums">{fmt(result.median)}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        );
      }

      case "multiple-choice-grid":
      case "checkbox-grid": {
        const rows = result.rows ?? [];
        const colIds = Array.from(
          new Set(rows.flatMap((r) => Object.keys(r.columnCounts))),
        );
        const series = colIds.map((id) => ({ key: id, label: label(id), formatted: formatted[id] }));
        const data = rows.map((r) => ({ row: label(r.rowId), ...r.columnCounts }));
        return <ResultStackedBarChart data={data} series={series} colors={colors} />;
      }

      case "rating-grid": {
        // Columns are the numeric scale values, not option ids — label them as-is.
        const rows = result.rows ?? [];
        const colIds = Array.from(
          new Set(rows.flatMap((r) => Object.keys(r.columnCounts))),
        ).toSorted((a, b) => Number(a) - Number(b));
        const series = colIds.map((id) => ({ key: id, label: id }));
        const data = rows.map((r) => ({ row: label(r.rowId), ...r.columnCounts }));
        return <ResultStackedBarChart data={data} series={series} colors={colors} />;
      }

      case "wordcloud": {
        // optionCounts is a word → frequency map; render it as a live cloud
        // with a fullscreen presentation mode.
        const words = countsToWords(result.optionCounts);
        return (
          <WordcloudResult
            words={words}
            countLabel={t("wordcloud.wordCount", { count: String(words.length) })}
            colors={colors}
          />
        );
      }

      case "short-answer": {
        // Group identical answers, treating case/whitespace as the same (#).
        const grouped = groupTextAnswers(result.textAnswers ?? []);
        return (
          <ul className="grid gap-2">
            {grouped.map(({ label: text, count }) => (
              <li
                key={text.toLowerCase()}
                className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm"
              >
                <span className="min-w-0 break-words">{text}</span>
                {count > 1 && (
                  <Badge variant="secondary" className="shrink-0 tabular-nums">
                    ×{count}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        );
      }

      case "long-answer": {
        // Paragraph answers (public #8) stay verbatim — grouping multi-paragraph
        // texts is pointless — and keep the respondent's line breaks.
        return (
          <ul className="grid gap-2">
            {(result.textAnswers ?? []).map((text, i) => (
              <li
                key={i}
                className="rounded-md border bg-muted/40 px-3 py-2 text-sm break-words whitespace-pre-wrap"
              >
                {text}
              </li>
            ))}
          </ul>
        );
      }

      case "date": {
        // Group by date (and by time within a date) instead of repeating the
        // same date once per response (#).
        const answers = result.textAnswers ?? [];
        const cfg = dateConfig(question?.settings);
        const groups = groupDateAnswers(answers, cfg.mode, cfg.fixedDates ? cfg.dates : []);
        return (
          <ul className="grid gap-2">
            {groups.map((g) => (
              <li
                key={g.date || "time-only"}
                className="rounded-md border bg-muted/40 px-3 py-2 text-sm"
              >
                {cfg.mode !== "time" && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium">{formatDateOnly(g.date, locale)}</span>
                    <Badge variant="secondary" className="shrink-0 tabular-nums">
                      ×{g.count}
                    </Badge>
                  </div>
                )}
                {g.times.length > 0 && (
                  <ul className={cn("grid gap-1", cfg.mode !== "time" && "mt-1.5 border-t pt-1.5")}>
                    {g.times.map((tm) => (
                      <li
                        key={tm.time}
                        className="flex items-center justify-between gap-3 text-muted-foreground"
                      >
                        <span>{tm.time}</span>
                        {tm.count > 1 && <span className="tabular-nums">×{tm.count}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        );
      }

      case "file-upload":
      case "signature": {
        const files = result.files ?? [];
        return (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {files.map((file, i) => (
              <a
                key={`${file.key}-${i}`}
                href={uploadFileUrl(file.key)}
                target="_blank"
                rel="noopener noreferrer"
                className="relative aspect-square overflow-hidden rounded-md border"
              >
                <Image
                  src={uploadFileUrl(file.key)}
                  alt={file.filename}
                  fill
                  unoptimized
                  sizes="120px"
                  className="object-cover"
                />
              </a>
            ))}
          </div>
        );
      }

      default:
        return <EmptyState />;
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base font-medium">
            <InlineText text={result.title} fallback={t("results.untitledQuestion")} />
          </CardTitle>
          <div className="flex shrink-0 items-center gap-1">
            {action}
            <Badge variant="secondary" className="shrink-0">
              {t("results.answered", { count: String(result.answered) })}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent>{body()}</CardContent>
    </Card>
  );
}
