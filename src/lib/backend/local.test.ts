import { describe, expect, it } from "vitest";
import { DEMO_PLAYERS, ID } from "../ids";
import { createLocalApi } from "./local";
import { createMemoryStore } from "./memory";

describe("local table, two phones on one machine", () => {
  it("hides the other sheet, shares the portrait, and hands the GM screen across", () => {
    const store = createMemoryStore();
    const corbin = createLocalApi(store);
    const trish = createLocalApi(store);
    const justin = createLocalApi(store);
    corbin.setViewer({ ...DEMO_PLAYERS[0] });
    trish.setViewer({ ...DEMO_PLAYERS[1] });
    justin.setViewer({ ...DEMO_PLAYERS[2] });
    corbin.ensureDemo();

    trish.dispatch("SEAL6", { type: "claim", characterId: ID.elowynne });
    trish.dispatch("SEAL6", { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 25, notes: "secret glass" } });
    trish.dispatch("SEAL6", { type: "setPortrait", characterId: ID.elowynne, portraitPath: "data:image/jpeg;base64,abc" });

    const seen: boolean[] = [];
    corbin.subscribe(() => {
      const card = corbin.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne);
      if (card) seen.push(Boolean(card.down));
    });

    trish.dispatch("SEAL6", { type: "patchCharacter", characterId: ID.elowynne, patch: { hp: 0 } });

    const hidden = corbin.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne);
    expect(hidden?.concealed).toBe(true);
    expect(hidden?.name).toBe("Elowynne");
    expect(hidden?.down).toBe(true);
    expect(hidden?.claimed).toBe(true);
    expect(hidden?.portraitPath).toBe("data:image/jpeg;base64,abc");
    expect(hidden?.notes).toBe("");
    expect(hidden?.hpMax).toBe(0);
    expect(hidden?.ownerId).toBeNull();
    expect(seen.at(-1)).toBe(true);
    expect(justin.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne)?.portraitPath).toContain("data:image");
    expect(trish.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne)?.notes).toContain("secret glass");
    expect(trish.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne)?.hp).toBe(0);
    expect(corbin.exportJson("SEAL6")).not.toContain("secret glass");
    expect(trish.exportJson("SEAL6")).toContain("secret glass");
    expect(() => corbin.dispatch("SEAL6", { type: "patchCharacter", characterId: ID.elowynne, patch: { notes: "peek" } })).toThrow(
      /someone else|private/,
    );
    expect(() => trish.dispatch("SEAL6", { type: "setPortrait", characterId: ID.willow, portraitPath: "data:image/jpeg;base64,no" })).toThrow(
      /claim/i,
    );

    corbin.dispatch("SEAL6", { type: "claimGm" });
    expect(corbin.load("SEAL6")?.table.currentGmId).toBe(ID.corbin);
    expect(corbin.load("SEAL6")?.table.gmNotes).toContain("Elowynne's name");
    expect(corbin.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne)?.notes).toContain("secret glass");
    expect(corbin.load("SEAL6")?.characters.find((character) => character.id === ID.naibroch)?.seated).toBe(false);
    expect(trish.load("SEAL6")?.table.gmNotes).toBe("");
    expect(trish.load("SEAL6")?.characters.find((character) => character.id === ID.naibroch)?.concealed).toBe(true);

    corbin.dispatch("SEAL6", { type: "claim", characterId: ID.naibroch });
    trish.dispatch("SEAL6", { type: "claimGm" });
    expect(trish.load("SEAL6")?.table.currentGmId).toBe(ID.trish);
    expect(trish.load("SEAL6")?.table.gmNotes).toContain("Elowynne's name");
    expect(trish.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne)?.seated).toBe(false);
    expect(trish.load("SEAL6")?.characters.find((character) => character.id === ID.naibroch)?.notes.length).toBeGreaterThan(0);
    expect(corbin.load("SEAL6")?.table.gmNotes).toBe("");
    expect(corbin.load("SEAL6")?.characters.find((character) => character.id === ID.elowynne)?.concealed).toBe(true);
    expect(corbin.load("SEAL6")?.characters.find((character) => character.id === ID.naibroch)?.concealed).toBe(false);
    expect(corbin.load("SEAL6")?.characters.find((character) => character.id === ID.naibroch)?.ownerId).toBe(ID.corbin);
  });

  it("shows the trouble library only to whoever currently has the screen", () => {
    const store = createMemoryStore();
    const corbin = createLocalApi(store);
    const trish = createLocalApi(store);
    corbin.setViewer({ ...DEMO_PLAYERS[0] });
    trish.setViewer({ ...DEMO_PLAYERS[1] });
    corbin.ensureDemo();

    expect(corbin.load("SEAL6")?.trouble).toEqual([]);
    expect(trish.load("SEAL6")?.troubleFolders).toEqual([]);
    corbin.dispatch("SEAL6", { type: "claimGm" });
    expect(corbin.load("SEAL6")?.trouble.map((item) => item.name)).toContain("Cave bear");
    expect(trish.load("SEAL6")?.trouble).toEqual([]);
    expect(trish.exportJson("SEAL6")).not.toContain("Cult speaker");

    const bandit = corbin.load("SEAL6")?.trouble.find((item) => item.name === "Bandit");
    if (!bandit) throw new Error("bandit");
    corbin.dispatch("SEAL6", { type: "setTroubleArt", troubleId: bandit.id, portraitPath: "data:image/jpeg;base64,bandit" });
    corbin.dispatch("SEAL6", { type: "spawnTrouble", troubleId: bandit.id, count: 3 });
    const scene = trish.load("SEAL6");
    expect(scene?.foes.map((foe) => foe.name)).toEqual(["Bandit 1", "Bandit 2", "Bandit 3"]);
    expect(scene?.foes[0]?.concealed).toBe(true);
    expect(scene?.foes[0]?.ac).toBe(0);
    expect(scene?.foes[0]?.ignoreAc).toBeUndefined();
    expect(scene?.foes[0]?.damage).toBe("");
    expect(scene?.foes[0]?.notes).toBe("");
    expect(scene?.trouble).toEqual([]);
    const live = corbin.load("SEAL6")?.foes[0];
    expect(live?.ac).toBe(13);
    expect(live?.concealed).toBeFalsy();
    const foeId = live?.id;
    if (!foeId) throw new Error("foe");
    expect(trish.judgeFoeStrike("SEAL6", { foeId, d12: 4, total: 12, ignoreAc: 0 }).outcome).toBe("miss");
    expect(trish.judgeFoeStrike("SEAL6", { foeId, d12: 8, total: 13, ignoreAc: 0 }).outcome).toBe("half");
    expect(trish.judgeFoeStrike("SEAL6", { foeId, d12: 8, total: 11, ignoreAc: 2 }).outcome).toBe("half");
    expect(trish.judgeFoeStrike("SEAL6", { foeId, d12: 12, total: 12, ignoreAc: 0 }).outcome).toBe("full-potential");
    corbin.dispatch("SEAL6", { type: "patchFoe", foeId, patch: { energyShield: true, ignoreAc: 3 } });
    expect(trish.load("SEAL6")?.foes[0]?.energyShield).toBe(true);
    expect(trish.load("SEAL6")?.foes[0]?.ac).toBe(0);
    expect(trish.load("SEAL6")?.foes[0]?.ignoreAc).toBeUndefined();
    expect(trish.judgeFoeStrike("SEAL6", { foeId, d12: 12, total: 12, ignoreAc: 0 })).toEqual({
      outcome: "swallowed",
      shieldDropped: true,
    });
    expect(corbin.load("SEAL6")?.foes[0]?.ignoreAc).toBe(3);
    expect(corbin.load("SEAL6")?.trouble.find((item) => item.id === bandit.id)?.hp).toBe(bandit.hp);
    expect(corbin.load("SEAL6")?.trouble.find((item) => item.id === bandit.id)?.portraitPath).toContain("data:image");
    expect(corbin.exportJson("SEAL6")).toContain("Cult speaker");

    trish.dispatch("SEAL6", { type: "claimGm" });
    expect(trish.load("SEAL6")?.trouble.map((item) => item.name)).toContain("Cave bear");
    expect(trish.load("SEAL6")?.trouble.find((item) => item.name === "Bandit")?.portraitPath).toContain("data:image");
    expect(corbin.load("SEAL6")?.trouble).toEqual([]);
    expect(corbin.exportJson("SEAL6")).not.toContain("Cult speaker");
    expect(() => corbin.dispatch("SEAL6", { type: "spawnTrouble", troubleId: bandit.id, count: 1 })).toThrow(/GM/);
  });

  it("lists only the tables this person has joined, with the creator's name", () => {
    const store = createMemoryStore();
    const corbin = createLocalApi(store);
    const justin = createLocalApi(store);
    corbin.setViewer({ ...DEMO_PLAYERS[0] });
    justin.setViewer({ ...DEMO_PLAYERS[2] });
    corbin.ensureDemo();
    const code = corbin.createTable("Thursday table", false);
    expect(corbin.listTables().map((table) => table.code).sort()).toEqual(["SEAL6", code].sort());
    expect(corbin.listTables().find((table) => table.code === code)?.creatorName).toBe("Corbin");
    expect(justin.listTables().map((table) => table.code)).toEqual(["SEAL6"]);
    justin.dispatch(code, { type: "join", member: { ...DEMO_PLAYERS[2] } });
    expect(justin.listTables().map((table) => table.code).sort()).toEqual(["SEAL6", code].sort());
  });
});
