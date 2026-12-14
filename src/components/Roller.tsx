"use client";

import { useMemo, useState } from "react";
import type { Action, Character, Foe, KineticTank, LogKind, Spell, StatName, Weapon } from "@/lib/model";
import { effectiveAc, statValue } from "@/lib/model";
import {
  finishJudgedAttack,
  outcomeLabel,
  overloadStrike,
  publicRollLine,
  resolveAttack,
  resolveCast,
  resolveCheck,
  spendTankPoints,
  strikeDamageBonus,
  strikePlan,
  tankToDamage,
  tankWithPoints,
  BURST_DAMAGE,
  BURST_STRIKES,
  type AttackResult,
  type CastResult,
  type CheckResult,
  type StrikeJudgment,
} from "@/lib/rules";
import { RuleError } from "@/lib/rules/errors";
import { QUICK_DCS } from "@/lib/data/catalog";
import { allyAttackLog, allyTargetLabel, foeTargetLabel, type AllyTarget } from "@/lib/table/strike";
import { Button, Kicker } from "./ui";

type Kind = "attack" | "cast" | "check";

export function Roller({
  kind,
  character,
  weapon,
  spell,
  foes,
  heroes,
  allies = [],
  canSpend,
  revealDefense = false,
  judgeFoe,
  dispatch,
  onClose,
}: {
  kind: Kind;
  character: Character;
  weapon?: Weapon;
  spell?: Spell;
  foes: Foe[];
  heroes: Character[];
  /** Other seated heroes. Hidden until the player asks to strike an ally. */
  allies?: AllyTarget[];
  canSpend: boolean;
  /** The GM types and reads armor class. A player does not. */
  revealDefense?: boolean;
  /** Asks the table how the blow landed, without receiving the foe's armor class. */
  judgeFoe?: (input: { foeId: string; d12: number; total: number; ignoreAc: number }) => Promise<StrikeJudgment>;
  dispatch: (action: Action) => Promise<unknown>;
  onClose: () => void;
}) {
  const [tagId, setTagId] = useState("");
  const [hitStat, setHitStat] = useState<StatName | "none">(weapon?.hitStat ?? "combat");
  const [targetId, setTargetId] = useState(foes[0]?.id ?? "custom");
  const [includeAllies, setIncludeAllies] = useState(false);
  const [ac, setAc] = useState(String(foes[0]?.ac ?? 12));
  const [dc, setDc] = useState(12);
  const [focus, setFocus] = useState(Boolean(character.focusOn && character.focusCastBonus));
  const [checkStat, setCheckStat] = useState<StatName>("combat");
  const [saveMade, setSaveMade] = useState(false);
  const [healId, setHealId] = useState(character.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blows, setBlows] = useState<Blow[] | null>(null);
  const [cast, setCast] = useState<CastResult | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [tankSpend, setTankSpend] = useState("0");
  const [bursting, setBursting] = useState(false);

  const foe = foes.find((item) => item.id === targetId);
  const ally = includeAllies ? allies.find((item) => item.id === targetId) : undefined;
  const plan = strikePlan(weapon, bursting);
  const count = plan.count;
  const tagArmed = Boolean(tagId);

  const title = kind === "attack" ? weapon?.name : kind === "cast" ? spell?.name : "Check";

  const rollDie = () => 1 + Math.floor(Math.random() * 12);

  const attackOnce = async (
    d12: number,
    heroPlus: number,
    locked: number | null,
    strikeIndex: number,
    shieldAlreadyDown: boolean,
  ): Promise<AttackResult> => {
    const statName = hitStat;
    const bonusName = weapon?.bonusStat ?? weapon?.hitStat ?? "none";
    const stat = statValue(character, statName);
    const tagBonus = tagArmed ? 2 : 0;
    const shared = {
      d12,
      stat,
      tagBonus,
      heroPlus,
      ignoreAc: weapon?.ignoreAc,
      damageExpression: plan.damage,
      damageBonus: strikeDamageBonus(statValue(character, bonusName), weapon?.bonusMode ?? "half", strikeIndex),
      overheatsOnNat1: weapon?.overheatsOnNat1,
      lockedDiceTotal: locked,
    };
    if (ally) {
      return resolveAttack({
        ...shared,
        ac: ally.ac,
        energyShield: Boolean(ally.energyShield) && !shieldAlreadyDown,
      });
    }
    if (!revealDefense) {
      if (!foe) throw new RuleError("Pick a foe in the scene.");
      if (!judgeFoe) throw new RuleError("That foe can't be judged from this seat.");
      // The shield swallows one full potential, then drops. The judge call still
      // sees the shield up until harm is applied, so a later 12 in this volley
      // is a normal full potential and is not sent back to be swallowed again.
      if (shieldAlreadyDown && d12 === 12) {
        return finishJudgedAttack(shared, { outcome: "full-potential", shieldDropped: false });
      }
      const judgment = await judgeFoe({
        foeId: foe.id,
        d12,
        total: d12 + stat + tagBonus + heroPlus,
        ignoreAc: weapon?.ignoreAc ?? 0,
      });
      return finishJudgedAttack(shared, judgment);
    }
    return resolveAttack({
      ...shared,
      ac: Number(ac) || 0,
      energyShield: Boolean(foe?.energyShield) && !shieldAlreadyDown,
    });
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(12);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The roll didn't land.");
    } finally {
      setBusy(false);
    }
  };

  const log = (kindName: LogKind, summary: string) => dispatch({ type: "log", kind: kindName, summary });

  const rollAttack = () =>
    run(async () => {
      const next: Blow[] = [];
      for (let index = 0; index < count; index += 1) {
        const d12 = rollDie();
        const shieldAlreadyDown = next.some((blow) => blow.result.shieldDropped);
        next.push({
          d12,
          heroPlus: 0,
          result: await attackOnce(d12, 0, null, index, shieldAlreadyDown),
        });
      }
      setBlows(next);
      const overheated = next.some((blow) => blow.result.overheated);
      if (overheated && weapon) {
        await dispatch({
          type: "patchCharacter",
          characterId: character.id,
          patch: { weapons: character.weapons.map((item) => (item.id === weapon.id ? { ...item, overheated: true } : item)) },
        });
      }
      const weaponName = bursting && weapon?.burst ? `${weapon.name} (burst)` : weapon?.name ?? "Strike";
      const rolled = attackSummary(character.name, weaponName, next.map((blow) => blow.result));
      await log("roll", ally ? `${character.name} attacks ${ally.name} (ally). ${rolled}` : rolled);
    });

  const adjust = (index: number, mode: "reroll" | "plus4") =>
    run(async () => {
      await dispatch({ type: "spendHero", characterId: character.id, reason: mode });
      const fresh = mode === "reroll" ? rollDie() : null;
      if (!blows) return;
      const next = await Promise.all(
        blows.map(async (blow, i) => {
          if (i !== index) return blow;
          const shieldAlreadyDown = blows.some((other, otherIndex) => otherIndex !== i && other.result.shieldDropped);
          if (fresh != null) {
            return { d12: fresh, heroPlus: 0, result: await attackOnce(fresh, 0, null, i, shieldAlreadyDown) };
          }
          const heroPlus = blow.heroPlus + 4;
          return {
            ...blow,
            heroPlus,
            result: await attackOnce(blow.d12, heroPlus, blow.result.diceTotal, i, shieldAlreadyDown),
          };
        }),
      );
      setBlows(next);
    });

  const rollCast = () =>
    run(async () => {
      if (!spell) return;
      const tank = character.kineticTank;
      const use = spell.tank?.use;
      const wantsSpend = Boolean(tank && (use === "spend" || use === "overload"));
      const spent = wantsSpend && tank ? commitTankSpend(tankSpend, tank.points) : 0;
      await dispatch({ type: "spendMana", characterId: character.id, amount: spell.cost });
      if (spent > 0 && tank) {
        const next = tankWithPoints(tank, spendTankPoints(tank.points, spent));
        if (use === "overload") next.overload = (tank.overload ?? 0) + spent;
        await dispatch({ type: "patchCharacter", characterId: character.id, patch: { kineticTank: next } });
      }
      const d12 = rollDie();
      const result = resolveCast({
        d12,
        arcana: character.arcana,
        dc,
        tagBonus: tagArmed ? 2 : 0,
        focusBonus: focus ? character.focusCastBonus ?? 0 : 0,
        damageExpression: spell.damage,
        healExpression: spell.heal,
        bonusMode: spell.bonusMode,
        tempAc: spell.tempAc,
      });
      if (result.success && use === "spend" && spell.tank?.pointsPerDamage) {
        result.damage = tankToDamage(spent, spell.tank.pointsPerDamage);
        result.diceText = `${spent} tank`;
      }
      if (result.success && use === "brace" && tank) {
        await dispatch({
          type: "patchCharacter",
          characterId: character.id,
          patch: { kineticTank: { ...tankWithPoints(tank, tank.points), brace: true } },
        });
      }
      setCast(result);
      const end = result.fizzle ? "Fizzle. The mana stays spent." : result.potent ? "Potent." : "It takes.";
      const spentNote = spent > 0 ? ` Spends ${spent} tank.` : "";
      await log("spell", `${character.name} casts ${spell.name} (${spell.cost} mana). ${result.equation}. ${end}${spentNote}`);
    });

  const rerollCast = () =>
    run(async () => {
      if (!spell) return;
      await dispatch({ type: "spendHero", characterId: character.id, reason: "reroll" });
      const d12 = rollDie();
      const result = resolveCast({
        d12,
        arcana: character.arcana,
        dc,
        tagBonus: tagArmed ? 2 : 0,
        focusBonus: focus ? character.focusCastBonus ?? 0 : 0,
        damageExpression: spell.damage,
        healExpression: spell.heal,
        bonusMode: spell.bonusMode,
        tempAc: spell.tempAc,
      });
      setCast(result);
      await log("spell", `${character.name} rerolls ${spell.name}. ${result.equation}. ${result.fizzle ? "Fizzle." : "It takes."}`);
    });

  const plusCast = () =>
    run(async () => {
      if (!spell || !cast) return;
      await dispatch({ type: "spendHero", characterId: character.id, reason: "plus4" });
      const previous =
        cast.total - cast.d12 - character.arcana - (tagArmed ? 2 : 0) - (focus ? character.focusCastBonus ?? 0 : 0);
      const result = resolveCast({
        d12: cast.d12,
        arcana: character.arcana,
        dc,
        tagBonus: tagArmed ? 2 : 0,
        focusBonus: focus ? character.focusCastBonus ?? 0 : 0,
        heroPlus: previous + 4,
        damageExpression: spell.damage,
        healExpression: spell.heal,
        bonusMode: spell.bonusMode,
        tempAc: spell.tempAc,
        lockedDiceTotal: cast.diceTotal,
      });
      setCast(result);
    });

  const rollCheck = () =>
    run(async () => {
      const d12 = rollDie();
      const result = resolveCheck({
        d12,
        stat: character[checkStat],
        dc,
        tagBonus: tagArmed ? 2 : 0,
      });
      setCheck(result);
      await log("roll", `${character.name} checks ${checkStat}. ${result.equation}. ${result.success ? "Success." : "Short."}`);
    });

  const harm = blows ? blows.reduce((sum, blow) => sum + shownDamage(blow.result, saveMade), 0) : 0;
  const castDamage = cast?.damage == null ? null : saveMade ? Math.floor(cast.damage / 2) : cast.damage;
  const connecting = blows?.some((blow) => blow.result.outcome !== "miss" && blow.result.outcome !== "swallowed") ?? false;
  const meleeTank = Boolean(character.kineticTank) && weapon?.melee !== false && connecting;
  const overloadPoints = meleeTank ? (character.kineticTank?.overload ?? 0) : 0;
  const parsedSpend = character.kineticTank ? parseTankSpend(tankSpend, character.kineticTank.points) : { ok: true as const, amount: 0 };
  const meleeSpend = meleeTank && overloadPoints === 0 && parsedSpend.ok ? parsedSpend.amount : 0;
  const tankBonus = overloadPoints > 0 ? overloadStrike(overloadPoints) : meleeSpend;
  const appliedHarm = harm + tankBonus;

  const applyAttack = () =>
    run(async () => {
      if ((!foe && !ally) || !blows) return;
      if (meleeTank && overloadPoints === 0) commitTankSpend(tankSpend, character.kineticTank?.points ?? 0);
      const swallowed = blows.some((blow) => blow.result.shieldDropped);
      const names = blows.map((blow) => outcomeLabel(blow.result.outcome)).join(", ");
      const tankNote =
        overloadPoints > 0
          ? ` Overload adds ${tankBonus}. The tank drops to 0.`
          : meleeSpend > 0
            ? ` ${meleeSpend} from the tank.`
            : "";
      const detail = `${names}, ${appliedHarm} damage.${tankNote}${swallowed ? " The energy shield drops." : ""}`;
      await dispatch({
        type: "applyHarm",
        target: ally ? { kind: "character", id: ally.id } : { kind: "foe", id: foe!.id },
        amount: appliedHarm,
        direction: "harm",
        breakShield: swallowed,
        summary: ally
          ? allyAttackLog(character.name, ally.name, detail)
          : `${character.name} hits ${foe!.name}: ${detail}`,
      });
      const tank = character.kineticTank;
      if (overloadPoints > 0 && tank) {
        const emptied: KineticTank = { points: 0 };
        if (tank.brace) emptied.brace = true;
        await dispatch({ type: "patchCharacter", characterId: character.id, patch: { kineticTank: emptied } });
      } else if (meleeSpend > 0 && tank) {
        await dispatch({
          type: "patchCharacter",
          characterId: character.id,
          patch: { kineticTank: tankWithPoints(tank, spendTankPoints(tank.points, meleeSpend)) },
        });
      }
      onClose();
    });

  const applyCast = () =>
    run(async () => {
      if (!spell || !cast?.success) return;
      if (castDamage != null && (foe || ally)) {
        await dispatch({
          type: "applyHarm",
          target: ally ? { kind: "character", id: ally.id } : { kind: "foe", id: foe!.id },
          amount: castDamage,
          direction: "harm",
          summary: ally
            ? `${spell.name} deals ${castDamage} to ${ally.name} (ally).`
            : `${spell.name} deals ${castDamage} to ${foe!.name}.`,
        });
      }
      if (cast.healing) {
        const who = heroes.find((hero) => hero.id === healId);
        await dispatch({
          type: "applyHarm",
          target: { kind: "character", id: healId },
          amount: cast.healing,
          direction: "heal",
          summary: `${spell.name} heals ${who?.name ?? "them"} for ${cast.healing}.`,
        });
      }
      if (cast.tempAc) {
        const ids = spell.aoeAc ? heroes.filter((hero) => hero.seated).map((hero) => hero.id) : [healId];
        await dispatch({ type: "grantCover", characterIds: ids, tempAc: cast.tempAc });
      }
      onClose();
    });

  const seatedAllies = useMemo(() => heroes.filter((hero) => hero.seated), [heroes]);

  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-ink px-4 py-5">
      <div className="mx-auto grid max-w-lg gap-4 pb-24">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Kicker>{character.name}</Kicker>
            <h2 className="font-display text-3xl leading-tight">{title}</h2>
          </div>
          <Button tone="quiet" onClick={onClose}>Close</Button>
        </div>

        {kind !== "check" ? (
          <div className="grid gap-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                className="mt-1"
                type="checkbox"
                checked={includeAllies}
                onChange={(event) => {
                  const on = event.target.checked;
                  setIncludeAllies(on);
                  if (!on && allies.some((item) => item.id === targetId)) {
                    const first = foes[0];
                    setTargetId(first?.id ?? "custom");
                    if (revealDefense && first) setAc(String(first.ac));
                  }
                }}
              />
              <span>
                Include allies
                <span className="mt-1 block text-mute">Mind control or rage. Off, so a foe stays selected.</span>
              </span>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-mute">Target</span>
              <select className="min-h-11 rounded-xl border border-line bg-panel px-3" value={targetId} onChange={(event) => {
                const id = event.target.value;
                setTargetId(id);
                if (!revealDefense) return;
                const nextFoe = foes.find((item) => item.id === id);
                const nextAlly = allies.find((item) => item.id === id);
                if (nextFoe) setAc(String(nextFoe.ac));
                else if (nextAlly) setAc(String(nextAlly.ac));
              }}>
                <optgroup label="Trouble">
                  {foes.map((item) => (
                    <option key={item.id} value={item.id}>{foeTargetLabel(item, revealDefense)}</option>
                  ))}
                </optgroup>
                {includeAllies ? (
                  <optgroup label="Allies">
                    {allies.map((item) => (
                      <option key={item.id} value={item.id}>{allyTargetLabel(item)}</option>
                    ))}
                  </optgroup>
                ) : null}
                {revealDefense ? <option value="custom">Type an AC</option> : null}
              </select>
            </label>
            {ally ? <p className="text-sm text-brass">Ally. The same armor class, shield, and save rules apply.</p> : null}
          </div>
        ) : null}

        {kind === "attack" ? (
          revealDefense ? (
            <label className="grid gap-1 text-sm">
              <span className="text-mute">AC</span>
              <input className="num min-h-11 rounded-xl border border-line bg-panel px-3" inputMode="numeric" value={ac} onChange={(event) => setAc(event.target.value)} />
            </label>
          ) : null
        ) : (
          <div className="flex flex-wrap gap-2">
            {QUICK_DCS.map((value) => (
              <Button key={value} tone={dc === value ? "brass" : "ghost"} onClick={() => setDc(value)}>DC {value}</Button>
            ))}
            <input className="num min-h-11 w-24 rounded-xl border border-line bg-panel px-3" inputMode="numeric" value={dc} aria-label="Difficulty" onChange={(event) => setDc(Number(event.target.value) || 0)} />
          </div>
        )}

        {weapon?.altHitStat ? (
          <div className="flex gap-2">
            <Button tone={hitStat === weapon.hitStat ? "brass" : "ghost"} onClick={() => setHitStat(weapon.hitStat)}>To hit {weapon.hitStat}</Button>
            <Button tone={hitStat === weapon.altHitStat ? "brass" : "ghost"} onClick={() => setHitStat(weapon.altHitStat ?? weapon.hitStat)}>
              To hit {weapon.altHitStat}
            </Button>
          </div>
        ) : null}

        {kind === "attack" && weapon?.burst && !blows ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              className="mt-1"
              type="checkbox"
              checked={bursting}
              onChange={(event) => setBursting(event.target.checked)}
            />
            <span>
              Burst at close range
              <span className="mt-1 block text-mute">
                {BURST_STRIKES} strikes of {BURST_DAMAGE}. The stat bonus lands on the first only.
              </span>
            </span>
          </label>
        ) : null}

        {kind === "check" ? (
          <div className="flex flex-wrap gap-2">
            {(["charisma", "strength", "combat", "arcana"] as StatName[]).map((stat) => (
              <Button key={stat} tone={checkStat === stat ? "brass" : "ghost"} onClick={() => setCheckStat(stat)}>
                {stat} {character[stat]}
              </Button>
            ))}
          </div>
        ) : null}

        <label className="grid gap-1 text-sm">
          <span className="text-mute">Tag, declared before the roll · +2</span>
          <select className="min-h-11 rounded-xl border border-line bg-panel px-3" value={tagId} onChange={(event) => setTagId(event.target.value)}>
            <option value="">No tag</option>
            {character.tags.map((tag) => (
              <option key={tag.id} value={tag.id}>{tag.label}</option>
            ))}
          </select>
        </label>

        {kind === "cast" && character.focusCastBonus ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={focus} onChange={(event) => setFocus(event.target.checked)} />
            Staff focus +{character.focusCastBonus} to the casting roll
          </label>
        ) : null}

        {kind === "cast" && spell?.tank && character.kineticTank && !cast ? (
          <TankCast
            spell={spell}
            points={character.kineticTank.points}
            spend={tankSpend}
            onSpend={setTankSpend}
          />
        ) : null}

        {!blows && !cast && !check ? (
          <Button disabled={busy} onClick={() => void (kind === "attack" ? rollAttack() : kind === "cast" ? rollCast() : rollCheck())}>
            {kind === "cast" ? `Spend ${spell?.cost ?? 0} and roll` : count > 1 ? `Roll ${count} attacks` : "Roll the d12"}
          </Button>
        ) : null}

        {blows?.map((blow, index) => (
          <article key={index} className="rounded-2xl border border-line bg-panel p-4">
            {count > 1 ? (
              <p className="mb-2 text-xs uppercase tracking-[0.14em] text-mute">
                Strike {index + 1}{index > 0 && (weapon?.bonusMode ?? "half") !== "none" ? " · dice only" : ""}
              </p>
            ) : null}
            <p className="num text-6xl font-medium leading-none text-brass">{blow.d12}</p>
            <p className="mt-2 text-sm text-mute">{revealDefense ? blow.result.equation : publicRollLine(blow.result.equation)}</p>
            <p className="mt-1 text-xl">{outcomeLabel(blow.result.outcome)}</p>
            <p className="num text-lg">{shownDamage(blow.result, false)} damage{blow.result.diceText ? ` · ${blow.result.diceText}` : ""}</p>
            {blow.result.overheated ? <p className="mt-2 text-sm text-hp">The weapon overheats. A rest clears it.</p> : null}
            {canSpend && character.heroPoints > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button tone="ghost" disabled={busy} onClick={() => void adjust(index, "reroll")}>Reroll · 1</Button>
                <Button tone="ghost" disabled={busy} onClick={() => void adjust(index, "plus4")}>+4 · 1</Button>
              </div>
            ) : null}
          </article>
        ))}

        {cast ? (
          <article className="rounded-2xl border border-line bg-panel p-4">
            <p className="num text-6xl font-medium leading-none text-brass">{cast.d12}</p>
            <p className="mt-2 text-sm text-mute">{cast.equation}</p>
            <p className="mt-1 text-xl">{cast.fizzle ? "Fizzle" : cast.potent ? "Potent" : "Success"}</p>
            {cast.damage != null ? <p className="num text-lg">{castDamage} damage · {cast.diceText}</p> : null}
            {cast.healing != null ? <p className="num text-lg">Heal {cast.healing}</p> : null}
            {cast.fizzle ? <p className="mt-2 text-sm text-mute">The mana stays spent.</p> : null}
            {canSpend && character.heroPoints > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button tone="ghost" disabled={busy} onClick={() => void rerollCast()}>Reroll · 1 · mana stays spent</Button>
                <Button tone="ghost" disabled={busy} onClick={() => void plusCast()}>+4 · 1</Button>
              </div>
            ) : null}
          </article>
        ) : null}

        {check ? (
          <article className="rounded-2xl border border-line bg-panel p-4">
            <p className="num text-6xl font-medium leading-none text-brass">{check.d12}</p>
            <p className="mt-2 text-sm text-mute">{check.equation}</p>
            <p className="mt-1 text-xl">{check.success ? "Success" : "Short"}</p>
          </article>
        ) : null}

        {(spell?.saveForHalf || weapon?.notes?.toLowerCase().includes("half")) && (blows || cast?.damage != null) ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={saveMade} onChange={(event) => setSaveMade(event.target.checked)} />
            They made the save. Half damage, rounded down.
          </label>
        ) : null}

        {cast?.healing ? (
          <label className="grid gap-1 text-sm">
            <span className="text-mute">Heal</span>
            <select className="min-h-11 rounded-xl border border-line bg-panel px-3" value={healId} onChange={(event) => setHealId(event.target.value)}>
              {seatedAllies.map((hero) => (
                <option key={hero.id} value={hero.id}>{hero.name}</option>
              ))}
            </select>
          </label>
        ) : null}

        {cast?.tempAc && !cast.healing ? (
          <label className="grid gap-1 text-sm">
            <span className="text-mute">{spell?.aoeAc ? "Cover lands on the seated sheets you can edit" : "Ward"}</span>
            {spell?.aoeAc ? null : (
              <select className="min-h-11 rounded-xl border border-line bg-panel px-3" value={healId} onChange={(event) => setHealId(event.target.value)}>
                {seatedAllies.map((hero) => (
                  <option key={hero.id} value={hero.id}>{hero.name}</option>
                ))}
              </select>
            )}
          </label>
        ) : null}

        {blows && meleeTank && overloadPoints > 0 ? (
          <p className="text-sm text-brass">
            Overload adds {tankBonus} to this hit, then the tank drops to 0.
          </p>
        ) : null}
        {blows && meleeTank && overloadPoints === 0 && character.kineticTank ? (
          <label className="grid gap-1 text-sm">
            <span className="text-mute">Spend tank on this melee hit · 1 point = +1 damage · {character.kineticTank.points} in the tank</span>
            <input
              className="num min-h-11 rounded-xl border border-line bg-panel px-3"
              inputMode="numeric"
              aria-label="Spend tank"
              value={tankSpend}
              onChange={(event) => setTankSpend(event.target.value)}
            />
            {parsedSpend.ok ? null : <span className="text-hp">{parsedSpend.message}</span>}
          </label>
        ) : null}

        {blows && (foe || ally) ? (
          <Button disabled={busy || appliedHarm < 0 || (meleeTank && overloadPoints === 0 && !parsedSpend.ok)} onClick={() => void applyAttack()}>
            Apply {appliedHarm} to {ally?.name ?? foe?.name}
          </Button>
        ) : null}
        {cast?.success && (cast.damage != null || cast.healing || cast.tempAc) ? (
          <Button disabled={busy} onClick={() => void applyCast()}>Apply the spell</Button>
        ) : null}

        {canSpend && character.heroPoints > 0 ? (
          <Button
            tone="quiet"
            disabled={busy}
            onClick={() => void run(async () => {
              const beat = window.prompt("What advantage do they seize?");
              if (!beat?.trim()) return;
              await dispatch({ type: "spendHero", characterId: character.id, reason: "narrative" });
              await log("hero", `${character.name}: ${beat.trim()}`);
            })}
          >
            Narrative beat · 1 hero point
          </Button>
        ) : null}

        <p className="text-sm text-mute">Hero points {character.heroPoints}. A reroll keeps the new die. A cast that misses still spends its mana.</p>
        {error ? <p className="text-sm text-hp">{error}</p> : null}
      </div>
    </div>
  );
}

function TankCast({
  spell,
  points,
  spend,
  onSpend,
}: {
  spell: Spell;
  points: number;
  spend: string;
  onSpend: (value: string) => void;
}) {
  const use = spell.tank?.use;
  if (!use) return null;
  if (use === "brace") {
    return (
      <p className="text-sm text-mute">
        Brace. If the cast takes, the next damage banks 3 tank per point instead of 2. It spends no tank.
      </p>
    );
  }
  const rate = spell.tank?.pointsPerDamage;
  const parsed = Number(spend);
  const whole = Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  const preview = whole == null ? null : rate ? tankToDamage(whole, rate) : null;
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-mute">
        {use === "overload"
          ? `Spend tank. The next melee hit adds double that, then the tank drops to 0. ${points} in the tank.`
          : rate
            ? `Spend tank. Every ${rate} points = 1 damage. ${points} in the tank.`
            : `Spend tank. The table splits it. ${points} in the tank.`}
      </span>
      <input
        className="num min-h-11 rounded-xl border border-line bg-panel px-3"
        inputMode="numeric"
        aria-label="Tank points to spend"
        value={spend}
        onChange={(event) => onSpend(event.target.value)}
      />
      {preview != null ? <span className="text-mute">{whole} tank → {preview} damage.</span> : null}
    </label>
  );
}

function parseTankSpend(raw: string, available: number): { ok: true; amount: number } | { ok: false; message: string } {
  if (raw.trim() === "") return { ok: true, amount: 0 };
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return { ok: false, message: "Spend a whole number of tank points." };
  if (parsed > available) return { ok: false, message: "Not enough in the tank." };
  return { ok: true, amount: parsed };
}

function commitTankSpend(raw: string, available: number): number {
  const parsed = parseTankSpend(raw, available);
  if (!parsed.ok) throw new RuleError(parsed.message);
  return parsed.amount;
}

type Blow = { d12: number; heroPlus: number; result: AttackResult };

function shownDamage(result: AttackResult, save: boolean): number {
  return save ? Math.floor(result.damage / 2) : result.damage;
}

function attackSummary(name: string, weapon: string, results: AttackResult[]): string {
  const parts = results.map((result) => `${publicRollLine(result.equation)}. ${outcomeLabel(result.outcome)} ${result.damage}`);
  return `${name} — ${weapon}. ${parts.join(" · ")}`;
}

export function heroAc(character: Character): number {
  return effectiveAc(character);
}
