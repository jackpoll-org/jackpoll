"use client";

import { useState } from "react";
import { Eye } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/app/components/ui/dialog";
import { surveyBackgroundStyle } from "@/app/components/survey-player/branding-frame";
import { ConfirmationScreen } from "@/app/components/survey-player/survey-player";
import { localizeSurvey, resolveContentLocale } from "@/app/lib/survey/content-i18n";
import { useTranslation } from "@/app/i18n/context";
import { useBuilder } from "./builder-context";

export function ConfirmationPreview() {
  const { t, locale } = useTranslation();
  const { survey } = useBuilder();
  const [open, setOpen] = useState(false);
  const { onePerBrowser, requireRespondentToken } = survey.settings;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Eye className="size-4" />
          {t("builder.settings.confirmationPreview")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("builder.settings.confirmationPreviewTitle")}</DialogTitle>
          <DialogDescription>{t("builder.settings.confirmationPreviewHelp")}</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg sm:p-4" style={surveyBackgroundStyle(survey)}>
          <ConfirmationScreen
            survey={localizeSurvey(survey, resolveContentLocale(survey, locale))}
            result={null}
            answers={{}}
            isEditing={false}
            preview
            queued={false}
            allowAnother={!onePerBrowser && !requireRespondentToken}
            onReset={() => setOpen(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
