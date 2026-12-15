import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { InlineFormatField } from "../inline-format-field";

function Harness({ initial, floating }: { initial: string; floating?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <InlineFormatField value={value} onChange={setValue} floating={floating}>
      <input value={value} onChange={(e) => setValue(e.target.value)} />
    </InlineFormatField>
  );
}

function setup(initial: string, start: number, end = start, floating = false) {
  render(<Harness initial={initial} floating={floating} />);
  const input = screen.getByRole<HTMLInputElement>("textbox");
  input.focus();
  input.setSelectionRange(start, end);
  return input;
}

const selected = (input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!);

afterEach(cleanup);

describe("InlineFormatField", () => {
  it("formats the selection from the toolbar, keeps it selected and focused, and previews it", () => {
    const input = setup("Name two cities", 5, 8);
    expect(screen.queryByTestId("format-preview")).toBeNull();
    const bold = screen.getByRole("button", { name: "builder.format.bold" });
    expect(fireEvent.mouseDown(bold)).toBe(false);
    fireEvent.click(bold);
    expect(input.value).toBe("Name **two** cities");
    expect(selected(input)).toBe("two");
    expect(input).toHaveFocus();
    expect(screen.getByTestId("format-preview").querySelector("strong")?.textContent).toBe("two");
    fireEvent.click(screen.getByRole("button", { name: "builder.format.strikethrough" }));
    expect(input.value).toBe("Name **~~two~~** cities");
    fireEvent.click(bold);
    expect(input.value).toBe("Name ~~two~~ cities");
  });

  it("formats the word at the caret with Cmd/Ctrl+B and Cmd/Ctrl+I only", () => {
    const input = setup("Name two cities", 2);
    fireEvent.keyDown(input, { key: "b" });
    fireEvent.keyDown(input, { key: "u", metaKey: true });
    expect(input.value).toBe("Name two cities");
    expect(fireEvent.keyDown(input, { key: "b", metaKey: true })).toBe(false);
    expect(input.value).toBe("**Name** two cities");
    fireEvent.keyDown(input, { key: "i", ctrlKey: true });
    expect(input.value).toBe("***Name*** two cities");
    expect(selected(input)).toBe("Name");
  });

  it("keeps the toolbar while focus moves into it and hides it when focus leaves", () => {
    const input = setup("Name two cities", 5, 8, true);
    fireEvent.mouseUp(input);
    const bold = screen.getByRole("button", { name: "builder.format.bold" });
    fireEvent.blur(input, { relatedTarget: bold });
    expect(bold).toBeVisible();
    fireEvent.blur(bold, { relatedTarget: document.body });
    expect(screen.queryByRole("button", { name: "builder.format.bold" })).toBeNull();
  });
});
