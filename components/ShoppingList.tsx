'use client';

/**
 * The shopping list (Plan v2, phase 2): items grouped by aisle, as tiles
 * (photo, name, amount and line total). Tap the photo for the item's details;
 * tap anywhere else to mark it got (orange = to get, blue = got it).
 * Where got items go is a toggle at the top (localStorage `sg_list_got`):
 * - "inPlace" (default): they keep their place and change colour.
 * - "bottom": they move to a foldable "Got it" section under the aisles
 *   (open/closed in `sg_list_got_open`).
 * The older row layout was removed on 17 Dec 2026 (family feedback).
 * "Done shopping" turns the got items into a saved trip.
 * Every price shown is an estimate at the user's chain (see lib/list.ts).
 */
import React, { useEffect, useState } from 'react';
import { ArrowDownToLine, Check, ChevronDown, Minus, Pin, Plus, ShoppingCart } from 'lucide-react';
import { CATEGORIES, categoryInfo } from '@/lib/categories';
import { BasketItem, ChainMeta, OverrideMap, effective, estimate, formatQty, unitPrice } from '@/lib/list';
import type { ProductInfoMap } from '@/hooks/useProductInfo';

type Lang = 'he' | 'en';

const TEXT = {
  he: {
    items: 'פריטים', inCart: 'נלקחו', estTotal: 'סה״כ משוער', priced: 'מתוך', pricedSuffix: 'עם מחיר',
    done: 'סיימתי קנייה', save: 'שמור רשימה', clear: 'נקה רשימה', empty: 'הרשימה ריקה. חפשו מוצר או הוסיפו פריט משלכם.',
    yourPrice: 'המחיר שלך', noPrice: 'אין מחיר', edited: 'נערך', check: 'סמן כנאסף', uncheck: 'החזר לרשימה',
    notAt: (c: string) => `לא נמכר ב${c}`, cheaperAt: (c: string, p: string) => `${p} ב${c}`, mine: 'שלי', forMeals: 'לפי תכנון הארוחות',
    got: 'נלקחו', details: 'פרטי המוצר', tapHint: 'הקישו על פריט כשלקחתם אותו · על התמונה לפרטים',
    gotIt: 'נלקח', toGet: 'עוד לא נלקח', kg: 'ק״ג',
    modeInPlace: 'נשארים במקום', modeBottom: 'יורדים למטה',
    modeInPlaceHint: 'מה שנלקח נשאר במקומו ומשנה צבע. הקישו כדי להעביר לרשימה מתקפלת למטה', modeBottomHint: 'מה שנלקח עובר לרשימה מתקפלת למטה. הקישו כדי להשאיר במקום',
  },
  en: {
    items: 'items', inCart: 'Got it', estTotal: 'Estimated total', priced: 'of', pricedSuffix: 'priced',
    done: 'Done shopping', save: 'Save list', clear: 'Clear list', empty: 'Your list is empty. Search for a product or add your own item.',
    yourPrice: 'your price', noPrice: 'no price', edited: 'edited', check: 'Mark as picked', uncheck: 'Back to the list',
    notAt: (c: string) => `not sold at ${c}`, cheaperAt: (c: string, p: string) => `${p} at ${c}`, mine: 'mine', forMeals: 'from the meal plan',
    got: 'got', details: 'Product details', tapHint: 'Tap an item when you’ve got it · tap the photo for details',
    gotIt: 'got it', toGet: 'still to get', kg: 'kg',
    modeInPlace: 'Got items stay', modeBottom: 'Got items move down',
    modeInPlaceHint: 'Got items stay in place and change colour. Tap to move them to a foldable list at the bottom', modeBottomHint: 'Got items move to a foldable list at the bottom. Tap to keep them in place',
  },
};

export interface ShoppingListProps {
  items: BasketItem[];
  overrides: OverrideMap;
  chains: ChainMeta[];
  /** The user's chain: every price is shown at this chain. */
  homeChainId: string | null;
  /** Open Food Facts photo + health grade per catalog product (phase 5). */
  productInfo?: ProductInfoMap;
  lang: Lang;
  onToggle: (id: string) => void;
  onQuantity: (id: string, delta: number) => void;
  onEdit: (id: string) => void;
  onDone: () => void;
  onSave: () => void;
  onClear: () => void;
}

/** Tile layout: photo (→ details), name, amount with the line total under it. Tap the rest to mark it got. */
function Tile({ item, overrides, homeChainId, info, lang, onToggle, onQuantity, onEdit }: {
  item: BasketItem; overrides: OverrideMap; homeChainId: string | null; info?: ProductInfoMap[string]; lang: Lang;
  onToggle: () => void; onQuantity: (d: number) => void; onEdit: () => void;
}) {
  const tx = TEXT[lang];
  const eff = effective(item, overrides);
  const photo = eff.image || info?.image_url || null;
  const { price } = unitPrice(item, overrides, homeChainId);
  const line = price != null ? price * item.quantity : null;
  const aisle = categoryInfo(eff.category);
  const got = item.checked;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={got}
      aria-label={`${eff.name}: ${got ? tx.gotIt : tx.toGet}`}
      onClick={onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
      className="flex items-center gap-3 p-2 pe-2.5 min-h-[80px] rounded-2xl border-2 cursor-pointer select-none transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
      style={{
        background: got ? 'var(--tile-got-bg)' : 'var(--tile-todo-bg)',
        borderColor: got ? 'var(--tile-got-border)' : 'var(--tile-todo-border)',
      }}
    >
      {/* Photo → the item's details */}
      <button
        type="button"
        onClick={(e) => { stop(e); onEdit(); }}
        onKeyDown={stop}
        aria-label={`${tx.details}: ${eff.name}`}
        className="relative w-16 h-16 shrink-0 rounded-xl overflow-hidden ring-1 ring-black/5 bg-[var(--color-bg-panel)]"
      >
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="" loading="lazy" className="w-full h-full object-cover" />
        ) : (
          // Generic picture: the aisle's colour and icon.
          <span className="w-full h-full flex items-center justify-center text-3xl" style={{ background: `var(--aisle-${aisle.key})` }} aria-hidden>{aisle.icon}</span>
        )}
        {got && (
          <span key="got" className="sg-pop absolute bottom-1 end-1 w-5 h-5 rounded-full flex items-center justify-center text-white shadow" style={{ background: 'var(--tile-got-mark)' }}>
            <Check className="w-3.5 h-3.5" strokeWidth={3} />
          </span>
        )}
      </button>

      {/* Name */}
      <span className="flex-1 min-w-0 flex flex-col gap-1">
        <span className="text-[15px] font-semibold leading-snug line-clamp-3 break-words text-[var(--color-text-primary)]" dir="auto">{eff.name}</span>
        <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: got ? 'var(--tile-got-mark)' : 'var(--tile-todo-mark)' }}>
          {got ? tx.gotIt : tx.toGet}
        </span>
      </span>

      {/* Amount, then the line total under it */}
      <span className="shrink-0 flex flex-col items-center gap-1" onClick={stop} onKeyDown={stop}>
        <span className="flex items-center rounded-xl bg-[var(--color-bg-panel)] border border-[var(--color-border)]">
          <button type="button" onClick={() => onQuantity(-1)} aria-label="−" className="w-9 h-9 flex items-center justify-center text-[var(--color-text-secondary)]"><Minus className="w-4 h-4" /></button>
          <span className="min-w-[30px] text-center font-mono text-sm font-bold text-[var(--color-text-primary)] leading-none">
            {formatQty(item.quantity, undefined, lang)}
            {item.unit === 'kg' && <span className="block text-[9px] font-sans font-normal text-[var(--color-text-muted)] mt-0.5">{tx.kg}</span>}
          </span>
          <button type="button" onClick={() => onQuantity(1)} aria-label="+" className="w-9 h-9 flex items-center justify-center text-[var(--color-text-secondary)]"><Plus className="w-4 h-4" /></button>
        </span>
        <span className="font-mono text-[15px] font-bold text-[var(--color-text-primary)]">{line != null ? `₪${line.toFixed(2)}` : '—'}</span>
      </span>
    </div>
  );
}

const GOT_KEY = 'sg_list_got';

export function ShoppingList({ items, overrides, homeChainId, productInfo, lang, onToggle, onQuantity, onEdit, onDone, onSave, onClear }: ShoppingListProps) {
  const tx = TEXT[lang];
  // Got items: stay in their aisle (just change colour), or move to a foldable "Got it" section at the bottom.
  const [gotMode, setGotMode] = useState<'inPlace' | 'bottom'>('inPlace');
  const [gotOpen, setGotOpen] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(GOT_KEY) === 'bottom') setGotMode('bottom');
      if (localStorage.getItem(`${GOT_KEY}_open`) === '0') setGotOpen(false);
    } catch { /* ignore */ }
  }, []);
  const switchGotMode = () => {
    const next = gotMode === 'inPlace' ? 'bottom' : 'inPlace';
    setGotMode(next);
    try { localStorage.setItem(GOT_KEY, next); } catch { /* ignore */ }
  };
  const toggleGotOpen = () => setGotOpen((o) => {
    try { localStorage.setItem(`${GOT_KEY}_open`, o ? '0' : '1'); } catch { /* ignore */ }
    return !o;
  });

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center text-[var(--color-text-muted)] min-h-[220px] gap-3 px-6">
        <ShoppingCart className="w-12 h-12 opacity-40" />
        <p className="text-sm">{tx.empty}</p>
      </div>
    );
  }

  const open = items.filter((i) => !i.checked);
  const inCart = items.filter((i) => i.checked);
  const listed = gotMode === 'inPlace' ? items : open;
  const groups = CATEGORIES
    .map((c) => ({ cat: c, items: listed.filter((i) => effective(i, overrides).category === c.key) }))
    .filter((g) => g.items.length > 0);
  const all = estimate(items, overrides, homeChainId);

  const row = (item: BasketItem) => (
    <Tile
      key={item.id}
      item={item}
      overrides={overrides}
      homeChainId={homeChainId}
      info={item.productId ? productInfo?.[item.productId] : undefined}
      lang={lang}
      onToggle={() => onToggle(item.id)}
      onQuantity={(d) => onQuantity(item.id, d)}
      onEdit={() => onEdit(item.id)}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[var(--color-text-muted)]">
          {items.length} {tx.items} · {inCart.length} {tx.got}
        </p>
        <button type="button" onClick={switchGotMode} aria-pressed={gotMode === 'bottom'}
          title={gotMode === 'inPlace' ? tx.modeInPlaceHint : tx.modeBottomHint}
          className="-my-2 min-h-[36px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-semibold border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]">
          {gotMode === 'inPlace' ? <Pin className="w-4 h-4" /> : <ArrowDownToLine className="w-4 h-4" />}
          {gotMode === 'inPlace' ? tx.modeInPlace : tx.modeBottom}
        </button>
      </div>
      <p className="-mt-3 text-[11px] text-[var(--color-text-muted)]">{tx.tapHint}</p>

      {groups.map(({ cat, items: groupItems }) => (
        <section key={cat.key} className="flex flex-col gap-2">
          <h3 className="self-start text-xs font-bold text-[var(--color-text-secondary)] flex items-center gap-1.5 px-2.5 py-1 rounded-full" style={{ background: `var(--aisle-${cat.key})` }}>
            <span aria-hidden>{cat.icon}</span> {cat[lang]} <span className="font-normal text-[var(--color-text-muted)]">({groupItems.length})</span>
          </h3>
          {groupItems.map(row)}
        </section>
      ))}

      {gotMode === 'bottom' && inCart.length > 0 && (
        <section className="flex flex-col gap-2 rounded-2xl border border-[var(--color-border)]/70 p-2">
          <button
            type="button"
            onClick={toggleGotOpen}
            aria-expanded={gotOpen}
            className="min-h-[40px] px-1 text-sm font-bold flex items-center gap-2 text-start"
            style={{ color: 'var(--tile-got-mark)' }}
          >
            <ShoppingCart className="w-4 h-4" /> {tx.inCart} ({inCart.length})
            <ChevronDown className={`w-4 h-4 ms-auto transition-transform ${gotOpen ? 'rotate-180' : ''}`} />
          </button>
          {gotOpen && inCart.map(row)}
        </section>
      )}

      <div className="pt-4 border-t border-[var(--color-border)] flex justify-between items-end gap-3">
        <div>
          <p className="text-[var(--color-text-muted)] text-sm">{tx.estTotal}</p>
          <p className="text-[11px] text-[var(--color-text-muted)]">
            {all.priced} {tx.priced} {all.count} {tx.pricedSuffix}
          </p>
        </div>
        <span className="text-3xl font-bold font-mono text-[var(--color-text-primary)]">₪{all.total.toFixed(2)}</span>
      </div>

      {inCart.length > 0 && (
        <button
          type="button"
          onClick={onDone}
          className="w-full min-h-[48px] bg-[var(--color-success)] hover:opacity-90 text-white rounded-xl text-sm font-bold transition-opacity flex items-center justify-center gap-2"
        >
          <Check className="w-4 h-4" strokeWidth={3} /> {tx.done} ({inCart.length})
        </button>
      )}

      <div className="flex gap-3">
        <button
          type="button"
          onClick={onSave}
          className="flex-1 min-h-[44px] bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-text)] rounded-xl text-sm font-semibold transition-colors"
        >
          {tx.save}
        </button>
        <button
          type="button"
          onClick={onClear}
          className="flex-1 min-h-[44px] bg-[var(--color-bg-subtle)] hover:bg-[var(--color-danger)]/10 text-[var(--color-text-secondary)] hover:text-[var(--color-danger)] border border-[var(--color-border)] rounded-xl text-sm font-semibold transition-colors"
        >
          {tx.clear}
        </button>
      </div>
    </div>
  );
}
