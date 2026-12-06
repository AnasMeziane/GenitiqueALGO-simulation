// Loads the real demo bundle produced by backend/scripts/build_demo.py, so frontend
// tests run against genuine backend output instead of hand-made fixtures.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { StoryBundle } from "../lib/types";

let cached: StoryBundle | null = null;

export function loadBundle(): StoryBundle {
  if (!cached) {
    const file = resolve(__dirname, "../../public/demo/story_bundle.json");
    cached = JSON.parse(readFileSync(file, "utf8")) as StoryBundle;
  }
  return cached;
}
