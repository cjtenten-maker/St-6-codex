import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(join(process.cwd(), "supabase/migrations/009_foe_defense.sql"), "utf8");

describe("foe defense migration", () => {
  it("gives players a card without armor class and keeps the foe row for the GM", () => {
    expect(sql).toMatch(/create table if not exists public\.foe_cards/i);
    expect(sql).not.toMatch(/foe_cards \([\s\S]*\bac integer/i);
    expect(sql).toMatch(/create policy foes_select on public\.foes/i);
    expect(sql).toMatch(/using \(public\.is_current_gm\(table_id\)\)/);
    expect(sql).toMatch(/create policy foe_cards_select on public\.foe_cards/i);
    expect(sql).toMatch(/using \(public\.is_member\(table_id\)\)/);
    expect(sql).toMatch(/grant select on table public\.foe_cards to authenticated/i);
    expect(sql).not.toMatch(/grant select, insert, update, delete on public\.foe_cards/i);
  });

  it("judges a strike without returning armor class", () => {
    expect(sql).toMatch(/function public\.judge_foe_strike/i);
    expect(sql).toMatch(/p_d12 = 12/);
    expect(sql).toMatch(/p_total < effective/);
    expect(sql).toMatch(/p_total > effective/);
    expect(sql).toMatch(/outcome := 'half'/);
    expect(sql).toMatch(/outcome := 'swallowed'/);
    expect(sql).toMatch(/jsonb_build_object\(\s*'outcome', outcome,\s*'shieldDropped', dropped\s*\)/);
    expect(sql).toMatch(/grant execute on function public\.judge_foe_strike\(uuid, integer, integer, integer\) to authenticated/i);
    expect(sql).toMatch(/That roll isn''t a whole number/);
    expect(sql).not.toMatch(/That roll isn't a whole number/);
    expect(sql).toMatch(/function public\.apply_foe_harm/i);
    expect(sql).toMatch(/security definer/);
    expect(sql).toMatch(/set search_path = public/);
  });

  it("strips armor class out of the shared log and publishes the card", () => {
    expect(sql).toMatch(/vs AC -\?\[0-9\]\+/);
    expect(sql).toMatch(/update public\.log_entries/);
    expect(sql).toMatch(/alter publication supabase_realtime add table public\.foe_cards/i);
    expect(sql).not.toMatch(/delete\s+from\s+storage\.objects/i);
  });
});
