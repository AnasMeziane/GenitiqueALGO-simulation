import { describe, expect, it } from "vitest";
import { CHAPTERS, isTrackId, TRACK_ORDER, TRACKS, trackChapters } from "../story/chapters";

describe("story tracks", () => {
  it("every track resolves to known chapters, and the full track is every chapter in order", () => {
    for (const id of TRACK_ORDER) expect(trackChapters(id).length).toBe(TRACKS[id].chapterIds.length);
    expect(trackChapters("full").map((c) => c.id)).toEqual(CHAPTERS.map((c) => c.id));
  });

  it("the GA story has no SA chapters and the SA story has no GA chapters", () => {
    const ga = TRACKS.ga.chapterIds;
    const sa = TRACKS.sa.chapterIds;
    expect(ga).toContain("crossover");
    expect(ga).not.toContain("acceptance");
    expect(sa).toContain("annealing");
    expect(sa).not.toContain("selection");
    // both start with the shared problem introduction (the SA chapters refer back to the random morning)
    expect(ga.slice(0, 3)).toEqual(sa.slice(0, 3));
    expect(sa).toContain("inefficient");
  });

  it("next-track links point to real tracks and hash ids are validated", () => {
    for (const id of TRACK_ORDER) if (TRACKS[id].next) expect(isTrackId(TRACKS[id].next!)).toBe(true);
    expect(isTrackId("sa")).toBe(true);
    expect(isTrackId("baselines")).toBe(false);
    expect(isTrackId("toString")).toBe(false);
  });
});
