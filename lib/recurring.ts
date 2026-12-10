/**
 * "Bought before" — the recurring products list under the shopping list
 * (migrations 032–033). Everything the household ever bought (trips, rpc
 * get_purchase_history) or ever put on any list (`recurring_items` status
 * `listed`, recorded by a trigger on basket_items). The household's edits sit
 * in the same table: `pinned` = added by hand, `hidden` = removed by hand
 * (stays hidden even when bought or listed again, until restored).
 *
 * An item is identified by its key, the same everywhere:
 * 'p:<product id>' | 'c:<custom product id>' | 'n:<lower-cased name>' (old free text).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BasketItem, OverrideMap, QuantityUnit } from '@/lib/list';

export interface RecurringItem {
  key: string;
  productId: string | null;
  customProductId: string | null;
  name: string;
  category: string | null;
  imageUrl: string | null;
  /** Trips it was bought in (0 = only listed, or added by hand). */
  timesBought: number;
  /** Times it was put on a list. */
  timesListed: number;
  /** Last bought or put on a list. */
  lastUsed: string | null;
  /** Amount bought last time — what "add" puts on the list. */
  lastQuantity: number;
  lastUnit: QuantityUnit;
  pinned: boolean;
}

/** A row of `recurring_items` (an edit to the list). */
export interface RecurringEdit {
  key: string;
  status: 'pinned' | 'hidden' | 'listed';
  timesListed: number;
  lastListed: string | null;
  productId: string | null;
  customProductId: string | null;
  name: string;
  category: string | null;
}

/** Something that can be added to the recurring list by hand. */
export type RecurringCandidate = Pick<RecurringItem, 'productId' | 'customProductId' | 'name' | 'category'>;

export function keyOf(x: { productId: string | null; customProductId: string | null; name: string }): string {
  if (x.productId) return `p:${x.productId}`;
  if (x.customProductId) return `c:${x.customProductId}`;
  return `n:${x.name.trim().toLowerCase()}`;
}

/** Keys of what is on the current list (those are not offered again). */
export function basketKeys(items: BasketItem[]): Set<string> {
  return new Set(items.map((i) => keyOf({ productId: i.productId, customProductId: i.customProductId, name: i.name_he })));
}

interface HistoryRow {
  item_key: string; product_id: string | null; custom_product_id: string | null; name: string;
  category: string | null; times_bought: number; last_bought: string | null;
  last_quantity: number | string | null; last_unit: string | null;
}

export async function loadRecurring(supabase: SupabaseClient, householdId: string): Promise<{ items: RecurringItem[]; hidden: RecurringEdit[] }> {
  const [hist, edits, custom] = await Promise.all([
    supabase.rpc('get_purchase_history', { p_household: householdId }),
    supabase.from('recurring_items').select('item_key, status, product_id, custom_product_id, name, category, times_listed, last_listed_at').eq('household_id', householdId),
    supabase.from('custom_products').select('id, name, category, image_url').eq('household_id', householdId),
  ]);
  if (hist.error) throw hist.error;
  if (edits.error) throw edits.error;

  const own = new Map(((custom.data ?? []) as { id: string; name: string; category: string | null; image_url: string | null }[]).map((c) => [c.id, c]));
  const editList: RecurringEdit[] = ((edits.data ?? []) as { item_key: string; status: RecurringEdit['status']; product_id: string | null; custom_product_id: string | null; name: string; category: string | null; times_listed: number | null; last_listed_at: string | null }[])
    .map((e) => ({ key: e.item_key, status: e.status, productId: e.product_id, customProductId: e.custom_product_id, name: e.name, category: e.category, timesListed: e.times_listed ?? 0, lastListed: e.last_listed_at }));
  const editByKey = new Map(editList.map((e) => [e.key, e]));
  const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

  const byKey = new Map<string, RecurringItem>();
  for (const r of (hist.data ?? []) as HistoryRow[]) {
    // A household product that was deleted since: its trips can't be re-added by id.
    if (r.custom_product_id && !own.has(r.custom_product_id)) continue;
    const cp = r.custom_product_id ? own.get(r.custom_product_id) : undefined;
    const qty = Number(r.last_quantity);
    const e = editByKey.get(r.item_key);
    byKey.set(r.item_key, {
      key: r.item_key,
      productId: r.product_id,
      customProductId: r.custom_product_id,
      name: cp?.name ?? r.name,
      category: cp?.category ?? r.category,
      imageUrl: cp?.image_url ?? null,
      timesBought: r.times_bought,
      timesListed: e?.timesListed ?? 0,
      lastUsed: later(r.last_bought, e?.lastListed ?? null),
      lastQuantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
      lastUnit: r.last_unit === 'kg' ? 'kg' : 'unit',
      pinned: e?.status === 'pinned',
    });
  }
  for (const e of editList) {
    if (e.status === 'hidden' || byKey.has(e.key)) continue;
    if (e.customProductId && !own.has(e.customProductId)) continue;
    const cp = e.customProductId ? own.get(e.customProductId) : undefined;
    byKey.set(e.key, {
      key: e.key, productId: e.productId, customProductId: e.customProductId,
      name: cp?.name ?? e.name, category: cp?.category ?? e.category, imageUrl: cp?.image_url ?? null,
      timesBought: 0, timesListed: e.timesListed, lastUsed: e.lastListed, lastQuantity: 1, lastUnit: 'unit', pinned: e.status === 'pinned',
    });
  }

  const items = [...byKey.values()]
    .filter((i) => editByKey.get(i.key)?.status !== 'hidden')
    .sort((a, b) => b.timesBought - a.timesBought
      || b.timesListed - a.timesListed
      || (b.lastUsed ?? '').localeCompare(a.lastUsed ?? '')
      || a.name.localeCompare(b.name, 'he'));
  return { items, hidden: editList.filter((e) => e.status === 'hidden') };
}

/** Name / aisle / photo with the household's edits to a catalog product. */
export function recurringView(item: RecurringItem, overrides: OverrideMap) {
  const o = item.productId ? overrides[item.productId] : undefined;
  return { name: o?.name || item.name, category: o?.category || item.category, image: o?.image_url || item.imageUrl };
}

async function setStatus(supabase: SupabaseClient, householdId: string, c: RecurringCandidate, status: 'pinned' | 'hidden') {
  const { error } = await supabase.from('recurring_items').upsert({
    household_id: householdId,
    item_key: keyOf(c),
    status,
    product_id: c.productId,
    custom_product_id: c.customProductId,
    name: c.name.trim().slice(0, 200) || '?',
    category: c.category,
  }, { onConflict: 'household_id,item_key' });
  if (error) throw error;
}

/** Add by hand: shown in the list even if it was never bought. Also un-hides it. */
export const pinRecurring = (s: SupabaseClient, h: string, c: RecurringCandidate) => setStatus(s, h, c, 'pinned');

/** Remove: never shown again (even when bought again) until restored. */
export const hideRecurring = (s: SupabaseClient, h: string, c: RecurringCandidate) => setStatus(s, h, c, 'hidden');

/** Restore a removed item (it keeps its list history). */
export async function unhideRecurring(supabase: SupabaseClient, householdId: string, key: string) {
  const { error } = await supabase.from('recurring_items').update({ status: 'listed' }).eq('household_id', householdId).eq('item_key', key);
  if (error) throw error;
}
