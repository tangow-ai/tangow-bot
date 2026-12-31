import { useNightReview } from "@tangow/chat-ui/memory";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

function failedReview(nightFailedBots?: string[]) {
  const me = {
    dreamOn: true,
    nightStartedAt: "2026-01-02T02:00:00.000Z",
    nightEndedAt: "2026-01-02T02:03:00.000Z",
    nightFailed: true,
    nightFailedBots,
    timezone: null,
  };
  let review: ReturnType<typeof useNightReview>;
  function Probe() {
    review = useNightReview(
      me,
      "en",
      async () => me,
      () => {},
    );
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return review;
}

it.each([
  ["up to three bots", ["Chief", "Scout", "Writer"], "Chief, Scout, Writer"],
  ["no bot past three", ["Chief", "Planner", "Scout", "Writer"], ""],
  ["a repeated name once", ["Scout", "Scout"], "Scout"],
  ["no bot on an older server", undefined, ""],
])("a failed review names %s", (_, bots, shown) => {
  expect(failedReview(bots)).toEqual({ state: "failed", bots: shown });
});
