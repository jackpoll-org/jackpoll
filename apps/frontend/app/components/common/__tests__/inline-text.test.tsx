import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolvePiping } from "@/app/lib/survey/piping";
import type { Question } from "@/app/types/survey";
import { InlineText } from "../inline-text";

afterEach(cleanup);

describe("InlineText", () => {
  it("renders nested formatting as elements, on the server too", () => {
    const html = renderToStaticMarkup(<InlineText text="Is **this *really*** ~~not~~ <b>it</b>?" />);
    expect(html.replaceAll(/ class="[^"]*"/g, "")).toBe(
      "Is <strong>this </strong><strong><em>really</em></strong> <s>not</s> &lt;b&gt;it&lt;/b&gt;?",
    );
  });

  it("never interprets a piped answer as formatting", () => {
    const name = { id: "n", type: "short-answer", title: "Name" } as Question;
    const { container } = render(
      <InlineText text="Hi **{{n}}**, *why* {{n}}?" resolve={(part) => resolvePiping(part, { n: "*Eve* ~~x~~" }, [name])} />,
    );
    expect(container.textContent).toBe("Hi *Eve* ~~x~~, why *Eve* ~~x~~?");
    expect(container.querySelector("strong")?.textContent).toBe("*Eve* ~~x~~");
    expect(container.querySelectorAll("em")).toHaveLength(1);
    expect(container.querySelector("s")).toBeNull();
  });

  it("shows the fallback when nothing is left to show", () => {
    const { container } = render(<InlineText text="**{{gone}}**" resolve={() => ""} fallback="Untitled" />);
    expect(container.textContent).toBe("Untitled");
  });
});
