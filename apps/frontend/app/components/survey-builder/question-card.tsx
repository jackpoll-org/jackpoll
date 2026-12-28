"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Braces,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  GitBranch,
  GripVertical,
} from "lucide-react";
import { Card, CardContent, CardHeader } from "@/app/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/app/components/ui/dropdown-menu";
import { Label } from "@/app/components/ui/label";
import { Button } from "@/app/components/ui/button";
import { Switch } from "@/app/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import { InlineText } from "@/app/components/common/inline-text";
import { InlineFormatField } from "@/app/components/common/inline-format-field";
import { Separator } from "@/app/components/ui/separator";
import { Badge } from "@/app/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Question } from "@/app/types/survey";
import { getQuestionTypeDefinition } from "@/app/components/question-types/registry";
import { plainInline } from "@/app/lib/survey/inline-format";
import { hasLogic } from "@/app/lib/survey/logic";
import { getPrecedingQuestions } from "@/app/lib/survey/pagination";
import { useBuilder } from "./builder-context";
import { useTranslation } from "@/app/i18n/context";
import { CollabTextInput } from "./collab-text-input";
import { QuestionValidationEditor } from "./question-validation-editor";
import { QuestionLogicEditor } from "./question-logic-editor";
import { QuestionTypeMenu } from "./question-type-menu";
import { DeleteQuestionButton } from "./delete-question-button";
import { inCombinedWordcloud } from "@/app/lib/results/combined-wordcloud";
import { QuestionQuizEditor, QuizPointsField, hasQuizPoints } from "./question-quiz-editor";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/app/components/ui/collapsible";
import { getValidationRules } from "@/app/lib/survey/validation";
import { ResultChartSelect } from "./result-chart-select";
import { PaletteField } from "./palette-field";
import { withQuestionPalette } from "@/app/components/survey-results/chart-colors-dialog";
import { resolvePalette } from "@/app/lib/results/palette";
import { resolveResultChart } from "@/app/lib/survey/result-chart";
import { isAnswerable } from "@/app/lib/survey/content-block";
import { storesResponses } from "@/app/lib/survey/response-storage";
import { hasImplicitFirstPage, sectionKey } from "@/app/lib/survey/pagination";

interface QuestionCardProps {
  question: Question;
  index: number;
  total: number;
  collapsed: boolean;
  onToggleCollapsed?: () => void;
}

/** Free-text and file-upload answers are never aggregated for live results. */
function liveResultsApplicable(type: Question["type"]): boolean {
  return (
    isAnswerable(type) &&
    type !== "short-answer" &&
    type !== "long-answer" &&
    type !== "file-upload"
  );
}

export function QuestionCard({ question, index, total, collapsed, onToggleCollapsed }: QuestionCardProps) {
  const { t } = useTranslation();
  const {
    survey,
    updateQuestion,
    removeQuestion,
    moveQuestion,
    setQuestionSection,
    focusByQuestion,
    attemptedSave,
    setFocus,
  } = useBuilder();
  // Content blocks (public #7) take no answer: optional heading, and none of
  // the answer-only settings (required, validation, quiz, charts, live).
  const answerable = isAnswerable(question.type);
  const titleMissing = answerable && attemptedSave && !question.title.trim();
  const sections = survey.sections ?? [];
  const hasFirstPage = hasImplicitFirstPage(survey);
  // Collaborators currently editing this question (issue #85).
  const peers = focusByQuestion.get(question.id) ?? [];
  const peer = peers[0];
  const { Editor, icon: TypeIcon, labelKey } = getQuestionTypeDefinition(question.type);
  // Conditional logic may reference any question the respondent answers before
  // this one — earlier pages included — not just the current page's array
  // prefix. `index` is page-local, so slicing the flat list with it was wrong.
  const precedingQuestions = getPrecedingQuestions(survey, question.id);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: question.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    // Highlight the card in the collaborator's colour while they edit it.
    // Inset so the 2px ring draws inside the card — a non-inset shadow on a
    // full-width card bleeds past the viewport and causes horizontal scroll on
    // mobile.
    ...(peer ? { boxShadow: `inset 0 0 0 2px ${peer.color}` } : {}),
  };

  return (
    <Card
      ref={setNodeRef}
      style={style}
      data-question-id={question.id}
      // Any focus inside the card (title, options, settings, switches) marks
      // this question as the one we're working in, so collaborators following
      // us track every edit — not just title changes (#85).
      onFocusCapture={() => setFocus({ questionId: question.id, field: "card" })}
      className={cn(collapsed && "py-2", isDragging && "relative z-10 opacity-70 shadow-lg")}
    >
      <CardHeader className={cn(collapsed && "gap-0 px-3 sm:px-6")}>
        <div className={cn("flex items-center justify-between gap-2", !collapsed && "flex-wrap")}>
          <span
            className={cn(
              "flex items-center gap-2 text-sm text-muted-foreground",
              collapsed ? "min-w-0" : "flex-wrap",
            )}
          >
            <button
              type="button"
              aria-label={t("builder.question.dragReorder")}
              className="cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:text-foreground active:cursor-grabbing"
              {...attributes}
              {...listeners}
            >
              <GripVertical className="size-4" />
            </button>
            {collapsed ? (
              <>
                <TypeIcon role="img" aria-label={t(labelKey)} className="size-4 shrink-0" />
                <span className="line-clamp-2 min-w-0 font-medium break-words text-foreground">
                  <InlineText text={question.title} fallback={t("builder.question.untitled")} />
                </span>
              </>
            ) : (
              <QuestionTypeMenu
                question={question}
                settings={survey.settings}
                onChange={(patch) => updateQuestion(question.id, patch)}
              />
            )}
            {hasLogic(question) && (
              <Badge variant="outline" className={cn("gap-1 font-normal", collapsed && "hidden sm:inline-flex")}>
                <GitBranch className="size-3" />
                {t("builder.question.conditional")}
              </Badge>
            )}
            {peer && (
              <Badge
                variant="outline"
                className={cn("gap-1 font-normal", collapsed && "hidden sm:inline-flex")}
                style={{ borderColor: peer.color, color: peer.color }}
              >
                {peer.name}
                {peers.length > 1 ? ` +${peers.length - 1}` : ""}{" "}
                {t("builder.question.editing")}
              </Badge>
            )}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("builder.question.moveUp")}
              disabled={index === 0}
              onClick={() => moveQuestion(question.id, "up")}
            >
              <ChevronUp className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("builder.question.moveDown")}
              disabled={index === total - 1}
              onClick={() => moveQuestion(question.id, "down")}
            >
              <ChevronDown className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t(collapsed ? "builder.question.expand" : "builder.question.collapse")}
              title={t(collapsed ? "builder.question.expand" : "builder.question.collapse")}
              disabled={!onToggleCollapsed}
              onClick={onToggleCollapsed}
            >
              {collapsed ? <ChevronsUpDown className="size-4" /> : <ChevronsDownUp className="size-4" />}
            </Button>
          </div>
        </div>

        <div hidden={collapsed} className="flex items-center gap-2">
          {answerable && (
            <span
              className="text-base text-destructive"
              aria-label={t("builder.required")}
              title={t("builder.required")}
            >
              *
            </span>
          )}
          <InlineFormatField value={question.title} onChange={(v) => updateQuestion(question.id, { title: v })}>
            <CollabTextInput
              questionId={question.id}
              field="title"
              value={question.title}
              onChange={(v) => updateQuestion(question.id, { title: v })}
              placeholder={
                answerable
                  ? t("builder.question.titlePlaceholder")
                  : t("builder.question.headingPlaceholder")
              }
              className={
                titleMissing
                  ? "text-base border-destructive focus-visible:ring-destructive"
                  : "text-base"
              }
              aria-invalid={titleMissing}
            />
          </InlineFormatField>
          {precedingQuestions.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("builder.question.insertAnswer")}
                  title={t("builder.question.insertAnswer")}
                >
                  <Braces className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {precedingQuestions.map((q) => (
                  <DropdownMenuItem
                    key={q.id}
                    onSelect={() =>
                      updateQuestion(question.id, {
                        title: `${question.title} {{${q.id}}}`,
                      })
                    }
                  >
                    {plainInline(q.title) || t("builder.question.untitled")}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {survey.settings.isQuiz && answerable && hasQuizPoints(question) && (
            <QuizPointsField question={question} onChange={(patch) => updateQuestion(question.id, patch)} />
          )}
        </div>
        {titleMissing && (
          <p className="text-sm text-destructive">
            {t("builder.question.titleRequired")}
          </p>
        )}
      </CardHeader>

      <CardContent hidden={collapsed} className="grid gap-4">
        <Editor
          question={question}
          onChange={(patch) => updateQuestion(question.id, patch)}
          isQuiz={survey.settings.isQuiz}
        />

        {(question.type === "wordcloud" || resolveResultChart(question) === "wordcloud") && (
          <PaletteField
            label={t("builder.palette.wordcloudLabel")}
            title={t("results.colors.question.customize")}
            help={t("results.colors.question.help")}
            palette={resolvePalette(question, survey.settings.colorPalette)}
            resetLabel={t("results.colors.question.useSurvey")}
            resetMessage={t("results.colors.question.reset")}
            onSave={(palette) =>
              updateQuestion(question.id, { settings: withQuestionPalette(question, palette).settings })
            }
          />
        )}

        {survey.settings.isQuiz && answerable && (
          <QuestionQuizEditor
            question={question}
            onChange={(patch) => updateQuestion(question.id, patch)}
            liveMode={survey.settings.liveMode === true}
            stateless={!storesResponses(survey.settings)}
          />
        )}

        <Separator />

        <Collapsible defaultOpen={hasLogic(question) || getValidationRules(question).length > 0}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="group -ml-2 text-muted-foreground">
                <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
                {t("builder.question.more")}
              </Button>
            </CollapsibleTrigger>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-4">
              {sections.length > 0 && (
                <div className="flex items-center gap-2">
                  <Label className="text-sm font-normal">{t("builder.question.pageLabel")}</Label>
                  <Select
                    value={sectionKey(question.sectionId) ?? "__none__"}
                    onValueChange={(v) =>
                      setQuestionSection(question.id, v === "__none__" ? null : v)
                    }
                  >
                    <SelectTrigger className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {hasFirstPage && (
                        <SelectItem value="__none__">
                          {t("builder.page.numbered", { n: "1" })}
                        </SelectItem>
                      )}
                      {sections.map((s, i) => (
                        <SelectItem key={s.id} value={s.id}>
                          {plainInline(s.title?.trim()) ||
                            t("builder.page.numbered", { n: String(i + (hasFirstPage ? 2 : 1)) })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <DeleteQuestionButton question={question} onDelete={() => removeQuestion(question.id)} />
            </div>
          </div>
          <CollapsibleContent className="grid gap-4 pt-3">
            {answerable && (
              <QuestionValidationEditor
                question={question}
                onChange={(patch) => updateQuestion(question.id, patch)}
              />
            )}

            <QuestionLogicEditor
              question={question}
              precedingQuestions={precedingQuestions}
              onChange={(patch) => updateQuestion(question.id, patch)}
            />

            <div className="flex flex-wrap items-center justify-end gap-4">
              {answerable && (
                <ResultChartSelect
                  question={question}
                  onChange={(patch) => updateQuestion(question.id, patch)}
                />
              )}

              {(survey.settings.postSubmitCombinedWordcloud
                ? inCombinedWordcloud(question, survey.settings.isQuiz)
                : survey.settings.showLiveResults) &&
                liveResultsApplicable(question.type) && (
                <div className="flex items-center gap-2">
                  <Label
                    htmlFor={`live-${question.id}`}
                    className="text-sm font-normal"
                  >
                    {t("builder.showInLiveResults")}
                  </Label>
                  <Switch
                    id={`live-${question.id}`}
                    checked={question.showInLiveResults ?? true}
                    onCheckedChange={(checked) =>
                      updateQuestion(question.id, { showInLiveResults: checked })
                    }
                  />
                </div>
              )}

              {answerable && (
                <div className="flex items-center gap-2">
                  <Label htmlFor={`required-${question.id}`} className="text-sm font-normal">
                    {t("builder.required")}
                  </Label>
                  <Switch
                    id={`required-${question.id}`}
                    checked={question.required}
                    onCheckedChange={(checked) =>
                      updateQuestion(question.id, { required: checked })
                    }
                  />
                </div>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}
