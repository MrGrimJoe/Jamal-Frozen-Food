-- Jamal Frozen Food — Migration: 0002_brands_and_sizes.sql
-- Adds brand and size/pack labels to products. Each size is its own product row so
-- stock, price, SKU, billing and analytics keep working per size with no other changes.
ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN size_label TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand);
