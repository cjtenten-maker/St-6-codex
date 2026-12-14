import { describe, expect, it } from "vitest";
import { ID } from "../ids";
import type { Action, Character, TableState } from "../model";
import { HERO_START } from "../rules";
import { createDemoState } from "./demo";
import { exportTable, parseCodexFile } from "./export";
import { present } from "./present";
import { applyAction, type ActionContext } from "./reducer";
import { withoutId } from "../sheet-items";

function ctx(actorId: string, ids: string[]): ActionContext {
  return { actorId, now: "2026-10-23T00:00:00.000Z", id: () => ids.shift() ?? "id-extra" };
}

function run(state: TableState, action: Action, actorId: string, id = "log-1"): TableState {
  return applyAction(state, action, ctx(actorId, [id]));
}

function character(state: TableState, id: string): Character {
  const found = state.characters.find((item) => item.id === id);
  if (!found) throw new Error(id);
  return found;
}

describe("two players and a GM handoff", () => {
  it("lets Corbin take the screen, hides his notes from Trish, and hands them to her", () => {
    let state = createDemoState();
    expect(state.table.gmEligibleIds).toEqual([ID.corbin, ID.trish, ID.justin]);
    expect(present(state, ID.trish).table.gmNotes).toBe("");

    state = run(state, { type: "claimGm" }, ID.corbin, "gm-1");
    expect(state.table.currentGmId).toBe(ID.corbin);
    expect(character(state, ID.naibroch).seated).toBe(false);
    expect(character(state, ID.elowynne).seated).toBe(true);
    expect(state.table.turnOrder).not.toContain(ID.naibroch);
    expect(present(state, ID.corbin).table.gmNotes).toContain("Elowynne's name");
    expect(present(state, ID.trish).table.gmNotes).toBe("");

    state = run(state, { type: "setGmNotes", notes: "The gate is barred from the inside." }, ID.corbin, "note-1");
    state = run(state, { type: "claimGm" }, ID.trish, "gm-2");
    expect(state.table.currentGmId).toBe(ID.trish);
    expect(state.table.gmNotes).toBe("The gate is barred from the inside.");
    expect(character(state, ID.elowynne).seated).toBe(false);
    expect(character(state, ID.naibroch).seated).toBe(false);
    expect(present(state, ID.trish).table.gmNotes).toContain("barred");
    expect(present(state, ID.corbin).table.gmNotes).toBe("");
  });

  it("refuses the screen to someone who isn't eligible", () => {
    const guest = { id: "10000000-0000-4000-8000-000000000009", displayName: "Guest", email: "guest@table.local" };
    let state = run(createDemoState(), { type: "join", member: guest }, ID.corbin);
    expect(() => run(state, { type: "claimGm" }, guest.id)).toThrow(/eligible/i);
    expect(() =>
      run(state, { type: "setEligible", memberIds: [ID.corbin, ID.trish, ID.justin, guest.id, ID.corbin] }, guest.id),
    ).toThrow(/GM/);
    state = run(
      state,
      { type: "setEligible", memberIds: [ID.corbin, ID.trish, ID.justin, guest.id] },
      ID.corbin,
    );
    expect(state.table.gmEligibleIds).toHaveLength(4);
    expect(() =>
      run(state, { type: "setEligible", memberIds: [ID.corbin, ID.trish, ID.justin, guest.id, "10000000-0000-4000-8000-000000000008"] }, ID.corbin),
    ).toThrow(/isn't at this table|limit/i);
  });

  it("resets hero points only for heroes in the seats", () => {
    let state = createDemoState();
    state = {
      ...state,
      characters: state.characters.map((item) => {
        if (item.id === ID.elowynne) return { ...item, heroPoints: 8 };
        if (item.id === ID.naibroch) return { ...item, heroPoints: 6 };
        return item;
      }),
    };
    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(state, { type: "startSession" }, ID.corbin, "session");
    expect(state.table.sessionActive).toBe(true);
    expect(character(state, ID.elowynne).heroPoints).toBe(HERO_START);
    expect(character(state, ID.naibroch).heroPoints).toBe(6);
    expect(character(state, ID.naibroch).seated).toBe(false);
  });

  it("rests only the seated, and a long rest fills hit points", () => {
    let state = run(createDemoState(), { type: "claimGm" }, ID.corbin, "gm");
    state = applyAction(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 9,
        direction: "harm",
        onlySeated: true,
        summary: "Elowynne takes 9.",
      },
      ctx(ID.corbin, ["harm"]),
    );
    state = applyAction(
      state,
      { type: "spendMana", characterId: ID.elowynne, amount: 8 },
      ctx(ID.corbin, ["mana"]),
    );
    state = applyAction(
      state,
      { type: "patchCharacter", characterId: ID.naibroch, patch: { hp: 20, mana: 4, tempAc: 2 } },
      ctx(ID.corbin, ["patch"]),
    );
    state = run(state, { type: "shortRest" }, ID.corbin, "short");
    expect(character(state, ID.elowynne).hp).toBe(20);
    expect(character(state, ID.elowynne).mana).toBe(20);
    expect(character(state, ID.naibroch).hp).toBe(20);
    expect(character(state, ID.naibroch).mana).toBe(4);
    expect(character(state, ID.naibroch).tempAc).toBe(2);

    state = applyAction(
      state,
      { type: "spendMana", characterId: ID.reginald, amount: 0 },
      ctx(ID.corbin, ["noop"]),
    );
    state = run(state, { type: "longRest" }, ID.corbin, "long");
    expect(character(state, ID.elowynne).hp).toBe(29);
    expect(character(state, ID.elowynne).mana).toBe(20);
    expect(character(state, ID.reginald).mana).toBe(20);
    expect(character(state, ID.reginald).hp).toBe(23);
    expect(character(state, ID.naibroch).mana).toBe(4);
  });

  it("refuses a trouble strike against someone sitting out", () => {
    let state = run(createDemoState(), { type: "claimGm" }, ID.corbin, "gm");
    expect(() =>
      run(state, {
        type: "applyHarm",
        target: { kind: "character", id: ID.naibroch },
        amount: 5,
        direction: "harm",
        onlySeated: true,
        summary: "no",
      }, ID.corbin),
    ).toThrow(/seated/i);
  });

  it("caps the seats at 12 and the company at 48", () => {
    let state = run(createDemoState(), { type: "claimGm" }, ID.justin, "gm");
    const seated = state.characters.filter((item) => item.seated).map((item) => item.id);
    expect(seated).toHaveLength(9);
    expect(() => run(state, { type: "setSeated", characterIds: seated }, ID.justin)).not.toThrow();
    const tooMany = [...seated, "a", "b", "c", "d"].slice(0, 13);
    expect(() => run(state, { type: "setSeated", characterIds: tooMany }, ID.justin)).toThrow(/Twelve/);

    state = createDemoState();
    const filler = (n: number): Character => ({
      ...state.characters[2],
      id: `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      name: `Extra ${n}`,
      playerName: "",
      ownerId: null,
      seated: false,
    });
    for (let n = 0; n < 38; n++) {
      state = run(state, { type: "addCharacter", character: filler(n) }, ID.corbin, `add-${n}`);
    }
    expect(state.characters).toHaveLength(48);
    expect(() => run(state, { type: "addCharacter", character: filler(99) }, ID.corbin)).toThrow(/48/);
  });

  it("lets players reorder themselves and keeps a claimed sheet private to its player", () => {
    let state = createDemoState();
    const before = state.table.turnOrder.indexOf(ID.elowynne);
    state = run(state, { type: "moveTurn", characterId: ID.elowynne, direction: -1 }, ID.trish);
    expect(state.table.turnOrder.indexOf(ID.elowynne)).toBe(before - 1);
    state = run(state, { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    expect(() =>
      run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 1 } }, ID.corbin),
    ).toThrow(/someone else/i);
    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 12 } }, ID.trish);
    expect(character(state, ID.elowynne).hp).toBe(12);
  });

  it("caps hero points at 8 and spends one for a beat", () => {
    let state = run(createDemoState(), { type: "claimGm" }, ID.corbin, "gm");
    for (let n = 0; n < 5; n++) state = run(state, { type: "awardHero", characterId: ID.willow }, ID.corbin, `award-${n}`);
    expect(character(state, ID.willow).heroPoints).toBe(8);
    expect(() => run(state, { type: "awardHero", characterId: ID.willow }, ID.corbin)).toThrow(/cap/i);
    state = run(state, { type: "spendHero", characterId: ID.willow, reason: "narrative" }, ID.corbin, "spend");
    expect(character(state, ID.willow).heroPoints).toBe(7);
    expect(state.log.some((entry) => entry.kind === "hero" && entry.summary.includes("narrative"))).toBe(true);
  });

  it("round-trips a table through JSON, notes included only for the GM", () => {
    let state = run(createDemoState(), { type: "claimGm" }, ID.corbin, "gm");
    state = run(state, { type: "setGmNotes", notes: "Private." }, ID.corbin, "notes");
    const full = parseCodexFile(exportTable(state, true, "2026-10-23T00:00:00.000Z"));
    expect(full.includeGmNotes).toBe(true);
    expect(full.state.table.gmNotes).toBe("Private.");
    expect(full.state.characters).toHaveLength(10);
    expect(full.state.trouble.some((item) => item.name === "Wolf")).toBe(true);
    const hidden = parseCodexFile(exportTable(present(state, ID.trish), false));
    expect(hidden.state.table.gmNotes).toBe("");
    expect(hidden.includeGmNotes).toBe(false);
    expect(hidden.state.characters).toHaveLength(0);
    expect(hidden.state.trouble).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain("Judge's Edge");
    expect(JSON.stringify(hidden)).not.toContain("Cult speaker");
  });

  it("puts the suit on and off without treating it as a rest bonus", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.rob }, ID.justin, "claim");
    state = run(state, {
      type: "patchCharacter",
      characterId: ID.rob,
      patch: { suit: { on: false, onCha: 12, offCha: 9, onAc: 17, offAc: 14 } },
    }, ID.justin);
    expect(character(state, ID.rob).charisma).toBe(9);
    expect(character(state, ID.rob).ac).toBe(14);
    expect(character(state, ID.rob).hp).toBe(37);
    expect(character(state, ID.rob).hpMax).toBe(37);
  });

  it("lets the GM mend a seated hero, and keeps another player's sheet closed", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    const struck = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.naibroch },
        amount: 10,
        direction: "harm",
        summary: "Elowynne attacks Naibroch (ally): Full damage, 10 damage.",
      },
      ID.trish,
      "harm",
    );
    expect(character(struck, ID.naibroch).hp).toBe(26);
    expect(struck.log.at(-1)?.summary).toContain("(ally)");
    expect(() => run(state, { type: "grantCover", characterIds: [ID.naibroch, ID.elowynne], tempAc: 2 }, ID.trish, "cover")).toThrow(
      /someone else/,
    );
    state = run(state, { type: "claimGm" }, ID.justin, "gm");
    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.naibroch },
        amount: 10,
        direction: "harm",
        summary: "Naibroch takes 10.",
      },
      ID.justin,
      "harm-gm",
    );
    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.naibroch },
        amount: 6,
        direction: "heal",
        summary: "The GM mends Naibroch for 6.",
      },
      ID.justin,
      "heal",
    );
    expect(character(state, ID.naibroch).hp).toBe(32);
    state = run(state, { type: "grantCover", characterIds: [ID.naibroch, ID.elowynne], tempAc: 2 }, ID.justin, "cover");
    expect(character(state, ID.naibroch).tempAc).toBe(2);
    expect(character(state, ID.elowynne).tempAc).toBe(2);
    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 1,
        direction: "heal",
        summary: "Elowynne mends herself.",
      },
      ID.trish,
      "self",
    );
    expect(character(state, ID.elowynne).hp).toBe(29);
  });

  it("records rolls, harm, spells, and advances on the session log", () => {
    let state = run(createDemoState(), { type: "claimGm" }, ID.corbin, "gm");
    state = run(state, { type: "startSession" }, ID.corbin, "session");
    state = run(state, { type: "log", kind: "roll", summary: "Elowynne rolls 8 + Combat 8 = 16 vs AC 13. Full damage 9." }, ID.trish, "roll");
    state = run(state, { type: "log", kind: "spell", summary: "Thorn Lash fizzles. 1 mana spent." }, ID.corbin, "spell");
    state = run(state, { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(state, { type: "advance", characterId: ID.elowynne, text: "She remembers a hallway of blue glass." }, ID.trish, "advance");
    const kinds = state.log.map((entry) => entry.kind);
    expect(kinds).toEqual(expect.arrayContaining(["session", "roll", "spell", "advance"]));
    const line = "Elowynne — Sword. 8 + 5 = 13 vs AC 16. Half damage 4";
    state = run(state, { type: "log", kind: "roll", summary: line }, ID.trish, "ac");
    expect(present(state, ID.corbin).log.at(-1)?.summary).toContain("vs AC 16");
    expect(present(state, ID.trish).log.at(-1)?.summary).toBe("Elowynne — Sword. 8 + 5 = 13. Half damage 4");
    expect(present(state, ID.trish).log.at(-1)?.summary).not.toContain("AC");
  });
});

describe("character privacy", () => {
  it("shows other players only the public card, and follows the GM screen", () => {
    let state = createDemoState();
    state = run(state, { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 10, notes: "secret name" } }, ID.trish, "notes");
    state = run(state, { type: "setPortrait", characterId: ID.elowynne, portraitPath: "data:image/jpeg;base64,abc" }, ID.trish, "art");

    const corbin = present(state, ID.corbin);
    const card = character(corbin, ID.elowynne);
    expect(card.concealed).toBe(true);
    expect(card.name).toBe("Elowynne");
    expect(card.seated).toBe(true);
    expect(card.down).toBe(false);
    expect(card.claimed).toBe(true);
    expect(card.portraitPath).toBe("data:image/jpeg;base64,abc");
    expect(card.notes).toBe("");
    expect(card.abilities).toBe("");
    expect(card.inventory).toBe("");
    expect(card.playerName).toBe("");
    expect(card.ownerId).toBeNull();
    expect(card.weapons).toEqual([]);
    expect(card.tags).toEqual([]);
    expect(card.hp).toBe(0);
    expect(card.hpMax).toBe(0);
    expect(card.mana).toBe(0);
    expect(card.ac).toBe(0);
    expect(card.strike).toEqual({ ac: 14, energyShield: false });
    expect(card.heroPoints).toBe(0);
    expect(card.charisma).toBe(0);

    const trish = present(state, ID.trish);
    expect(character(trish, ID.elowynne).concealed).toBe(false);
    expect(character(trish, ID.elowynne).notes).toContain("secret name");
    expect(character(trish, ID.elowynne).hp).toBe(10);
    expect(character(trish, ID.naibroch).concealed).toBe(true);
    expect(character(trish, ID.naibroch).down).toBe(false);
    expect(character(trish, ID.naibroch).claimed).toBe(false);

    const hidden = present(state, ID.justin);
    expect(() => run(hidden, { type: "claim", characterId: ID.elowynne }, ID.justin)).toThrow(/claimed/);
    expect(() => run(hidden, { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 1 } }, ID.justin)).toThrow(/private/);
    expect(() => run(state, { type: "setPortrait", characterId: ID.willow, portraitPath: "data:image/jpeg;base64,no" }, ID.corbin)).toThrow(/claim/i);

    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    const asGm = present(state, ID.corbin);
    expect(character(asGm, ID.elowynne).notes).toContain("secret name");
    expect(character(asGm, ID.elowynne).hp).toBe(10);
    expect(asGm.table.gmNotes.length).toBeGreaterThan(0);
    state = run(state, { type: "setPortrait", characterId: ID.elowynne, portraitPath: "data:image/jpeg;base64,gm" }, ID.corbin, "gm-art");
    expect(character(present(state, ID.justin), ID.elowynne).portraitPath).toBe("data:image/jpeg;base64,gm");

    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { portraitFit: "cover", portraitFocus: { x: 0.4, y: 0.15 } } },
      ID.trish,
      "frame",
    );
    expect(character(state, ID.elowynne).portraitFit).toBe("cover");
    expect(character(state, ID.elowynne).portraitFocus).toEqual({ x: 0.4, y: 0.15 });
    const framed = character(present(state, ID.justin), ID.elowynne);
    expect(framed.portraitFit).toBe("cover");
    expect(framed.portraitFocus).toEqual({ x: 0.4, y: 0.15 });
    expect(framed.notes).toBe("");
    expect(framed.hp).toBe(0);
    expect(() =>
      run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { portraitFit: "contain" } }, ID.justin),
    ).toThrow(/private|someone else/i);

    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { portraitFit: "cover", portraitFocus: { x: 0.2, y: 0.3 } } },
      ID.corbin,
      "gm-frame",
    );
    expect(character(state, ID.elowynne).portraitFocus).toEqual({ x: 0.2, y: 0.3 });
    state = run(
      state,
      {
        type: "patchCharacter",
        characterId: ID.elowynne,
        patch: { portraitFit: "nope" as "cover", portraitFocus: { x: 4, y: -1 } },
      },
      ID.trish,
      "bad-frame",
    );
    expect(character(state, ID.elowynne).portraitFit).toBeUndefined();
    expect(character(state, ID.elowynne).portraitFocus).toBeUndefined();
    state = run(state, { type: "setPortrait", characterId: ID.elowynne, portraitPath: "data:image/jpeg;base64,next" }, ID.trish, "replace");
    expect(character(state, ID.elowynne).portraitPath).toBe("data:image/jpeg;base64,next");
    expect(character(state, ID.elowynne).portraitFit).toBeUndefined();
    expect(character(state, ID.elowynne).portraitFocus).toBeUndefined();

    state = run(state, { type: "claim", characterId: ID.naibroch }, ID.corbin, "own");
    state = run(state, { type: "claimGm" }, ID.trish, "handoff");
    const oldGm = present(state, ID.corbin);
    expect(oldGm.table.gmNotes).toBe("");
    expect(oldGm.trouble).toEqual([]);
    expect(character(oldGm, ID.elowynne).concealed).toBe(true);
    expect(character(oldGm, ID.elowynne).notes).toBe("");
    expect(character(oldGm, ID.naibroch).concealed).toBe(false);
    expect(character(oldGm, ID.naibroch).ownerId).toBe(ID.corbin);
    const newGm = present(state, ID.trish);
    expect(newGm.table.gmNotes.length).toBeGreaterThan(0);
    expect(newGm.trouble.some((item) => item.name === "Wolf")).toBe(true);
    expect(character(newGm, ID.naibroch).concealed).toBe(false);
    expect(character(newGm, ID.elowynne).notes).toContain("secret name");
  });

  it("claims the same row, keeps the description, and refuses a second copy of the name", () => {
    let state = createDemoState();
    const look = character(state, ID.mystie).look;
    expect(look.length).toBeGreaterThan(0);
    state = run(state, { type: "claim", characterId: ID.mystie }, ID.trish, "claim");
    expect(character(state, ID.mystie).ownerId).toBe(ID.trish);
    expect(character(state, ID.mystie).look).toBe(look);
    expect(state.characters.filter((hero) => hero.name.trim().toLowerCase() === "mystie")).toHaveLength(1);

    state = run(state, { type: "patchCharacter", characterId: ID.mystie, patch: { look: "Green cloak, gold-flecked eyes." } }, ID.trish, "look");
    expect(character(state, ID.mystie).look).toBe("Green cloak, gold-flecked eyes.");
    expect(character(present(state, ID.justin), ID.mystie).look).toBe("");

    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(state, { type: "patchCharacter", characterId: ID.mystie, patch: { look: "The GM amends the description." } }, ID.corbin, "gm-look");
    expect(character(state, ID.mystie).look).toBe("The GM amends the description.");
    expect(() =>
      run(state, { type: "patchCharacter", characterId: ID.mystie, patch: { look: "nope" } }, ID.justin),
    ).toThrow(/someone else|private/i);

    const copy = { ...character(state, ID.mystie), id: "30000000-0000-4000-8000-000000000099", ownerId: ID.justin, seated: false };
    expect(() => run(state, { type: "addCharacter", character: { ...copy, name: " mystie " } }, ID.justin)).toThrow(/already at this table/i);
    expect(state.characters.filter((hero) => hero.name.trim().toLowerCase() === "mystie")).toHaveLength(1);
  });

  it("lets the owner or the GM retire a character and keeps the sheet private from everyone else", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.mystie }, ID.trish, "claim");
    expect(state.table.turnOrder).toContain(ID.mystie);
    expect(() => run(state, { type: "removeCharacter", characterId: ID.mystie }, ID.justin)).toThrow(/player or the GM/i);
    expect(character(state, ID.mystie).id).toBe(ID.mystie);

    state = run(state, { type: "removeCharacter", characterId: ID.mystie }, ID.trish, "retire");
    expect(state.characters.some((hero) => hero.id === ID.mystie)).toBe(false);
    expect(state.table.turnOrder).not.toContain(ID.mystie);
    expect(state.log.at(-1)?.summary).toMatch(/Mystie leaves/);

    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(state, { type: "removeCharacter", characterId: ID.willow }, ID.corbin, "gm-retire");
    expect(state.characters.some((hero) => hero.id === ID.willow)).toBe(false);
    const hidden = present(state, ID.justin);
    expect(() => run(hidden, { type: "removeCharacter", characterId: ID.elowynne }, ID.justin)).toThrow(/private/);
  });

  it("marks a public card down without revealing the hit points", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 0 } }, ID.trish, "down");
    const card = character(present(state, ID.corbin), ID.elowynne);
    expect(card.down).toBe(true);
    expect(card.hpMax).toBe(0);
    expect(card.concealed).toBe(true);
  });
});

describe("trouble library", () => {
  it("keeps templates with the GM and copies numbered foes into the scene", () => {
    let state = createDemoState();
    expect(present(state, ID.trish).trouble).toEqual([]);
    expect(present(state, null).troubleFolders).toEqual([]);
    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    const template = state.trouble.find((item) => item.id === ID.bandit);
    if (!template) throw new Error("bandit");
    expect(() => applyAction(state, { type: "spawnTrouble", troubleId: ID.bandit, count: 3 }, ctx(ID.trish, ["x"]))).toThrow(/GM/);
    expect(() => run(state, { type: "removeTrouble", troubleId: ID.wolf }, ID.trish)).toThrow(/GM/);

    state = applyAction(state, { type: "spawnTrouble", troubleId: ID.bandit, count: 3 }, ctx(ID.corbin, ["a", "b", "c", "log"]));
    expect(state.foes.map((foe) => foe.name)).toEqual(["Bandit 1", "Bandit 2", "Bandit 3"]);
    expect(state.foes[0]?.hp).toBe(template.hp);
    expect(state.foes[0]?.hpMax).toBe(template.hp);
    expect(state.foes[0]?.ac).toBe(template.ac);
    expect(state.foes[0]?.attackBonus).toBe(template.attackBonus);
    expect(state.foes[0]?.damage).toBe(template.damage);
    expect(state.foes[0]?.notes).toContain("Short sword");
    expect(state.trouble.find((item) => item.id === ID.bandit)).toEqual(template);

    state = applyAction(state, { type: "spawnTrouble", troubleId: ID.bandit, count: 1 }, ctx(ID.corbin, ["d", "log2"]));
    expect(state.foes.at(-1)?.name).toBe("Bandit");
    state = applyAction(state, { type: "spawnTrouble", troubleId: ID.bandit, count: 1 }, ctx(ID.corbin, ["e", "log3"]));
    expect(state.foes.at(-1)?.name).toBe("Bandit 4");

    state = run(state, { type: "saveTrouble", trouble: { ...template, hp: 40, name: "Bandit" } }, ID.corbin, "edit");
    expect(state.trouble.find((item) => item.id === ID.bandit)?.hp).toBe(40);
    expect(state.foes[0]?.hp).toBe(template.hp);

    state = run(state, { type: "removeFolder", folderId: ID.folderBandits }, ID.corbin, "folder");
    expect(state.troubleFolders.some((folder) => folder.id === ID.folderBandits)).toBe(false);
    expect(state.trouble.find((item) => item.id === ID.bandit)?.folderId).toBeNull();
    expect(state.trouble.find((item) => item.id === ID.captain)?.folderId).toBeNull();

    state = run(state, { type: "claimGm" }, ID.trish, "handoff");
    expect(present(state, ID.corbin).trouble).toEqual([]);
    expect(present(state, ID.trish).trouble.find((item) => item.id === ID.wolf)?.name).toBe("Wolf");
    expect(present(state, ID.trish).foes).toHaveLength(5);
    const hiddenFoe = present(state, ID.justin).foes[0];
    expect(hiddenFoe?.name).toBe("Bandit 1");
    expect(hiddenFoe?.hp).toBe(template.hp);
    expect(hiddenFoe?.concealed).toBe(true);
    expect(hiddenFoe?.ac).toBe(0);
    expect(hiddenFoe?.attackBonus).toBe(0);
    expect(hiddenFoe?.damage).toBe("");
    expect(hiddenFoe?.notes).toBe("");
    expect(hiddenFoe?.ignoreAc).toBeUndefined();
    expect(present(state, ID.trish).foes[0]?.ac).toBe(template.ac);
    expect(present(state, ID.trish).foes[0]?.notes).toContain("Short sword");
    expect(present(state, ID.corbin).foes[0]?.ac).toBe(0);
    expect(present(state, ID.corbin).foes[0]?.concealed).toBe(true);
    const exported = exportTable(present(state, ID.justin), false);
    expect(exported).not.toContain("Wants the coin");
    expect(exported).not.toContain("1d8+1");
    expect(exported).not.toContain("Short sword");
  });

  it("refuses a blank name and a pile bigger than the scene tap allows", () => {
    const state = run(createDemoState(), { type: "claimGm" }, ID.corbin, "gm");
    const wolf = state.trouble.find((item) => item.id === ID.wolf);
    if (!wolf) throw new Error("wolf");
    expect(() => run(state, { type: "saveTrouble", trouble: { ...wolf, name: "  " } }, ID.corbin)).toThrow(/name/i);
    expect(() => applyAction(state, { type: "spawnTrouble", troubleId: ID.wolf, count: 13 }, ctx(ID.corbin, ["x"]))).toThrow(/12/);
  });

  it("lets the owner set a tank and Universal Credits, and refuses another player", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 13 }, credits: 16600 } },
      ID.trish,
      "set",
    );
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 13 });
    expect(character(state, ID.elowynne).credits).toBe(16600);
    expect(state.log.some((entry) => entry.kind === "credits" && entry.summary.includes("16,600 UC"))).toBe(true);
    expect(() => run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { credits: 1 } }, ID.justin)).toThrow(
      /someone else/,
    );
    expect(() =>
      run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 1 } } }, ID.justin),
    ).toThrow(/someone else/);

    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { credits: 10 } }, ID.corbin, "gm-credits");
    expect(character(state, ID.elowynne).credits).toBe(10);
  });

  it("banks tank from damage, caps it, and leaves a sheet without one alone", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 13 } } },
      ID.trish,
      "tank",
    );
    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 4,
        direction: "harm",
        summary: "Elowynne takes 4.",
      },
      ID.corbin,
      "harm",
    );
    expect(character(state, ID.elowynne).hp).toBe(25);
    expect(character(state, ID.elowynne).kineticTank?.points).toBe(21);
    expect(state.log.at(-1)?.summary).toContain("Tank 13 → 21");

    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 22, brace: true } } },
      ID.trish,
      "brace",
    );
    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 4,
        direction: "harm",
        summary: "Elowynne takes 4.",
      },
      ID.corbin,
      "braced",
    );
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 24 });
    expect(state.log.at(-1)?.summary).toContain("Brace");

    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 3,
        direction: "heal",
        summary: "Elowynne recovers 3.",
      },
      ID.corbin,
      "heal",
    );
    expect(character(state, ID.elowynne).kineticTank?.points).toBe(24);
    expect(state.log.at(-1)?.summary).not.toContain("Tank");

    const quiet = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.reginald },
        amount: 2,
        direction: "harm",
        summary: "Reginald takes 2.",
      },
      ID.corbin,
      "plain",
    );
    expect(character(quiet, ID.reginald).kineticTank).toBeUndefined();
    expect(quiet.log.at(-1)?.summary).toBe("Reginald takes 2.");
  });

  it("lets another player land a blow that banks the tank, and refuses a public card", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 13, brace: true } } },
      ID.trish,
      "tank",
    );
    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 4,
        direction: "harm",
        breakShield: true,
        summary: "Naibroch attacks Elowynne (ally): Full damage, 4 damage.",
      },
      ID.justin,
      "ally",
    );
    expect(character(state, ID.elowynne).hp).toBe(25);
    expect(character(state, ID.elowynne).energyShield).toBe(false);
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 24 });
    expect(state.log.at(-1)?.summary).toContain("(ally)");
    expect(state.log.at(-1)?.summary).toContain("Brace");
    expect(() =>
      run(present(state, ID.justin), {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 1,
        direction: "harm",
        summary: "Again.",
      }, ID.justin),
    ).toThrow(/private/);
    expect(() => run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { notes: "nope" } }, ID.justin)).toThrow(
      /someone else/,
    );
  });

  it("empties a tank on a long rest and leaves it through a short rest", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 13, brace: true, overload: 4 } } },
      ID.trish,
      "tank",
    );
    state = run(state, { type: "shortRest" }, ID.corbin, "short");
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 13, brace: true, overload: 4 });
    state = run(state, { type: "longRest" }, ID.corbin, "long");
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 0 });
    expect(character(state, ID.reginald).kineticTank).toBeUndefined();
    expect(state.log.at(-1)?.summary).toContain("Kinetic tanks empty");
  });

  it("puts the Bronze Lion Mask on and off by the suit's hit-point bonus", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    const off = {
      on: false,
      name: "Bronze Lion Mask",
      onCha: 9,
      offCha: 9,
      onAc: 10,
      offAc: 15,
      onHpMax: 38,
      offHpMax: 28,
    };
    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { suit: off } }, ID.trish, "attach");
    expect(character(state, ID.elowynne).ac).toBe(15);
    expect(character(state, ID.elowynne).hpMax).toBe(28);
    expect(character(state, ID.elowynne).hp).toBe(28);
    expect(character(state, ID.elowynne).charisma).toBe(9);

    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { suit: { ...off, on: true } } }, ID.trish, "on");
    expect(character(state, ID.elowynne).ac).toBe(10);
    expect(character(state, ID.elowynne).hpMax).toBe(38);
    expect(character(state, ID.elowynne).hp).toBe(38);

    state = run(
      state,
      {
        type: "applyHarm",
        target: { kind: "character", id: ID.elowynne },
        amount: 4,
        direction: "harm",
        summary: "Elowynne takes 4.",
      },
      ID.trish,
      "hit",
    );
    expect(character(state, ID.elowynne).hp).toBe(34);

    state = run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { suit: off } }, ID.trish, "off");
    expect(character(state, ID.elowynne).ac).toBe(15);
    expect(character(state, ID.elowynne).hpMax).toBe(28);
    expect(character(state, ID.elowynne).hp).toBe(24);
    expect(() => run(state, { type: "patchCharacter", characterId: ID.elowynne, patch: { suit: { ...off, on: true } } }, ID.justin)).toThrow(
      /someone else/,
    );
  });

  it("drops one of two identical weapons or spells by id, and only for the owner or the GM", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.naibroch }, ID.corbin, "claim");
    const hero = character(state, ID.naibroch);
    const sample = hero.weapons[0];
    const weapons = [
      ...hero.weapons,
      { ...sample, id: "martial-1", name: "Martial Arts" },
      { ...sample, id: "martial-2", name: "Martial Arts" },
    ];
    state = run(state, { type: "patchCharacter", characterId: ID.naibroch, patch: { weapons } }, ID.corbin, "add");
    expect(character(state, ID.naibroch).hp).toBe(hero.hp);

    state = run(
      state,
      {
        type: "patchCharacter",
        characterId: ID.naibroch,
        patch: { weapons: withoutId(character(state, ID.naibroch).weapons, "martial-1") },
      },
      ID.corbin,
      "drop-weapon",
    );
    expect(character(state, ID.naibroch).weapons.filter((weapon) => weapon.name === "Martial Arts").map((weapon) => weapon.id)).toEqual([
      "martial-2",
    ]);
    expect(character(state, ID.naibroch).weapons.map((weapon) => weapon.id)).toEqual([
      ...hero.weapons.map((weapon) => weapon.id),
      "martial-2",
    ]);

    const spark = hero.spells[0];
    state = run(
      state,
      { type: "patchCharacter", characterId: ID.naibroch, patch: { spells: [...hero.spells, { ...spark, id: "spark-copy" }] } },
      ID.corbin,
      "add-spell",
    );
    state = run(
      state,
      {
        type: "patchCharacter",
        characterId: ID.naibroch,
        patch: { spells: withoutId(character(state, ID.naibroch).spells, "spark-copy") },
      },
      ID.corbin,
      "drop-spell",
    );
    expect(character(state, ID.naibroch).spells.map((spell) => spell.id)).toEqual(hero.spells.map((spell) => spell.id));
    expect(character(state, ID.naibroch).weapons.some((weapon) => weapon.id === "martial-2")).toBe(true);

    expect(() =>
      run(
        state,
        {
          type: "patchCharacter",
          characterId: ID.naibroch,
          patch: { weapons: withoutId(character(state, ID.naibroch).weapons, "martial-2") },
        },
        ID.justin,
      ),
    ).toThrow(/someone else/);
    expect(character(state, ID.naibroch).weapons.some((weapon) => weapon.id === "martial-2")).toBe(true);

    state = run(state, { type: "claimGm" }, ID.trish, "gm");
    state = run(
      state,
      {
        type: "patchCharacter",
        characterId: ID.naibroch,
        patch: { weapons: withoutId(character(state, ID.naibroch).weapons, "martial-2") },
      },
      ID.trish,
      "gm-drop",
    );
    expect(character(state, ID.naibroch).weapons.some((weapon) => weapon.name === "Martial Arts")).toBe(false);
    expect(character(state, ID.naibroch).weapons.map((weapon) => weapon.id)).toEqual(hero.weapons.map((weapon) => weapon.id));
  });

  it("lets the GM correct hit points without banking, and bank only when told", () => {
    let state = run(createDemoState(), { type: "claim", characterId: ID.elowynne }, ID.trish, "claim");
    state = run(state, { type: "claimGm" }, ID.corbin, "gm");
    state = run(
      state,
      { type: "patchCharacter", characterId: ID.elowynne, patch: { kineticTank: { points: 13, brace: true } } },
      ID.trish,
      "tank",
    );
    expect(() => run(state, { type: "setHitPoints", characterId: ID.elowynne, hp: 20 }, ID.trish)).toThrow(/GM/);

    state = run(state, { type: "setHitPoints", characterId: ID.elowynne, hp: 20 }, ID.corbin, "correct");
    expect(character(state, ID.elowynne).hp).toBe(20);
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 13, brace: true });
    expect(state.log.at(-1)?.kind).toBe("damage");
    expect(state.log.at(-1)?.summary).toContain("Correction");
    expect(state.log.at(-1)?.summary).toContain("unchanged");

    state = run(
      state,
      { type: "setHitPoints", characterId: ID.elowynne, hp: 16, countsAsDamage: true },
      ID.corbin,
      "real",
    );
    expect(character(state, ID.elowynne).hp).toBe(16);
    expect(character(state, ID.elowynne).kineticTank).toEqual({ points: 24 });
    expect(state.log.at(-1)?.summary).toContain("takes 4");
    expect(state.log.at(-1)?.summary).toContain("Brace");

    state = run(
      state,
      { type: "setHitPoints", characterId: ID.elowynne, hp: 19, countsAsDamage: true },
      ID.corbin,
      "mend",
    );
    expect(character(state, ID.elowynne).hp).toBe(19);
    expect(character(state, ID.elowynne).kineticTank?.points).toBe(24);
    expect(state.log.at(-1)?.summary).toContain("recovers 3");

    state = run(
      state,
      { type: "setHitPoints", characterId: ID.reginald, hp: 20, countsAsDamage: true },
      ID.corbin,
      "plain",
    );
    expect(character(state, ID.reginald).hp).toBe(20);
    expect(character(state, ID.reginald).kineticTank).toBeUndefined();
    expect(state.log.at(-1)?.summary).not.toContain("Tank");
  });
});
