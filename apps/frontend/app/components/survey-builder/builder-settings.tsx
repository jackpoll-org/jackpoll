"use client";

import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Textarea } from "@/app/components/ui/textarea";
import { Switch } from "@/app/components/ui/switch";
import { OutcomesEditor } from "./outcomes-editor";
import { GradingSettings } from "./grading-settings";
import { ConfirmationPreview } from "./confirmation-preview";
import { CompletionButtonsEditor } from "./completion-buttons-editor";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import { useBuilder } from "./builder-context";
import { QUIZ_GAME_DEFAULT_SECONDS } from "@/app/lib/live/quiz-game";
import { storageConflict, storesResponses } from "@/app/lib/survey/response-storage";
import { useTranslation } from "@/app/i18n/context";
import { inCombinedWordcloud } from "@/app/lib/results/combined-wordcloud";
import { BrandingCard } from "./branding-card";
import { OgPreviewCard } from "./og-preview-card";
import { ProtectionCard } from "./protection-card";
import { RetentionCard } from "./retention-card";
import { RespondentPrivacyCard } from "./respondent-privacy-card";
import { NotificationsCard } from "./notifications-card";
import { IntegrationsCard } from "./integrations-card";
import { TranslationsCard } from "./translations-card";

type ShowAnswers = "immediately" | "after-submission" | "with-answers" | "never";

/** ISO instant → value for <input type="datetime-local"> in local time. */
function toLocalInput(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Survey-level settings: confirmation (#9), quiz (#10) and availability. */
export function BuilderSettings() {
  const { t } = useTranslation();
  const { survey, updateSettings } = useBuilder();
  const settings = survey.settings;
  const stateless = !storesResponses(settings);
  const conflict = storageConflict(survey);
  const wordclouds = survey.questions.filter((q) => inCombinedWordcloud(q, settings.isQuiz));
  const combinedWordcloudHint = settings.liveMode
    ? "builder.settings.combinedWordcloudLiveMode"
    : wordclouds.length === 0
      ? "builder.settings.combinedWordcloudNoQuestion"
      : wordclouds.every((q) => q.showInLiveResults === false)
        ? "builder.settings.combinedWordcloudHidden"
        : null;

  return (
    <div className="grid gap-4">
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("builder.settings.liveResults")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex items-center gap-2">
          <Switch
            id="live-results"
            checked={settings.showLiveResults}
            disabled={stateless}
            onCheckedChange={(c) => updateSettings({ showLiveResults: c })}
          />
          <Label htmlFor="live-results" className="font-normal">
            {t("builder.settings.liveResultsToggle")}
          </Label>
        </div>
        {settings.showLiveResults && (
          <div className="flex items-center gap-2">
            <Switch
              id="post-submit-summary"
              checked={settings.postSubmitSummary}
              onCheckedChange={(c) => updateSettings({ postSubmitSummary: c })}
            />
            <Label htmlFor="post-submit-summary" className="font-normal">
              {t("builder.settings.postSubmitSummary")}
            </Label>
          </div>
        )}
        <div className="flex items-center gap-2">
          <Switch
            id="post-submit-combined-wordcloud"
            checked={settings.postSubmitCombinedWordcloud ?? false}
            disabled={stateless}
            onCheckedChange={(c) => updateSettings({ postSubmitCombinedWordcloud: c })}
          />
          <Label htmlFor="post-submit-combined-wordcloud" className="font-normal">
            {t("builder.settings.postSubmitCombinedWordcloud")}
          </Label>
        </div>
        {settings.postSubmitCombinedWordcloud && (
          <p className="text-xs text-muted-foreground">
            {t("builder.settings.postSubmitCombinedWordcloudHelp")}
          </p>
        )}
        {settings.postSubmitCombinedWordcloud && combinedWordcloudHint && (
          <p role="status" className="text-xs text-destructive">
            {t(combinedWordcloudHint)}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.liveResultsHelp")}
        </p>

        <div className="flex items-center gap-2 border-t pt-3">
          <Switch
            id="live-mode"
            checked={settings.liveMode ?? false}
            disabled={stateless}
            onCheckedChange={(c) =>
              // Live mode drives everyone through questions together; it needs
              // live results on to show each question's answers as they arrive.
              // If Quiz mode is already on, the seconds field below becomes
              // visible right now — persist its shown default immediately
              // instead of leaving it null until the user happens to edit it.
              updateSettings({
                liveMode: c,
                ...(c ? { showLiveResults: true } : {}),
                ...(c && settings.isQuiz && settings.liveQuestionSeconds == null
                  ? { liveQuestionSeconds: QUIZ_GAME_DEFAULT_SECONDS }
                  : {}),
              })
            }
          />
          <Label htmlFor="live-mode" className="font-normal">
            {t("builder.settings.liveMode")}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.liveModeHelp")}
        </p>

        {settings.liveMode && (
          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <Switch
                id="live-hide-question"
                checked={settings.liveHideQuestionOnDevices ?? false}
                onCheckedChange={(c) => updateSettings({ liveHideQuestionOnDevices: c })}
              />
              <Label htmlFor="live-hide-question" className="font-normal">
                {t("builder.settings.liveHideQuestion")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("builder.settings.liveHideQuestionHelp")}
            </p>
          </div>
        )}

        {settings.liveMode && (
          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <Switch
                id="live-pages"
                checked={settings.livePages ?? false}
                onCheckedChange={(c) => updateSettings({ livePages: c })}
              />
              <Label htmlFor="live-pages" className="font-normal">
                {t("builder.settings.livePages")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("builder.settings.livePagesHelp")}
            </p>
          </div>
        )}

        {settings.liveMode && settings.isQuiz && (
          <div className="grid gap-1.5 sm:max-w-[16rem]">
            <Label htmlFor="live-seconds" className="text-xs">
              {t("builder.settings.liveSeconds")}
            </Label>
            <Input
              id="live-seconds"
              type="number"
              min={0}
              max={300}
              value={settings.liveQuestionSeconds ?? QUIZ_GAME_DEFAULT_SECONDS}
              onChange={(e) =>
                updateSettings({
                  liveQuestionSeconds: Math.max(0, Math.min(300, Number(e.target.value) || 0)),
                })
              }
            />
            <p className="text-xs text-muted-foreground">
              {t("builder.settings.liveSecondsHelp")}
            </p>
          </div>
        )}
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("builder.settings.availability")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        <Label htmlFor="opens-at">{t("builder.settings.opensAt")}</Label>
        <Input
          id="opens-at"
          type="datetime-local"
          className="w-64"
          value={toLocalInput(settings.opensAt)}
          onChange={(e) =>
            updateSettings({
              opensAt: e.target.value
                ? new Date(e.target.value).toISOString()
                : undefined,
            })
          }
        />
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.opensAtHelp")}
        </p>

        <Label htmlFor="closes-at" className="mt-2">
          {t("builder.settings.closesAt")}
        </Label>
        <Input
          id="closes-at"
          type="datetime-local"
          className="w-64"
          value={toLocalInput(settings.closesAt)}
          onChange={(e) =>
            updateSettings({
              closesAt: e.target.value
                ? new Date(e.target.value).toISOString()
                : undefined,
            })
          }
        />
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.closesAtHelp")}
        </p>
        {settings.opensAt &&
          settings.closesAt &&
          new Date(settings.opensAt) >= new Date(settings.closesAt) && (
            <p className="text-xs text-destructive">
              {t("builder.settings.openBeforeClose")}
            </p>
          )}

        <Label htmlFor="response-limit" className="mt-2">
          {t("builder.settings.maxResponses")}
        </Label>
        <Input
          id="response-limit"
          type="number"
          min={0}
          className="w-64"
          value={settings.responseLimit ?? ""}
          disabled={stateless}
          onChange={(e) =>
            updateSettings({
              responseLimit: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          placeholder={t("builder.settings.unlimited")}
        />
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.maxResponsesHelp")}
        </p>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("builder.settings.quizMode")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex items-center gap-2">
          <Switch
            id="is-quiz"
            checked={settings.isQuiz}
            onCheckedChange={(c) =>
              // If Live mode is already on, the seconds field above becomes
              // visible right now — persist its shown default immediately,
              // same reasoning as the Live mode toggle above.
              updateSettings({
                isQuiz: c,
                ...(c && settings.liveMode && settings.liveQuestionSeconds == null
                  ? { liveQuestionSeconds: QUIZ_GAME_DEFAULT_SECONDS }
                  : {}),
              })
            }
          />
          <Label htmlFor="is-quiz" className="font-normal">
            {t("builder.settings.quizToggle")}
          </Label>
        </div>

        {settings.isQuiz && (
          <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-1">
              <Label htmlFor="time-limit" className="text-xs">
                {t("builder.settings.timeLimit")}
              </Label>
              <Input
                id="time-limit"
                type="number"
                min={0}
                value={settings.timeLimit ? Math.round(settings.timeLimit / 60) : ""}
                onChange={(e) =>
                  updateSettings({
                    timeLimit: e.target.value
                      ? Number(e.target.value) * 60
                      : undefined,
                  })
                }
                placeholder={t("builder.settings.noLimit")}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="passing-score" className="text-xs">
                {t("builder.settings.passingScore")}
              </Label>
              <Input
                id="passing-score"
                type="number"
                min={0}
                value={settings.passingScore ?? ""}
                onChange={(e) =>
                  updateSettings({
                    passingScore: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                placeholder={t("builder.settings.none")}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="show-answers" className="text-xs">
                {t("builder.settings.showAnswers")}
              </Label>
              <Select
                value={settings.showCorrectAnswers === "immediately" ? "after-submission" : (settings.showCorrectAnswers ?? "after-submission")}
                onValueChange={(v) =>
                  updateSettings({ showCorrectAnswers: v as ShowAnswers })
                }
              >
                <SelectTrigger id="show-answers">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="after-submission">{t("builder.settings.showAnswersAfter")}</SelectItem>
                  <SelectItem value="with-answers">{t("builder.settings.showAnswersWithKey")}</SelectItem>
                  <SelectItem value="never">{t("builder.settings.showAnswersNever")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <Switch
                id="do-not-store-responses"
                checked={settings.doNotStoreResponses ?? false}
                disabled={!settings.doNotStoreResponses && conflict !== null}
                onCheckedChange={(c) => updateSettings({ doNotStoreResponses: c })}
              />
              <Label htmlFor="do-not-store-responses" className="font-normal">
                {t("builder.settings.doNotStoreResponses")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("builder.settings.doNotStoreResponsesHelp")}
            </p>
            {conflict && (
              <p className={`text-xs ${stateless ? "text-destructive" : "text-muted-foreground"}`}>
                {t(
                  conflict === "settings"
                    ? "builder.settings.doNotStoreConflictSettings"
                    : "builder.settings.doNotStoreConflictQuestions",
                )}
              </p>
            )}
          </div>
          <OutcomesEditor
            outcomes={settings.outcomes ?? []}
            onChange={(o) => updateSettings({ outcomes: o })}
          />
          <GradingSettings
            surveyId={survey.id}
            settings={settings}
            onChange={updateSettings}
          />
          </>
        )}
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("builder.settings.afterSubmissionTitle")}</CardTitle>
        <CardAction>
          <ConfirmationPreview />
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="confirmation-message">{t("builder.settings.confirmationMessage")}</Label>
          <Textarea
            id="confirmation-message"
            value={settings.confirmationMessage ?? ""}
            onChange={(e) =>
              updateSettings({ confirmationMessage: e.target.value })
            }
            placeholder={t("builder.settings.confirmationPlaceholder")}
          />
          <p className="text-xs text-muted-foreground">
            {t("builder.settings.confirmationHelp")} {t("qedit.content.markdownHelp")}
          </p>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="redirect-url">{t("builder.settings.redirectUrl")}</Label>
          <Input
            id="redirect-url"
            type="url"
            value={settings.redirectUrl ?? ""}
            onChange={(e) => updateSettings({ redirectUrl: e.target.value })}
            placeholder="https://example.com/thank-you"
          />
          <p className="text-xs text-muted-foreground">
            {t("builder.settings.redirectHelp")}
          </p>
        </div>

        <CompletionButtonsEditor settings={settings} onChange={updateSettings} />

        <div className="flex items-center justify-between gap-4">
          <div className="grid gap-0.5">
            <Label htmlFor="allow-edit-responses">{t("builder.settings.allowEdit")}</Label>
            <p className="text-xs text-muted-foreground">
              {t("builder.settings.allowEditHelp")}
            </p>
          </div>
          <Switch
            id="allow-edit-responses"
            checked={settings.allowEditResponses ?? false}
            disabled={stateless}
            onCheckedChange={(c) => updateSettings({ allowEditResponses: c })}
          />
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("builder.settings.presentation")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex items-center gap-2">
          <Switch
            id="conversational"
            checked={settings.conversational ?? false}
            onCheckedChange={(c) => updateSettings({ conversational: c })}
          />
          <Label htmlFor="conversational" className="font-normal">
            {t("builder.settings.conversational")}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.conversationalHelp")}
        </p>
        <div className="flex items-center gap-2 border-t pt-3">
          <Switch
            id="show-progress-bar"
            checked={settings.showProgressBar}
            onCheckedChange={(c) => updateSettings({ showProgressBar: c })}
          />
          <Label htmlFor="show-progress-bar" className="font-normal">
            {t("builder.settings.showProgressBar")}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.showProgressBarHelp")}
        </p>
        {(["shuffleQuestions", "shuffleOptions"] as const).map((key) => (
          <div key={key} className="grid gap-3 border-t pt-3">
            <div className="flex items-center gap-2">
              <Switch
                id={key}
                checked={settings[key] ?? false}
                onCheckedChange={(c) => updateSettings({ [key]: c })}
              />
              <Label htmlFor={key} className="font-normal">
                {t(`builder.settings.${key}`)}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">{t(`builder.settings.${key}Help`)}</p>
          </div>
        ))}
        <div className="flex items-center gap-2 border-t pt-3">
          <Switch
            id="allow-save-later"
            checked={!settings.disableSaveLater && !stateless}
            disabled={stateless}
            onCheckedChange={(c) => updateSettings({ disableSaveLater: !c })}
          />
          <Label htmlFor="allow-save-later" className="font-normal">
            {t("builder.settings.allowSaveLater")}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("builder.settings.allowSaveLaterHelp")}
        </p>
      </CardContent>
    </Card>

    <BrandingCard />
    <OgPreviewCard />
    <RespondentPrivacyCard />
    <NotificationsCard />
    <ProtectionCard />
    <RetentionCard />
    <IntegrationsCard />
    {/* Own translations last — advanced, rarely edited. */}
    <TranslationsCard />
    </div>
  );
}
