'use client';

/**
 * The shopping list (Plan v2, phase 2): items grouped by aisle. Two layouts
 * (switch at the top, remembered per browser in localStorage `sg_list_view`):
 * - "tiles" (default, Dec 2026): photo, name, amount and line total. Tap the
 *   photo for the item's details; tap anywhere else to mark it got. Items keep
 *   their place and change colour (orange = to get, blue = got it).
 * - "classic": circle to check, tap to edit, checked items move to "In the cart".
 * "Done shopping" turns the checked items into a saved trip.
 * Every price shown is an estimate at the user's chain (see lib/list.ts), with a
 * small hint when another chain sells the item for less.
 */
import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, ShoppingCart, Pencil, TrendingDown, ChefHat, LayoutGrid, List as ListIcon, Minus, Plus } from 'lucide-react';
import { CATEGORIES, categoryInfo } from '@/lib/categories';
import { BasketItem, ChainMeta, OverrideMap, cheaperElsewhere, effective, estimate, formatQty, unitPrice } from '@/lib/list';
import type { ProductInfoMap } from '@/hooks/useProductInfo';
import type { Grade } from '@/lib/health';
import { NutriChip, RedCount } from '@/components/HealthBadge';

type Lang = 'he' | 'en';

const TEXT = {
  he: {
    items: 'פריטים', inCart: 'בעגלה', estTotal: 'סה״כ משוער', priced: 'מתוך', pricedSuffix: 'עם מחיר',
    done: 'סיימתי קנייה', save: 'שמור רשימה', clear: 'נקה רשימה', empty: 'הרשימה ריקה. חפשו מוצר או הוסיפו פריט משלכם.',
    yourPrice: 'המחיר שלך', noPrice: 'אין מחיר', edited: 'נערך', check: 'סמן כנאסף', uncheck: 'החזר לרשימה',
    notAt: (c: string) => `לא נמכר ב${c}`, cheaperAt: (c: string, p: string) => `${p} ב${c}`, mine: 'שלי', forMeals: 'לפי תכנון הארוחות',
    got: 'נלקחו', tiles: 'תצוגת אריחים', classic: 'תצוגת רשימה', details: 'פרטי המוצר', tapHint: 'הקישו על פריט כשלקחתם אותו · על התמונה לפרטים',
    gotIt: 'נלקח', toGet: 'עוד לא נלקח', kg: 'ק״ג',
  },
  en: {
    items: 'items', inCart: 'In the cart', estTotal: 'Estimated total', priced: 'of', pricedSuffix: 'priced',
    done: 'Done shopping', save: 'Save list', clear: 'Clear list', empty: 'Your list is empty. Search for a product or add your own item.',
    yourPrice: 'your price', noPrice: 'no price', edited: 'edited', check: 'Mark as picked', uncheck: 'Back to the list',
    notAt: (c: string) => `not sold at ${c}`, cheaperAt: (c: string, p: string) => `${p} at ${c}`, mine: 'mine', forMeals: 'from the meal plan',
    got: 'got', tiles: 'Tile view', classic: 'List view', details: 'Product details', tapHint: 'Tap an item when you’ve got it · tap the photo for details',
    gotIt: 'got it', toGet: 'still to get', kg: 'kg',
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

function Row({ item, overrides, chains, homeChainId, info, lang, onToggle, onQuantity, onEdit }: {
  item: BasketItem; overrides: OverrideMap; chains: ChainMeta[]; homeChainId: string | null; info?: ProductInfoMap[string]; lang: Lang;
  onToggle: () => void; onQuantity: (d: number) => void; onEdit: () => void;
}) {
  const tx = TEXT[lang];
  const eff = effective(item, overrides);
  // The household's own photo wins; otherwise Open Food Facts' photo.
  const photo = eff.image || info?.image_url || null;
  const { price, source } = unitPrice(item, overrides, homeChainId);
  const line = price != null ? price * item.quantity : null;
  const chainName = (id: string | null) => {
    const c = chains.find((x) => x.id === id);
    return c ? (lang === 'he' ? c.name_he : c.name_en) : '';
  };
  const cheaper = cheaperElsewhere(item, overrides, homeChainId);
  const notAtHome = price == null && !!item.productId && item.min_price != null;

  return (
    <div className={`flex items-center gap-2 px-2 min-h-[56px] rounded-2xl border transition-colors ${
      item.checked
        ? 'bg-[var(--color-bg-subtle)]/30 border-transparent'
        : 'bg-[var(--color-bg-subtle)]/50 border-[var(--color-border)]/50'
    }`}>
      <button
        type="button"
        onClick={onToggle}
        aria-label={item.checked ? tx.uncheck : tx.check}
        aria-pressed={item.checked}
        className="w-10 h-11 shrink-0 flex items-center justify-center"
      >
        <span key={item.checked ? 'on' : 'off'} className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${item.checked ? 'sg-pop ' : ''}${
          item.checked ? 'bg-[var(--color-success)] border-[var(--color-success)] text-white' : 'border-[var(--color-border-strong,var(--color-border))]'
        }`}>
          {item.checked && <Check className="w-4 h-4" strokeWidth={3} />}
        </span>
      </button>

      <button type="button" onClick={onEdit} className="flex-1 min-w-0 flex items-center gap-2 text-start py-2">
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="" loading="lazy" className="w-8 h-8 rounded-lg object-cover shrink-0 bg-[var(--color-bg-subtle)]" />
        )}
        <span className="min-w-0">
          <span className={`block text-sm font-semibold leading-snug line-clamp-2 break-words ${item.checked ? 'line-through text-[var(--color-text-muted)]' : 'text-[var(--color-text-primary)]'}`}>
            {eff.name}
          </span>
          <span className="flex items-center gap-1 text-[11px] text-[var(--color-text-muted)]">
            {info?.nutriscore && <NutriChip grade={info.nutriscore as Grade} />}
            {info && <RedCount flags={info.red_flags} lang={lang} />}
            {item.fromMeals && item.fromMeals.length > 0 && (
              <span title={`${tx.forMeals}: ${item.fromMeals.join(', ')}`} aria-label={`${tx.forMeals}: ${item.fromMeals.join(', ')}`} className="inline-flex items-center gap-0.5 px-1.5 rounded-full bg-[var(--color-success)]/10 text-[var(--color-success)] font-semibold">
                <ChefHat className="w-3 h-3" />{item.fromMeals.length > 1 ? item.fromMeals.length : ''}
              </span>
            )}
            {item.customProductId && <span className="px-1.5 rounded-full bg-[var(--color-accent)]/10 text-[var(--color-accent)] font-semibold">{tx.mine}</span>}
            {source === 'custom' && <span>{tx.yourPrice}</span>}
            {source !== 'custom' && price != null && <span className="font-mono">₪{price.toFixed(2)}</span>}
            {price == null && <span>{notAtHome ? tx.notAt(chainName(homeChainId)) : tx.noPrice}</span>}
            {eff.edited && <><span>·</span><Pencil className="w-3 h-3" /><span>{tx.edited}</span></>}
          </span>
          {cheaper && (
            <span className="flex items-center gap-1 text-[10px] font-medium text-[var(--color-success)]">
              <TrendingDown className="w-3 h-3" /> {tx.cheaperAt(chainName(cheaper.chainId), `₪${cheaper.price.toFixed(2)}`)}
            </span>
          )}
        </span>
      </button>

      <div className="flex items-center bg-[var(--color-bg-panel)] rounded-lg border border-[var(--color-border)] shrink-0">
        <button type="button" onClick={() => onQuantity(-1)} aria-label="−" className="w-7 h-9 flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] rounded-lg">−</button>
        <span className="min-w-[22px] px-0.5 text-center font-mono text-sm font-medium leading-tight text-[var(--color-text-primary)]">
          {formatQty(item.quantity, undefined, lang)}
          {item.unit === 'kg' && <span className="block text-[9px] font-sans text-[var(--color-text-muted)]">{lang === 'he' ? 'ק״ג' : 'kg'}</span>}
        </span>
        <button type="button" onClick={() => onQuantity(1)} aria-label="+" className="w-7 h-9 flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] rounded-lg">+</button>
      </div>

      <span className={`w-[58px] text-end font-mono text-[13px] font-semibold shrink-0 ${line != null ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-muted)]'}`}>
        {line != null ? `₪${line.toFixed(2)}` : '—'}
      </span>
    </div>
  );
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

const VIEW_KEY = 'sg_list_view';

export function ShoppingList({ items, overrides, chains, homeChainId, productInfo, lang, onToggle, onQuantity, onEdit, onDone, onSave, onClear }: ShoppingListProps) {
  const tx = TEXT[lang];
  const [cartOpen, setCartOpen] = useState(true);
  const [view, setView] = useState<'tiles' | 'classic'>('tiles');
  useEffect(() => { try { if (localStorage.getItem(VIEW_KEY) === 'classic') setView('classic'); } catch { /* ignore */ } }, []);
  const switchView = () => {
    const next = view === 'tiles' ? 'classic' : 'tiles';
    setView(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* ignore */ }
  };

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
  // Tiles keep every item in its aisle (got ones just change colour); classic moves them to "In the cart".
  const listed = view === 'tiles' ? items : open;
  const groups = CATEGORIES
    .map((c) => ({ cat: c, items: listed.filter((i) => effective(i, overrides).category === c.key) }))
    .filter((g) => g.items.length > 0);
  const all = estimate(items, overrides, homeChainId);

  const row = (item: BasketItem) => view === 'tiles' ? (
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
  ) : (
    <Row
      key={item.id}
      item={item}
      overrides={overrides}
      chains={chains}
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
          {items.length} {tx.items} · {inCart.length} {view === 'tiles' ? tx.got : (lang === 'he' ? 'בעגלה' : 'in the cart')}
        </p>
        <button type="button" onClick={switchView} aria-label={view === 'tiles' ? tx.classic : tx.tiles} title={view === 'tiles' ? tx.classic : tx.tiles}
          className="w-10 h-10 -my-2 rounded-xl flex items-center justify-center text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]">
          {view === 'tiles' ? <ListIcon className="w-5 h-5" /> : <LayoutGrid className="w-5 h-5" />}
        </button>
      </div>
      {view === 'tiles' && <p className="-mt-3 text-[11px] text-[var(--color-text-muted)]">{tx.tapHint}</p>}

      {groups.map(({ cat, items: groupItems }) => (
        <section key={cat.key} className="flex flex-col gap-2">
          <h3 className="self-start text-xs font-bold text-[var(--color-text-secondary)] flex items-center gap-1.5 px-2.5 py-1 rounded-full" style={{ background: `var(--aisle-${cat.key})` }}>
            <span aria-hidden>{cat.icon}</span> {cat[lang]} <span className="font-normal text-[var(--color-text-muted)]">({groupItems.length})</span>
          </h3>
          {groupItems.map(row)}
        </section>
      ))}

      {view === 'classic' && inCart.length > 0 && (
        <section className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setCartOpen((o) => !o)}
            className="text-xs font-bold text-[var(--color-success)] flex items-center gap-1.5 text-start"
          >
            <ShoppingCart className="w-3.5 h-3.5" /> {tx.inCart} ({inCart.length})
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${cartOpen ? 'rotate-180' : ''}`} />
          </button>
          {cartOpen && inCart.map(row)}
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
