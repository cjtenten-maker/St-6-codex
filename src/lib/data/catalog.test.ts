import { describe, expect, it } from "vitest";
import { BURST_DAMAGE, BURST_STRIKES, parseExpression } from "../rules";
import { WEAPONS, sheetWeaponFields, type CatalogWeapon } from "./catalog";

function weapon(id: string): CatalogWeapon {
  const found = WEAPONS.find((item) => item.id === id);
  expect(found, id).toBeTruthy();
  return found as CatalogWeapon;
}

const ADDED = [
  "club",
  "hatchet",
  "hook-blade",
  "shield-bash",
  "rapier",
  "bastard-sword",
  "battleaxe",
  "greataxe",
  "polearm",
  "flail",
  "war-pick",
  "lance",
  "whip",
  "paired-blades",
  "chainsword",
  "vibroblade",
  "monowhip",
  "stun-baton",
  "power-fist",
  "javelin",
  "throwing-stars",
  "net",
  "firebomb",
  "sling",
  "shortbow",
  "warbow",
  "hand-crossbow",
  "heavy-crossbow",
  "blowgun",
  "holdout-pistol",
  "revolver",
  "flintlock-pistol",
  "musket",
  "smg",
  "assault-rifle",
  "sniper-rifle",
  "harpoon-gun",
  "machine-gun",
  "grenade-launcher",
  "rocket-launcher",
  "napalm-flamer",
  "flashbang",
  "laser-pistol",
  "railgun",
  "stunner",
  "arc-caster",
  "knuckles",
  "martial-arts",
  "improvised",
];

describe("weapon catalog", () => {
  it("keeps unique ids and dice the roller can read", () => {
    expect(new Set(WEAPONS.map((item) => item.id)).size).toBe(WEAPONS.length);
    expect(ADDED).toHaveLength(49);
    expect(WEAPONS).toHaveLength(22 + ADDED.length);
    for (const item of WEAPONS) {
      expect(item.name.length).toBeGreaterThan(0);
      expect(item.notes.length).toBeGreaterThan(0);
      expect(() => parseExpression(item.damage)).not.toThrow();
      expect(item.bonusMode === "half" || item.bonusMode === "none").toBe(true);
    }
  });

  it("leaves the original weapons' numbers alone, and only defines the blaster's burst", () => {
    expect(weapon("energy-sword")).toMatchObject({ damage: "2d6", ignoreAc: 2, overheatsOnNat1: true, melee: true });
    expect(weapon("slug-pistol")).toMatchObject({ damage: "1d8", hitStat: "combat", melee: false });
    expect(weapon("rifle")).toMatchObject({ damage: "1d10", hitStat: "combat", melee: false });
    expect(weapon("blaster")).toMatchObject({
      damage: "2d6",
      hitStat: "combat",
      bonusMode: "half",
      burst: true,
      melee: false,
    });
    expect(weapon("blaster").attacksPerRound).toBeUndefined();
    expect(weapon("blaster").ignoreAc).toBeUndefined();
    expect(weapon("blaster").notes).toContain(BURST_DAMAGE);
    expect(weapon("shotgun")).toMatchObject({ damage: "2d6", hitStat: "arcana", bonusMode: "half", melee: false });
    expect(weapon("shotgun").burst).toBeUndefined();
    expect(weapon("shotgun").notes).toBe("Close-range burst. Magical buckshot can ignore shields, if the GM agrees.");
  });

  it("locks the gun rebalance and the flat armor ignores", () => {
    expect(weapon("revolver")).toMatchObject({ damage: "1d8", hitStat: "combat", bonusMode: "half", melee: false });
    expect(weapon("revolver").ignoreAc).toBeUndefined();
    expect(weapon("flintlock-pistol")).toMatchObject({
      damage: "1d8",
      ignoreAc: 1,
      overheatsOnNat1: true,
      melee: false,
    });
    expect(weapon("musket")).toMatchObject({ damage: "1d10", ignoreAc: 1, overheatsOnNat1: true, melee: false });
    expect(weapon("sniper-rifle")).toMatchObject({ damage: "2d8", ignoreAc: 1, hitStat: "combat", melee: false });
    expect(weapon("sniper-rifle").overheatsOnNat1).toBeUndefined();
    expect(weapon("railgun")).toMatchObject({ damage: "2d8", ignoreAc: 2, overheatsOnNat1: true, melee: false });
    expect(weapon("rocket-launcher")).toMatchObject({ damage: "4d6", hitStat: "none", bonusMode: "none", melee: false });
    expect(weapon("rocket-launcher").ignoreAc).toBeUndefined();
    expect(weapon("rocket-launcher").notes).toMatch(/vehicles and structures/);
    expect(weapon("war-pick")).toMatchObject({ damage: "1d8", ignoreAc: 1, melee: true });
    expect(weapon("war-pick").notes).not.toMatch(/17/);
    expect(weapon("vibroblade").ignoreAc).toBe(1);
    expect(weapon("laser-pistol").ignoreAc).toBe(1);
    expect(weapon("monowhip").ignoreAc).toBe(2);
    expect(weapon("flail").ignoreAc).toBeUndefined();
  });

  it("gives multi-strike weapons two attacks, and burst only where the shot can be swapped", () => {
    expect(BURST_STRIKES).toBe(2);
    expect(weapon("paired-blades")).toMatchObject({ damage: "1d4", attacksPerRound: 2, melee: true, bonusMode: "half" });
    expect(weapon("throwing-stars")).toMatchObject({ damage: "1d4", attacksPerRound: 2, melee: false });
    expect(weapon("smg")).toMatchObject({ damage: BURST_DAMAGE, attacksPerRound: BURST_STRIKES, melee: false });
    expect(weapon("smg").burst).toBeUndefined();
    expect(weapon("assault-rifle")).toMatchObject({ damage: "1d10", burst: true, melee: false });
    expect(weapon("assault-rifle").attacksPerRound).toBeUndefined();
    expect(weapon("martial-arts").attacksPerRound).toBeUndefined();
    expect(sheetWeaponFields(weapon("paired-blades")).attacksPerRound).toBe(2);
    expect(sheetWeaponFields(weapon("blaster")).burst).toBe(true);
    expect(sheetWeaponFields(weapon("smg"))).toMatchObject({ attacksPerRound: 2, damage: "1d6" });
    expect(sheetWeaponFields(weapon("smg")).burst).toBeUndefined();
  });

  it("uses the overheat flag for jam, misfire, and overheat, and Strength for the resists", () => {
    for (const id of ["chainsword", "vibroblade", "flintlock-pistol", "musket", "laser-pistol", "railgun"]) {
      expect(weapon(id).overheatsOnNat1, id).toBe(true);
    }
    for (const id of ["flail", "monowhip", "napalm-flamer", "improvised", "sniper-rifle"]) {
      expect(weapon(id).overheatsOnNat1, id).toBeUndefined();
    }
    for (const id of ["hook-blade", "whip", "net", "stun-baton", "harpoon-gun", "machine-gun", "grenade-launcher", "flashbang", "stunner"]) {
      expect(weapon(id).notes, id).toMatch(/Strength/);
    }
  });

  it("mentions half only on save-for-half weapons, so the strike screen's checkbox stays honest", () => {
    const halfNotes = WEAPONS.filter((item) => item.notes.toLowerCase().includes("half")).map((item) => item.id);
    expect(halfNotes.sort()).toEqual(["grenade-frag", "grenade-launcher", "machine-gun"]);
  });
});
