'use client';

/**
 * "Bought before" (migrations 032–033): every product the household ever bought
 * or put on any list, under the shopping list, for filling the list quickly.
 * - Tap an item → it goes on the list (with the amount bought last time).
 * - "Select" → tick several, then "Add N to list".
 * - "Edit" → remove items (✕; they stay removed even when bought again), add
 *   items by hand (search the catalog / My products, or type your own), and
 *   restore removed ones.
 * Items already on the list are left out (except in Edit). Sorted by how often
 * they were bought, then how often they were listed. Open/closed is remembered per browser (`sg_open_recurring`).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, History, Loader2, Pencil, Plus, RotateCcw, Search, SquareCheckBig, X } from 'lucide-react';
import { categoryInfo } from '@/lib/categories';
import { formatQty, type OverrideMap } from '@/lib/list';
import { keyOf, recurringView, type RecurringCandidate, type RecurringEdit, type RecurringItem } from '@/lib/recurring';

type Lang = 'he' | 'en';
type Mode = 'tap' | 'select' | 'edit';

const TEXT = {
  he: {
    title: 'קנינו בעבר', select: 'בחירה', edit: 'עריכה', done: 'סיום', cancel: 'ביטול',
    tapHint: 'הקישו על מוצר כדי להוסיף אותו לרשימה', selectHint: 'סמנו מוצרים והוסיפו את כולם יחד', editHint: '✕ מסיר מוצר מהרשימה הזו (גם אם יקנו אותו שוב)',
    addN: (n: number) => `הוסף ${n} לרשימה`, selectAll: 'בחר הכל', clearSel: 'נקה בחירה',
    filter: 'סינון…', addSearch: 'הוספת מוצר לרשימה הקבועה…', addOwn: (q: string) => `הוסף "${q}" כפריט משלך`,
    showAll: (n: number) => `הצג הכל (${n})`, showLess: 'הצג פחות',
    removed: 'מוצרים שהוסרו', restore: 'החזר', times: (n: number) => `×${n}`, pinned: 'נוסף ידנית',
    empty: 'כל מוצר שתוסיפו לרשימה יופיע כאן. אפשר גם להוסיף מוצרים קבועים ב"עריכה".',
    allOnList: 'כל המוצרים כבר ברשימה 👍', noMatch: 'אין התאמה', remove: 'הסר', add: 'הוסף לרשימה', onList: 'ברשימה',
    lastTime: 'בפעם הקודמת',
  },
  en: {
    title: 'Bought before', select: 'Select', edit: 'Edit', done: 'Done', cancel: 'Cancel',
    tapHint: 'Tap a product to add it to the list', selectHint: 'Tick products and add them all at once', editHint: '✕ removes a product from this list (even if it’s bought again)',
    addN: (n: number) => `Add ${n} to list`, selectAll: 'Select all', clearSel: 'Clear',
    filter: 'Filter…', addSearch: 'Add a product to your regulars…', addOwn: (q: string) => `Add “${q}” as your own item`,
    showAll: (n: number) => `Show all (${n})`, showLess: 'Show less',
    removed: 'Removed products', restore: 'Restore', times: (n: number) => `×${n}`, pinned: 'added by hand',
    empty: 'Every product you put on a list shows up here. You can also add your regulars under “Edit”.',
    allOnList: 'Everything is already on the list 👍', noMatch: 'No match', remove: 'Remove', add: 'Add to list', onList: 'on the list',
    lastTime: 'last time',
  },
};

const OPEN_KEY = 'sg_open_recurring';
const FIRST = 24;

export interface RecurringListProps {
  items: RecurringItem[];
  hidden: RecurringEdit[];
  /** Keys of what is on the current list (see basketKeys). */
  onListKeys: Set<string>;
  overrides: OverrideMap;
  loading: boolean;
  lang: Lang;
  onAdd: (items: RecurringItem[]) => Promise<void>;
  onHide: (item: RecurringItem) => Promise<void>;
  onUnhide: (key: string) => Promise<void>;
  onPin: (c: RecurringCandidate) => Promise<void>;
  /** Free text → the household's own product, pinned. */
  onPinNew: (name: string) => Promise<void>;
  onSearch: (q: string) => Promise<RecurringCandidate[]>;
}

export function RecurringList(p: RecurringListProps) {
  const tx = TEXT[p.lang];
  const [open, setOpen] = useState(true);
  const [mode, setMode] = useState<Mode>('tap');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    try { const v = localStorage.getItem(OPEN_KEY); if (v != null) setOpen(v === '1'); } catch { /* not remembered */ }
  }, []);
  const toggleOpen = () => setOpen((o) => {
    try { localStorage.setItem(OPEN_KEY, o ? '0' : '1'); } catch { /* private mode */ }
    return !o;
  });

  const offered = useMemo(() => p.items.filter((i) => mode === 'edit' || !p.onListKeys.has(i.key)), [p.items, p.onListKeys, mode]);
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? offered.filter((i) => recurringView(i, p.overrides).name.toLowerCase().includes(f)) : offered;
  }, [offered, filter, p.overrides]);
  const visible = showAll || filter ? shown : shown.slice(0, FIRST);

  // Selection only keeps what is still offered (an item someone just added drops out).
  useEffect(() => {
    setSelected((s) => {
      const keep = new Set([...s].filter((k) => offered.some((i) => i.key === k)));
      return keep.size === s.size ? s : keep;
    });
  }, [offered]);

  const withBusy = async (key: string, fn: () => Promise<void>) => {
    setBusy((b) => new Set(b).add(key));
    try { await fn(); } finally { setBusy((b) => { const n = new Set(b); n.delete(key); return n; }); }
  };

  const tapItem = (item: RecurringItem) => {
    if (mode === 'select') {
      setSelected((s) => { const n = new Set(s); if (n.has(item.key)) n.delete(item.key); else n.add(item.key); return n; });
    } else if (mode === 'tap' && !busy.has(item.key)) {
      withBusy(item.key, () => p.onAdd([item]));
    }
  };

  const addSelected = async () => {
    const chosen = offered.filter((i) => selected.has(i.key));
    if (!chosen.length) return;
    setBulkBusy(true);
    try { await p.onAdd(chosen); setSelected(new Set()); setMode('tap'); } finally { setBulkBusy(false); }
  };

  const switchMode = (m: Mode) => { setMode((cur) => (cur === m ? 'tap' : m)); setSelected(new Set()); };

  return (
    <section className="bg-[var(--color-bg-panel)]/40 backdrop-blur-sm border border-[var(--color-border)]/80 rounded-3xl p-4 sm:p-6">
      <div className="flex items-center gap-2">
        <button type="button" onClick={toggleOpen} aria-expanded={open} className="flex-1 min-h-[44px] flex items-center gap-2 text-start">
          <History className="w-5 h-5 text-[var(--color-accent)] shrink-0" />
          <span className="text-base font-bold text-[var(--color-text-primary)]">{tx.title}</span>
          {!p.loading && <span className="text-xs text-[var(--color-text-muted)]">({offered.length})</span>}
          <ChevronDown className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && p.items.length > 0 && mode !== 'edit' && (
          <ModeButton active={mode === 'select'} onClick={() => switchMode('select')} icon={<SquareCheckBig className="w-4 h-4" />} label={mode === 'select' ? tx.cancel : tx.select} />
        )}
        {open && mode !== 'select' && (
          <ModeButton active={mode === 'edit'} onClick={() => switchMode('edit')} icon={mode === 'edit' ? <Check className="w-4 h-4" /> : <Pencil className="w-4 h-4" />} label={mode === 'edit' ? tx.done : tx.edit} />
        )}
      </div>

      {open && (
        <div className="mt-3 flex flex-col gap-3">
          {p.loading ? (
            <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-[var(--color-accent)]" /></div>
          ) : (
            <>
              {mode === 'edit' && <AddBox lang={p.lang} onSearch={p.onSearch} onPin={p.onPin} onPinNew={p.onPinNew} knownKeys={new Set(p.items.map((i) => i.key))} />}

              {p.items.length === 0 && mode !== 'edit' && <p className="text-sm text-[var(--color-text-muted)] py-2">{tx.empty}</p>}
              {p.items.length > 0 && offered.length === 0 && mode !== 'edit' && <p className="text-sm text-[var(--color-text-muted)] py-2">{tx.allOnList}</p>}

              {offered.length > 0 && (
                <>
                  <p className="text-[11px] text-[var(--color-text-muted)] -mt-1">{mode === 'select' ? tx.selectHint : mode === 'edit' ? tx.editHint : tx.tapHint}</p>
                  {offered.length > 8 && (
                    <div className="relative">
                      <Search className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-[var(--color-text-muted)]" />
                      <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tx.filter}
                        className="w-full min-h-[40px] ps-9 pe-3 rounded-xl bg-[var(--color-bg-subtle)]/60 border border-[var(--color-border)] text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]" />
                    </div>
                  )}
                  {shown.length === 0 && <p className="text-sm text-[var(--color-text-muted)]">{tx.noMatch}</p>}
                  <div className="flex flex-wrap gap-2">
                    {visible.map((item) => (
                      <Chip key={item.key} item={item} overrides={p.overrides} lang={p.lang} mode={mode}
                        selected={selected.has(item.key)} busy={busy.has(item.key)} onList={p.onListKeys.has(item.key)}
                        onTap={() => tapItem(item)}
                        onRemove={() => withBusy(item.key, () => p.onHide(item))} />
                    ))}
                  </div>
                  {!filter && shown.length > FIRST && (
                    <button type="button" onClick={() => setShowAll((s) => !s)} className="self-start text-xs font-semibold text-[var(--color-accent)] min-h-[36px]">
                      {showAll ? tx.showLess : tx.showAll(shown.length)}
                    </button>
                  )}
                </>
              )}

              {mode === 'select' && (
                <div className="sticky bottom-2 flex gap-2 pt-1">
                  <button type="button" disabled={!selected.size || bulkBusy} onClick={addSelected}
                    className="flex-1 min-h-[48px] rounded-xl bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-text)] text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg">
                    {bulkBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} {tx.addN(selected.size)}
                  </button>
                  <button type="button" onClick={() => setSelected(selected.size === shown.length ? new Set() : new Set(shown.map((i) => i.key)))}
                    className="min-h-[48px] px-4 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border)] text-sm font-semibold text-[var(--color-text-secondary)] shadow-lg">
                    {selected.size === shown.length && shown.length > 0 ? tx.clearSel : tx.selectAll}
                  </button>
                </div>
              )}

              {mode === 'edit' && p.hidden.length > 0 && <Removed lang={p.lang} hidden={p.hidden} onUnhide={p.onUnhide} />}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function ModeButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
        active ? 'bg-[var(--color-accent)] text-[var(--color-accent-text)] border-[var(--color-accent)]'
          : 'bg-[var(--color-bg-subtle)]/60 text-[var(--color-text-secondary)] border-[var(--color-border)] hover:bg-[var(--color-bg-hover)]'}`}>
      {icon}{label}
    </button>
  );
}

function Chip({ item, overrides, lang, mode, selected, busy, onList, onTap, onRemove }: {
  item: RecurringItem; overrides: OverrideMap; lang: Lang; mode: Mode; selected: boolean; busy: boolean; onList: boolean;
  onTap: () => void; onRemove: () => void;
}) {
  const tx = TEXT[lang];
  const v = recurringView(item, overrides);
  const cat = categoryInfo(v.category);
  const amount = item.lastUnit === 'kg' || item.lastQuantity !== 1 ? formatQty(item.lastQuantity, item.lastUnit, lang) : null;
  const label = `${v.name}${item.timesBought > 1 ? ` (${tx.times(item.timesBought)})` : ''}`;

  return (
    <div className={`relative flex items-center rounded-2xl border transition-colors max-w-full ${
      selected ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
        : 'border-[var(--color-border)]/70 bg-[var(--color-bg-subtle)]/50'} ${onList && mode === 'edit' ? 'opacity-60' : ''}`}>
      <button type="button" onClick={onTap} disabled={mode === 'edit' || busy}
        aria-pressed={mode === 'select' ? selected : undefined}
        aria-label={mode === 'tap' ? `${tx.add}: ${label}` : label}
        className="flex items-center gap-2 min-h-[44px] ps-1.5 pe-3 text-start min-w-0 disabled:cursor-default">
        {v.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={v.image} alt="" loading="lazy" className="w-8 h-8 rounded-xl object-cover shrink-0" />
        ) : (
          <span aria-hidden className="w-8 h-8 rounded-xl flex items-center justify-center text-base shrink-0" style={{ background: `var(--aisle-${cat.key})` }}>{cat.icon}</span>
        )}
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[var(--color-text-primary)] truncate max-w-[11rem] sm:max-w-[14rem]">{v.name}</span>
          <span className="flex items-center gap-1 text-[10px] text-[var(--color-text-muted)]">
            {item.timesBought > 1 && <span className="font-mono">{tx.times(item.timesBought)}</span>}
            {amount && <span title={tx.lastTime}>{item.timesBought > 1 ? '· ' : ''}{amount}</span>}
            {item.timesBought === 0 && item.pinned && <span>{tx.pinned}</span>}
            {onList && mode === 'edit' && <span>· {tx.onList}</span>}
          </span>
        </span>
        {mode === 'tap' && (busy ? <Loader2 className="w-4 h-4 animate-spin text-[var(--color-accent)] shrink-0" /> : <Plus className="w-4 h-4 text-[var(--color-accent)] shrink-0" />)}
        {mode === 'select' && (
          <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 ${selected ? 'bg-[var(--color-accent)] border-[var(--color-accent)] text-[var(--color-accent-text)]' : 'border-[var(--color-border)]'}`}>
            {selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
          </span>
        )}
      </button>
      {mode === 'edit' && (
        <button type="button" onClick={onRemove} disabled={busy} aria-label={`${tx.remove}: ${v.name}`}
          className="w-10 h-11 -ms-2 flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-danger)] shrink-0">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
        </button>
      )}
    </div>
  );
}

function AddBox({ lang, onSearch, onPin, onPinNew, knownKeys }: {
  lang: Lang; knownKeys: Set<string>;
  onSearch: (q: string) => Promise<RecurringCandidate[]>;
  onPin: (c: RecurringCandidate) => Promise<void>;
  onPinNew: (name: string) => Promise<void>;
}) {
  const tx = TEXT[lang];
  const [q, setQ] = useState('');
  const [results, setResults] = useState<RecurringCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const query = q.trim();
    if (!query) { setResults([]); setSearching(false); return; }
    setSearching(true);
    timer.current = setTimeout(async () => {
      const mine = ++seq.current;
      try {
        const r = await onSearch(query);
        if (mine === seq.current) setResults(r);
      } catch {
        if (mine === seq.current) setResults([]);
      } finally {
        if (mine === seq.current) setSearching(false);
      }
    }, 250);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [q, onSearch]);

  const pick = async (fn: () => Promise<void>) => {
    setSaving(true);
    try { await fn(); setQ(''); setResults([]); } finally { setSaving(false); }
  };

  const fresh = results.filter((r) => !knownKeys.has(keyOf(r)));
  const exact = results.some((r) => r.name.trim().toLowerCase() === q.trim().toLowerCase());

  return (
    <div className="flex flex-col gap-1">
      <div className="relative">
        <Plus className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-[var(--color-accent)]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx.addSearch} disabled={saving}
          className="w-full min-h-[44px] ps-9 pe-9 rounded-xl bg-[var(--color-bg-subtle)]/60 border border-[var(--color-border)] text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]" />
        {(searching || saving) && <Loader2 className="w-4 h-4 animate-spin absolute top-1/2 -translate-y-1/2 end-3 text-[var(--color-text-muted)]" />}
      </div>
      {q.trim() && !searching && (
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-panel)] divide-y divide-[var(--color-border)]/60 overflow-hidden">
          {fresh.map((r) => {
            const cat = categoryInfo(r.category);
            return (
              <button key={keyOf(r)} type="button" disabled={saving} onClick={() => pick(() => onPin(r))}
                className="w-full min-h-[44px] px-3 flex items-center gap-2 text-start text-sm hover:bg-[var(--color-bg-hover)]/50">
                <span aria-hidden>{cat.icon}</span>
                <span className="flex-1 min-w-0 truncate text-[var(--color-text-primary)]">{r.name}</span>
                {r.customProductId && <span className="text-[10px] px-1.5 rounded-full bg-[var(--color-accent)]/10 text-[var(--color-accent)] font-semibold">{lang === 'he' ? 'שלי' : 'mine'}</span>}
                <Plus className="w-4 h-4 text-[var(--color-accent)]" />
              </button>
            );
          })}
          {!exact && (
            <button type="button" disabled={saving} onClick={() => pick(() => onPinNew(q.trim()))}
              className="w-full min-h-[44px] px-3 flex items-center gap-2 text-start text-sm font-semibold text-[var(--color-accent)] hover:bg-[var(--color-bg-hover)]/50">
              <Plus className="w-4 h-4 shrink-0" /><span className="truncate">{tx.addOwn(q.trim())}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Removed({ lang, hidden, onUnhide }: { lang: Lang; hidden: RecurringEdit[]; onUnhide: (key: string) => Promise<void> }) {
  const tx = TEXT[lang];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div className="border-t border-[var(--color-border)] pt-2">
      <button type="button" onClick={() => setOpen((o) => !o)} className="min-h-[40px] flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)]">
        {tx.removed} ({hidden.length}) <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="flex flex-wrap gap-2">
          {hidden.map((h) => (
            <span key={h.key} className="flex items-center gap-1 ps-3 rounded-2xl border border-dashed border-[var(--color-border)] text-sm text-[var(--color-text-muted)]">
              <span className="truncate max-w-[12rem]">{h.name}</span>
              <button type="button" disabled={busy === h.key} aria-label={`${tx.restore}: ${h.name}`}
                onClick={async () => { setBusy(h.key); try { await onUnhide(h.key); } finally { setBusy(null); } }}
                className="min-h-[40px] px-2 flex items-center gap-1 text-xs font-semibold text-[var(--color-accent)]">
                {busy === h.key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}{tx.restore}
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
