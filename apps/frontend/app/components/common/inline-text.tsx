import { Fragment, type ReactNode } from "react";
import { parseInline, type Mark } from "@/app/lib/survey/inline-format";

const WRAPPERS: Record<Mark, (children: ReactNode) => ReactNode> = {
  bold: (children) => <strong className="font-extrabold">{children}</strong>,
  italic: (children) => <em>{children}</em>,
  strike: (children) => <s>{children}</s>,
};

interface InlineTextProps {
  text: string | null | undefined;
  fallback?: ReactNode;
  resolve?: (text: string) => string;
}

export function InlineText({ text, fallback = null, resolve = (part) => part }: InlineTextProps) {
  const segments = parseInline(text ?? "").map((s) => ({ ...s, text: resolve(s.text) }));
  if (segments.every((s) => !s.text)) return fallback;
  return segments.map((s) => (
    <Fragment key={s.start}>
      {s.marks.reduceRight<ReactNode>((children, mark) => WRAPPERS[mark](children), s.text)}
    </Fragment>
  ));
}
