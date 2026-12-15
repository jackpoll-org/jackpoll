"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/components/ui/alert-dialog";
import { Button } from "@/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/app/components/ui/dropdown-menu";
import { getQuestionTypeDefinition } from "@/app/components/question-types/registry";
import { useTranslation } from "@/app/i18n/context";
import { isQuizGame, QUIZ_GAME_TYPES } from "@/app/lib/live/quiz-game";
import { switchableTypes, switchLosesSetup, switchType } from "@/app/lib/survey/question-type-switch";
import { storesResponses, UNSTORED_QUESTION_TYPES } from "@/app/lib/survey/response-storage";
import type { Question, QuestionType, SurveySettings } from "@/app/types/survey";

interface QuestionTypeMenuProps {
  question: Question;
  settings: SurveySettings;
  onChange: (patch: Partial<Question>) => void;
}

export function QuestionTypeMenu({ question, settings, onChange }: QuestionTypeMenuProps) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<QuestionType | null>(null);
  const { icon: Icon, labelKey } = getQuestionTypeDefinition(question.type);
  const types = switchableTypes(question.type).filter((type) => !isQuizGame(settings) || QUIZ_GAME_TYPES.has(type));
  const current = (
    <>
      <Icon className="size-4" />
      {t(labelKey)}
    </>
  );
  if (types.length === 0) return current;

  function apply(type: QuestionType) {
    onChange(switchType(question, type, settings.isQuiz));
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 font-normal"
            aria-label={`${t("builder.question.changeType")}: ${t(labelKey)}`}
            title={t("builder.question.changeType")}
          >
            {current}
            <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {types.map((type) => {
            const { icon: TypeIcon, labelKey: typeLabelKey } = getQuestionTypeDefinition(type);
            return (
              <DropdownMenuItem
                key={type}
                disabled={UNSTORED_QUESTION_TYPES.has(type) && !storesResponses(settings)}
                onSelect={() => (switchLosesSetup(question, type, settings.isQuiz) ? setPending(type) : apply(type))}
              >
                <TypeIcon className="size-4" />
                {t(typeLabelKey)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("builder.question.changeTypeConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("builder.question.changeTypeConfirmBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => pending && apply(pending)}>
              {t("builder.question.changeTypeConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
