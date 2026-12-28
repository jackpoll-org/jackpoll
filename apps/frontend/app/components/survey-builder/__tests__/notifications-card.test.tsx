import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SurveySettings } from "@/app/types/survey";

const builder = vi.hoisted(() => ({ settings: {} as Partial<SurveySettings>, updateSettings: vi.fn() }));

vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("../builder-context", () => ({
  useBuilder: () => ({
    survey: { title: "Event", settings: builder.settings },
    updateSettings: builder.updateSettings,
  }),
}));

import { NotificationsCard } from "../notifications-card";

afterEach(cleanup);

describe("NotificationsCard receipt text", () => {
  it("is only offered when receipts are on", () => {
    builder.settings = { respondentReceipts: false };
    render(<NotificationsCard />);
    expect(screen.queryByLabelText("builder.notify.receiptMessage")).toBeNull();
  });

  it("saves the text and previews it instead of the default", () => {
    builder.settings = { respondentReceipts: true, receiptMessage: "See you" };
    render(<NotificationsCard />);
    expect(screen.queryByText("builder.notify.receiptBody")).toBeNull();
    expect(screen.getAllByText("See you")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("builder.notify.receiptMessage"), { target: { value: "Room 5" } });
    expect(builder.updateSettings).toHaveBeenCalledWith({ receiptMessage: "Room 5" });
  });
});
