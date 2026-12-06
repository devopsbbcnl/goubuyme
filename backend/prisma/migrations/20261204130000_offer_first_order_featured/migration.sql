-- Offers: "new customers only" and "featured on the website".
ALTER TABLE "offers" ADD COLUMN "firstOrderOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "offers" ADD COLUMN "isFeatured" BOOLEAN NOT NULL DEFAULT false;

-- At most one featured offer at a time.
CREATE UNIQUE INDEX "offers_one_featured" ON "offers" ("isFeatured") WHERE "isFeatured" = true;

-- The first-order offer the website advertises: free delivery with code FIRST, new customers only.
-- If a FIRST code already exists it is left alone; edit it in the admin (Offers page) instead.
INSERT INTO "offers" ("id", "title", "description", "code", "discount", "isPercent", "minOrder", "isActive", "firstOrderOnly", "isFeatured", "createdAt")
VALUES (
  gen_random_uuid()::text,
  'Free delivery on your first order',
  'New customers get free delivery on their first order with code FIRST.',
  'FIRST', 0, false, 0, true, true, true, now()
)
ON CONFLICT ("code") DO NOTHING;
