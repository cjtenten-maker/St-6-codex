import { assertD12, maxDice, rollDice } from "./dice";
import { RuleError } from "./errors";

export type BonusMode = "half" | "full" | "none";

/**
 * Damage adds half the governing stat, rounded down.
 * A Combat of 11 adds 5, not 11.
 * Judge's Edge and Grino's shota add the full stat. `none` adds nothing
 * (the sheet already wrote a flat number into the dice).
 */
export function damageBonus(stat: number, mode: BonusMode): number {
  if (mode === "none") return 0;
  if (!Number.isFinite(stat)) throw new RuleError("That stat isn't a number.");
  if (mode === "full") return stat;
  return Math.floor(Math.max(0, stat) / 2);
}

/** Shared burst: two strikes of 1d6, stat bonus on the first only. */
export const BURST_STRIKES = 2;
export const BURST_DAMAGE = "1d6";

/**
 * How many strikes to roll, and which dice each one uses.
 * Burst replaces the weapon's listed shot. It does not stack with attacksPerRound.
 */
export function strikePlan(
  weapon: { damage?: string; attacksPerRound?: number; burst?: boolean } | undefined,
  bursting: boolean,
): { count: number; damage: string } {
  if (bursting && weapon?.burst) {
    return { count: BURST_STRIKES, damage: BURST_DAMAGE };
  }
  const written = weapon?.attacksPerRound ?? 1;
  const count = Number.isInteger(written) && written > 0 ? written : 1;
  return { count, damage: weapon?.damage ?? "0" };
}

/**
 * Multi-strike weapons and bursts add the stat bonus on the first strike only.
 * Later strikes are dice alone. A bonus mode of `none` stays 0 on every strike,
 * which is how Rob's paddle balls keep all four attacks unchanged.
 */
export function strikeDamageBonus(stat: number, mode: BonusMode, strikeIndex: number): number {
  if (strikeIndex > 0) return 0;
  return damageBonus(stat, mode);
}

export type AttackInput = {
  d12: number;
  /** Full stat added to the d12. Zero when the weapon has no hit stat. */
  stat: number;
  /** +2 when a tag was declared before the roll. */
  tagBonus?: number;
  /** +4 for each hero point spent after the d12. */
  heroPlus?: number;
  ac: number;
  /** +1 when the defender is holding a defensive tag. */
  defensiveAc?: number;
  tempAc?: number;
  /** Points of AC the weapon ignores (energy sword, shota, plasma grenade). */
  ignoreAc?: number;
  damageExpression: string;
  /** Already resolved with `damageBonus`. Not rolled. */
  damageBonus: number;
  energyShield?: boolean;
  overheatsOnNat1?: boolean;
  /** Faces for the damage dice, in order. Tests pass these. A miss rolls none. */
  fixedFaces?: number[];
  rng?: () => number;
  /**
   * Dice total already rolled for this attack, before the stat bonus and
   * before halving. A hero-point +4 reuses it when the blow was already a hit.
   */
  lockedDiceTotal?: number | null;
};

export type AttackOutcome = "full-potential" | "full" | "half" | "miss" | "swallowed";

export type AttackResult = {
  d12: number;
  total: number;
  effectiveAc: number;
  outcome: AttackOutcome;
  /** Harm to mark. Zero on a miss or a swallowed full-potential. */
  damage: number;
  diceTotal: number | null;
  diceText: string;
  shieldDropped: boolean;
  overheated: boolean;
  equation: string;
};

/** What the table learns from a hidden armor class. The number itself is not here. */
export type StrikeJudgment = {
  outcome: AttackOutcome;
  shieldDropped: boolean;
};

/**
 * To hit: d12 + stat vs AC.
 * Higher is full damage, a tie is half rounded down, lower is a miss.
 * A natural 12 is full potential (max dice + bonus), even if the total
 * would have missed. A natural 1 is not an automatic miss.
 * An energy shield swallows one full-potential hit, then drops.
 */
/**
 * The comparison `resolveAttack` uses.
 * `judge_foe_strike` in supabase/migrations/009_foe_defense.sql copies these branches.
 * A natural 12 is decided before armor class. A tie is half. Lower is a miss.
 */
export function classifyStrike(
  d12: number,
  total: number,
  effectiveAc: number,
  energyShield: boolean,
): StrikeJudgment {
  if (d12 === 12) {
    if (energyShield) return { outcome: "swallowed", shieldDropped: true };
    return { outcome: "full-potential", shieldDropped: false };
  }
  if (total < effectiveAc) return { outcome: "miss", shieldDropped: false };
  if (total > effectiveAc) return { outcome: "full", shieldDropped: false };
  return { outcome: "half", shieldDropped: false };
}

/** Drop `vs AC n` so a shared log or a player's result line does not carry the number. */
export function publicRollLine(equation: string): string {
  return equation.replace(/ vs AC -?\d+/g, "");
}

export function resolveAttack(input: AttackInput): AttackResult {
  const { tag, hero, total } = checkedTotal(input);
  const effectiveAc =
    input.ac + (input.defensiveAc ?? 0) + (input.tempAc ?? 0) - (input.ignoreAc ?? 0);
  return finishAttack(
    input,
    tag,
    hero,
    total,
    effectiveAc,
    classifyStrike(input.d12, total, effectiveAc, Boolean(input.energyShield)),
  );
}

/**
 * Damage for a strike whose hit, miss, half, or swallow was decided without
 * handing this phone the armor class. Dice and the stat bonus stay here.
 */
export function finishJudgedAttack(
  input: Omit<AttackInput, "ac" | "defensiveAc" | "tempAc" | "energyShield">,
  judgment: StrikeJudgment,
): AttackResult {
  const { tag, hero, total } = checkedTotal(input);
  return finishAttack(input, tag, hero, total, null, judgment);
}

function checkedTotal(input: Pick<AttackInput, "d12" | "stat" | "tagBonus" | "heroPlus">): {
  tag: number;
  hero: number;
  total: number;
} {
  assertD12(input.d12);
  const tag = input.tagBonus ?? 0;
  const hero = input.heroPlus ?? 0;
  if (tag !== 0 && tag !== 2) throw new RuleError("A tag adds +2 to the roll, or nothing.");
  if (hero < 0 || hero % 4 !== 0) throw new RuleError("A hero point adds +4 after the d12.");
  return { tag, hero, total: input.d12 + input.stat + tag + hero };
}

function finishAttack(
  input: Omit<AttackInput, "ac" | "defensiveAc" | "tempAc" | "energyShield">,
  tag: number,
  hero: number,
  total: number,
  effectiveAc: number | null,
  judgment: StrikeJudgment,
): AttackResult {
  const overheated = input.d12 === 1 && Boolean(input.overheatsOnNat1);
  const equation = equationFor(input.d12, input.stat, tag, hero, total, effectiveAc);
  const base = {
    d12: input.d12,
    total,
    effectiveAc: effectiveAc ?? 0,
    outcome: judgment.outcome,
    shieldDropped: judgment.shieldDropped,
    overheated,
    equation,
  };

  if (judgment.outcome === "swallowed") {
    return { ...base, damage: 0, diceTotal: null, diceText: "full potential" };
  }
  if (judgment.outcome === "full-potential") {
    const diceTotal = maxDice(input.damageExpression);
    return { ...base, damage: diceTotal + input.damageBonus, diceTotal, diceText: "full potential" };
  }
  if (judgment.outcome === "miss") {
    return { ...base, damage: 0, diceTotal: null, diceText: "" };
  }
  if (judgment.outcome !== "full" && judgment.outcome !== "half") {
    throw new RuleError("That strike didn't come back.");
  }

  const rolled = rollDamage(input);
  const full = rolled.diceTotal + input.damageBonus;
  return {
    ...base,
    damage: judgment.outcome === "half" ? Math.floor(full / 2) : full,
    diceTotal: rolled.diceTotal,
    diceText: rolled.diceText,
  };
}

function rollDamage(
  input: Pick<AttackInput, "damageExpression" | "lockedDiceTotal" | "rng" | "fixedFaces">,
): { diceTotal: number; diceText: string } {
  if (input.lockedDiceTotal != null) {
    return { diceTotal: input.lockedDiceTotal, diceText: String(input.lockedDiceTotal) };
  }
  const rolled = rollDice(input.damageExpression, input.rng ?? Math.random, input.fixedFaces);
  return { diceTotal: rolled.total, diceText: rolled.text };
}

function equationFor(
  d12: number,
  stat: number,
  tag: number,
  hero: number,
  total: number,
  ac: number | null,
): string {
  const parts = [`${d12}`];
  if (stat) parts.push(signed(stat));
  if (tag) parts.push(signed(tag));
  if (hero) parts.push(signed(hero));
  const line = `${parts.join(" ")} = ${total}`;
  if (ac == null) return line;
  return `${line} vs AC ${ac}`;
}

function signed(n: number): string {
  return n >= 0 ? `+ ${n}` : `− ${Math.abs(n)}`;
}

export function outcomeLabel(outcome: AttackOutcome): string {
  switch (outcome) {
    case "full-potential":
      return "Full potential";
    case "full":
      return "Full damage";
    case "half":
      return "Half damage";
    case "miss":
      return "Miss";
    case "swallowed":
      return "Swallowed";
  }
}
