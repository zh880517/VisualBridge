import { strict as assert } from "node:assert";
import { test } from "node:test";
import { matchesReferencePath } from "../../../Source/Hosts/VSCode/dist/reference-path.js";

test("Unity asset reference paths match project-relative paths and file names", () => {
  assert.equal(matchesReferencePath("Assets/Game/Icons/hero.png", "Assets/Game/Icons/hero.png"), true);
  assert.equal(matchesReferencePath("Assets/Game/Icons/hero.png", "Icons/hero.png"), true);
  assert.equal(matchesReferencePath("Assets/Game/Icons/hero.png", "hero.png"), true);
  assert.equal(matchesReferencePath("Assets/Game/Icons/hero.png", "other.png"), false);
});
