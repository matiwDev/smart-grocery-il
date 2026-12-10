-- 032: "Bought before" — the recurring products list under the shopping list.
-- The list itself is DERIVED from the household's trips (trip_items); this table
-- only stores the household's edits to it:
--   pinned = added by hand (shown even if never bought)
--   hidden = removed by hand (never shown again, even when bought again;
--            un-hide from "Removed items" in edit mode)
-- item_key identifies an item the same way in both places:
--   'p:<product id>' | 'c:<custom product id>' | 'n:<lower-cased name>' (old free text).

CREATE TABLE IF NOT EXISTS public.recurring_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  item_key text NOT NULL CHECK (item_key ~ '^(p|c|n):.+'),
  status text NOT NULL CHECK (status IN ('pinned', 'hidden')),
  product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  custom_product_id uuid REFERENCES public.custom_products(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  category text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, item_key)
);

ALTER TABLE public.recurring_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Household members manage recurring items" ON public.recurring_items;
CREATE POLICY "Household members manage recurring items" ON public.recurring_items
  FOR ALL TO authenticated
  USING (public.is_household_member(household_id))
  WITH CHECK (public.is_household_member(household_id));

-- Everything the household bought, one row per item: how many trips it was in,
-- when it was last bought and the amount bought then. SECURITY INVOKER, so the
-- trips' own RLS applies on top of the membership check.
CREATE OR REPLACE FUNCTION public.get_purchase_history(p_household uuid)
RETURNS TABLE (
  item_key text, product_id uuid, custom_product_id uuid, name text, category text,
  times_bought integer, last_bought timestamptz, last_quantity numeric, last_unit text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH rows AS (
    SELECT
      COALESCE('p:' || ti.product_id::text, 'c:' || ti.custom_product_id::text, 'n:' || lower(btrim(ti.name))) AS k,
      ti.trip_id, ti.product_id, ti.custom_product_id, ti.name, ti.category,
      ti.quantity, ti.quantity_unit, t.done_at
    FROM public.trip_items ti
    JOIN public.shopping_trips t ON t.id = ti.trip_id
    WHERE public.is_household_member(p_household)
      AND (t.household_id = p_household OR (t.household_id IS NULL AND t.user_id = auth.uid()))
      AND btrim(COALESCE(ti.name, '')) <> ''
  )
  SELECT
    k,
    (array_agg(product_id ORDER BY done_at DESC))[1],
    (array_agg(custom_product_id ORDER BY done_at DESC))[1],
    (array_agg(name ORDER BY done_at DESC))[1],
    (array_agg(category ORDER BY done_at DESC))[1],
    count(DISTINCT trip_id)::integer,
    max(done_at),
    (array_agg(quantity ORDER BY done_at DESC))[1],
    (array_agg(quantity_unit ORDER BY done_at DESC))[1]
  FROM rows
  GROUP BY k
$$;

REVOKE ALL ON FUNCTION public.get_purchase_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_purchase_history(uuid) TO authenticated;

-- Live: one member's edit shows on the others' phones.
ALTER TABLE public.recurring_items REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'recurring_items') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.recurring_items;
  END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('032_recurring_items') ON CONFLICT DO NOTHING;
