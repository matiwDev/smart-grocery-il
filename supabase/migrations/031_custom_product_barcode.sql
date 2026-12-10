-- 031: a household's own product can carry the barcode it was created from
-- (scan → "not found" → "Create item with this barcode"). Scanning it again
-- finds it. One product per barcode per household.
ALTER TABLE public.custom_products ADD COLUMN IF NOT EXISTS barcode text CHECK (barcode IS NULL OR barcode ~ '^[0-9A-Za-z-]{4,32}$');
CREATE UNIQUE INDEX IF NOT EXISTS custom_products_household_barcode_key ON public.custom_products(household_id, barcode) WHERE barcode IS NOT NULL;
INSERT INTO public.schema_migrations (version) VALUES ('031_custom_product_barcode') ON CONFLICT DO NOTHING;
