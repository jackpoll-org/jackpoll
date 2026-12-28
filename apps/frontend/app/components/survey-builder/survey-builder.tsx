"use client";

import { useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/components/ui/tabs";
import type { Survey, UpdateSurveyRequest } from "@/app/types/survey";
import { useUpdateSurvey } from "@/app/hooks/survey";
import { getSurveyApi } from "@/app/lib/survey/api";
import { validateSurveyForSave } from "@/app/lib/survey/builder-validation";
import { useAutosave } from "@/app/hooks/use-autosave";
import { collabEnabled, resolveFollowTarget } from "@/app/lib/collab/provider";
import { BuilderProvider, useBuilder } from "./builder-context";
import { BuilderHeader } from "./builder-header";
import { QuestionCard } from "./question-card";
import { AddQuestionButton } from "./add-question-button";
import { PageTabs } from "./page-tabs";
import { BuilderSettings } from "./builder-settings";
import { RunOpenBanner, RunsCard } from "./runs-card";
import { sectionKey } from "@/app/lib/survey/pagination";
import { SurveyPlayer } from "@/app/components/survey-player/survey-player";
import { useTranslation } from "@/app/i18n/context";

function toUpdateRequest(survey: Survey): UpdateSurveyRequest {
  return {
    title: survey.title,
    description: survey.description,
    status: survey.status,
    settings: survey.settings,
    questions: survey.questions,
    sections: survey.sections,
    languages: survey.languages,
    defaultLanguage: survey.defaultLanguage,
    i18n: survey.i18n,
  };
}

async function loadSurvey(id: string): Promise<Survey> {
  const res = await getSurveyApi(id);
  if (!res.success || !res.data) throw new Error(res.error ?? "Failed to load survey");
  return res.data;
}

interface BuilderInnerProps {
  surveyId: string;
  save?: (req: UpdateSurveyRequest) => Promise<Survey>;
  load?: () => Promise<Survey>;
  ownerActions: boolean;
}

function BuilderInner({ surveyId, save, load, ownerActions }: BuilderInnerProps) {
  const { t } = useTranslation();
  const { survey, prepareSave, markSaved, reorderQuestions, locallyDirty, ready, activePageId, setAttemptedSave, presence, followingClientId } =
    useBuilder();
  const followedQuestionId = resolveFollowTarget(presence, followingClientId)?.questionId;
  const pageQuestions = survey.questions.filter(
    (q) => sectionKey(q.sectionId) === activePageId,
  );
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  const pageCollapsed = pageQuestions.every((q) => collapsedIds.has(q.id));
  const updateSurvey = useUpdateSurvey(surveyId);
  const showRuns = ownerActions && !survey.settings.liveMode;
  const [savingOverride, setSavingOverride] = useState(false);

  // One save path for both owner (REST) and passwordless collab (slug), shared
  // by the manual button and autosave; always reconciles state via markSaved.
  const persist = useCallback(
    async (req: UpdateSurveyRequest): Promise<Survey> => {
      const saved = save ? await save(req) : await updateSurvey.mutateAsync(req);
      markSaved(saved);
      return saved;
    },
    [save, updateSurvey, markSaved],
  );

  const saveLatest = useCallback(
    async () => persist(toUpdateRequest(await prepareSave(load ?? (() => loadSurvey(surveyId))))),
    [persist, prepareSave, load, surveyId],
  );

  // Debounced autosave keeps live co-editing durable without a manual Save (#85).
  const { isAutosaving, flush } = useAutosave({
    enabled: collabEnabled(),
    ready,
    locallyDirty,
    survey,
    save: saveLatest,
  });

  // Persist immediately when the tab is hidden/closed so in-flight edits aren't
  // lost if every collaborator leaves before the debounce fires.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, [flush]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function toggleCollapsed(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      reorderQuestions(String(active.id), String(over.id));
    }
  }

  async function handleSave() {
    // Validate locally first so the author sees exactly what's missing instead
    // of an opaque backend 422. Drafts may be saved incomplete; question/option
    // completeness is only required when publishing (matches the backend).
    const issues = validateSurveyForSave(survey, t, survey.status === "published");
    if (issues.length > 0) {
      setAttemptedSave(true);
      flushSync(() =>
        setCollapsedIds((prev) => new Set([...prev].filter((id) => !issues.some((i) => i.questionId === id)))),
      );
      toast.error(t("builder.validation.title", { count: String(issues.length) }), {
        description: issues.map((i) => `• ${i.message}`).join("\n"),
      });
      // Jump to the first problem question so the highlight is visible.
      const firstQuestionId = issues.find((i) => i.questionId)?.questionId;
      if (firstQuestionId) {
        document
          .querySelector(`[data-question-id="${CSS.escape(firstQuestionId)}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    try {
      setSavingOverride(true);
      await saveLatest();
      setAttemptedSave(false);
      toast.success(t("builder.saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("builder.saveFailed"));
    } finally {
      setSavingOverride(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8">
      <BuilderHeader
        onSave={handleSave}
        isSaving={
          (save ? savingOverride : updateSurvey.isPending) || isAutosaving
        }
        ownerActions={ownerActions}
      />
      {showRuns && <RunOpenBanner surveyId={surveyId} />}

      <Tabs defaultValue="edit" className="mt-6">
        <TabsList>
          <TabsTrigger value="edit">{t("builder.tab.edit")}</TabsTrigger>
          <TabsTrigger value="preview">{t("builder.tab.preview")}</TabsTrigger>
          <TabsTrigger value="settings">{t("builder.tab.settings")}</TabsTrigger>
        </TabsList>

        <TabsContent value="edit" className="grid gap-4">
          <PageTabs />
          {pageQuestions.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className="justify-self-end text-muted-foreground"
              onClick={() =>
                setCollapsedIds(new Set(pageCollapsed ? [] : survey.questions.map((q) => q.id)))
              }
            >
              {pageCollapsed ? <ChevronsUpDown className="size-4" /> : <ChevronsDownUp className="size-4" />}
              {t(pageCollapsed ? "builder.expandAll" : "builder.collapseAll")}
            </Button>
          )}
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={pageQuestions.map((q) => q.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="grid gap-4">
                {pageQuestions.map((question, index) => (
                  <QuestionCard
                    key={question.id}
                    question={question}
                    index={index}
                    total={pageQuestions.length}
                    collapsed={collapsedIds.has(question.id) && question.id !== followedQuestionId}
                    onToggleCollapsed={
                      question.id === followedQuestionId ? undefined : () => toggleCollapsed(question.id)
                    }
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
          <AddQuestionButton />
        </TabsContent>

        <TabsContent value="preview">
          <SurveyPlayer survey={withLocalPoolPoints(survey)} preview />
        </TabsContent>

        <TabsContent value="settings" className="grid gap-4">
          {showRuns && <RunsCard />}
          <BuilderSettings />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function withLocalPoolPoints(survey: Survey): Survey {
  const pools = survey.settings.questionPools;
  if (!pools?.length) return survey;
  const questionPools = pools.map(({ sectionId, count, points }) => ({ sectionId, count, points }));
  return { ...survey, settings: { ...survey.settings, questionPools } };
}

export function SurveyBuilder({
  survey,
  save,
  load,
  ownerActions = true,
}: {
  survey: Survey;
  /** Override the owner save (e.g. passwordless collab edit via slug, #22). */
  save?: (req: UpdateSurveyRequest) => Promise<Survey>;
  load?: () => Promise<Survey>;
  ownerActions?: boolean;
}) {
  return (
    <BuilderProvider initialSurvey={survey}>
      <BuilderInner surveyId={survey.id} save={save} load={load} ownerActions={ownerActions} />
    </BuilderProvider>
  );
}
