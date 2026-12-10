-- 033: "Bought before" also remembers everything ever put on ANY list, not only
-- what was bought in a trip. A trigger on basket_items records each new list item
-- in recurring_items (status 'listed', counted in times_listed). A row the
-- household removed by hand stays 'hidden'; a pinned one stays 'pinned' — the
-- trigger only bumps the counters. Existing list items are backfilled.

ALTER TABLE public.recurring_items DROP CONSTRAINT IF EXISTS recurring_items_status_check;
ALTER TABLE public.recurring_items ADD CONSTRAINT recurring_items_status_check CHECK (status IN ('pinned', 'hidden', 'listed'));
ALTER TABLE public.recurring_items ADD COLUMN IF NOT EXISTS times_listed integer NOT NULL DEFAULT 0;
ALTER TABLE public.recurring_items ADD COLUMN IF NOT EXISTS last_listed_at timestamptz;

CREATE OR REPLACE FUNCTION public.remember_list_item()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_household uuid;
  v_name text;
  v_category text;
  v_key text;
BEGIN
  SELECT COALESCE(b.household_id,
                  (SELECT m.household_id FROM household_members m WHERE m.user_id = b.user_id ORDER BY m.created_at DESC LIMIT 1))
    INTO v_household
    FROM baskets b WHERE b.id = NEW.basket_id;
  IF v_household IS NULL THEN RETURN NEW; END IF;

  IF NEW.custom_product_id IS NOT NULL THEN
    SELECT cp.name, cp.category INTO v_name, v_category FROM custom_products cp WHERE cp.id = NEW.custom_product_id;
  END IF;
  v_name := btrim(COALESCE(v_name, NEW.product_name, ''));
  v_category := COALESCE(v_category, NEW.category);
  IF NEW.product_id IS NULL AND NEW.custom_product_id IS NULL AND v_name = '' THEN RETURN NEW; END IF;
  IF v_name = '' THEN v_name := '?'; END IF;

  v_key := COALESCE('p:' || NEW.product_id::text, 'c:' || NEW.custom_product_id::text, 'n:' || lower(v_name));

  INSERT INTO recurring_items (household_id, item_key, status, product_id, custom_product_id, name, category, created_by, times_listed, last_listed_at)
  VALUES (v_household, v_key, 'listed', NEW.product_id, NEW.custom_product_id, left(v_name, 200), v_category, auth.uid(), 1, now())
  ON CONFLICT (household_id, item_key) DO UPDATE
    SET times_listed = recurring_items.times_listed + 1,
        last_listed_at = now();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.remember_list_item() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS basket_items_remember ON public.basket_items;
CREATE TRIGGER basket_items_remember AFTER INSERT ON public.basket_items
  FOR EACH ROW EXECUTE FUNCTION public.remember_list_item();

-- Backfill: every item on every list (current and saved) so far.
INSERT INTO public.recurring_items (household_id, item_key, status, product_id, custom_product_id, name, category, created_by, times_listed, last_listed_at)
SELECT DISTINCT ON (x.household_id, x.k)
  x.household_id, x.k, 'listed', x.product_id, x.custom_product_id, left(x.name, 200), x.category, NULL,
  count(*) OVER (PARTITION BY x.household_id, x.k), max(x.created_at) OVER (PARTITION BY x.household_id, x.k)
FROM (
  SELECT COALESCE(b.household_id,
                  (SELECT m.household_id FROM public.household_members m WHERE m.user_id = b.user_id ORDER BY m.created_at DESC LIMIT 1)) AS household_id,
         COALESCE('p:' || bi.product_id::text, 'c:' || bi.custom_product_id::text, 'n:' || lower(btrim(bi.product_name))) AS k,
         bi.product_id, bi.custom_product_id,
         COALESCE(cp.name, NULLIF(btrim(bi.product_name), ''), '?') AS name,
         COALESCE(cp.category, bi.category) AS category,
         bi.created_at
  FROM public.basket_items bi
  JOIN public.baskets b ON b.id = bi.basket_id
  LEFT JOIN public.custom_products cp ON cp.id = bi.custom_product_id
  WHERE bi.product_id IS NOT NULL OR bi.custom_product_id IS NOT NULL OR btrim(COALESCE(bi.product_name, '')) <> ''
) x
WHERE x.household_id IS NOT NULL
ORDER BY x.household_id, x.k, x.created_at DESC
ON CONFLICT (household_id, item_key) DO UPDATE
  SET times_listed = EXCLUDED.times_listed, last_listed_at = EXCLUDED.last_listed_at;

INSERT INTO public.schema_migrations (version) VALUES ('033_recurring_from_lists') ON CONFLICT DO NOTHING;
