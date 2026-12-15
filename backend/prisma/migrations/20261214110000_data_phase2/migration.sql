-- AlterTable
ALTER TABLE "users" ADD COLUMN     "signupCampaign" TEXT,
ADD COLUMN     "signupChannel" TEXT,
ADD COLUMN     "signupSource" TEXT;

-- CreateTable
CREATE TABLE "menu_item_changes" (
    "id" BIGSERIAL NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "oldValue" DOUBLE PRECISION,
    "newValue" DOUBLE PRECISION,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC'::text, now()),

    CONSTRAINT "menu_item_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "availability_changes" (
    "id" BIGSERIAL NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "isOn" BOOLEAN NOT NULL,
    "state" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC'::text, now()),

    CONSTRAINT "availability_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_misses" (
    "id" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "state" TEXT,
    "category" TEXT,
    "searchType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_misses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "menu_item_changes_menuItemId_changedAt_idx" ON "menu_item_changes"("menuItemId", "changedAt");

-- CreateIndex
CREATE INDEX "menu_item_changes_vendorId_changedAt_idx" ON "menu_item_changes"("vendorId", "changedAt");

-- CreateIndex
CREATE INDEX "menu_item_changes_kind_changedAt_idx" ON "menu_item_changes"("kind", "changedAt");

-- CreateIndex
CREATE INDEX "availability_changes_subjectType_subjectId_changedAt_idx" ON "availability_changes"("subjectType", "subjectId", "changedAt");

-- CreateIndex
CREATE INDEX "availability_changes_subjectType_changedAt_idx" ON "availability_changes"("subjectType", "changedAt");

-- CreateIndex
CREATE INDEX "search_misses_term_idx" ON "search_misses"("term");

-- CreateIndex
CREATE INDEX "search_misses_createdAt_idx" ON "search_misses"("createdAt");


-- ── Menu price, availability and stock history (every code path, no actor) ──────────────────
CREATE OR REPLACE FUNCTION record_menu_item_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "oldValue")
    VALUES (OLD."id", OLD."vendorId", 'deleted', OLD."price");
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "newValue")
    VALUES (NEW."id", NEW."vendorId", 'created', NEW."price");
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "newValue")
    VALUES (NEW."id", NEW."vendorId", 'availability', CASE WHEN NEW."isAvailable" THEN 1 ELSE 0 END);
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "newValue")
    VALUES (NEW."id", NEW."vendorId", 'stock_qty', NEW."stockQuantity");
    RETURN NEW;
  END IF;
  IF OLD."price" IS DISTINCT FROM NEW."price" THEN
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "oldValue", "newValue")
    VALUES (NEW."id", NEW."vendorId", 'price', OLD."price", NEW."price");
  END IF;
  IF OLD."isAvailable" IS DISTINCT FROM NEW."isAvailable" THEN
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "oldValue", "newValue")
    VALUES (NEW."id", NEW."vendorId", 'availability', CASE WHEN OLD."isAvailable" THEN 1 ELSE 0 END, CASE WHEN NEW."isAvailable" THEN 1 ELSE 0 END);
  END IF;
  IF OLD."stockQuantity" IS DISTINCT FROM NEW."stockQuantity" THEN
    INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "oldValue", "newValue")
    VALUES (NEW."id", NEW."vendorId", 'stock_qty', OLD."stockQuantity", NEW."stockQuantity");
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "menu_items_record_change"
AFTER INSERT OR UPDATE OR DELETE ON "menu_items"
FOR EACH ROW EXECUTE FUNCTION record_menu_item_change();

-- Where history starts for items that already exist: their price, availability and stock now,
-- dated now (what they were before this is unknown, so it is not backdated).
INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "newValue")
SELECT "id", "vendorId", 'baseline', "price" FROM "menu_items";
INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "newValue")
SELECT "id", "vendorId", 'baseline_availability', CASE WHEN "isAvailable" THEN 1 ELSE 0 END FROM "menu_items";
INSERT INTO "menu_item_changes" ("menuItemId", "vendorId", "kind", "newValue")
SELECT "id", "vendorId", 'baseline_stock_qty', "stockQuantity" FROM "menu_items";

-- ── Store open/closed and rider online/offline history ─────────────────────────────────────
CREATE OR REPLACE FUNCTION record_vendor_availability() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD."isOpen" IS DISTINCT FROM NEW."isOpen" THEN
    INSERT INTO "availability_changes" ("subjectType", "subjectId", "isOn", "state")
    VALUES ('VENDOR', NEW."id", NEW."isOpen", NEW."state");
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "vendors_record_availability"
AFTER INSERT OR UPDATE OF "isOpen" ON "vendors"
FOR EACH ROW EXECUTE FUNCTION record_vendor_availability();

CREATE OR REPLACE FUNCTION record_rider_availability() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD."isOnline" IS DISTINCT FROM NEW."isOnline" THEN
    INSERT INTO "availability_changes" ("subjectType", "subjectId", "isOn", "state")
    VALUES ('RIDER', NEW."id", NEW."isOnline", NEW."state");
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "riders_record_availability"
AFTER INSERT OR UPDATE OF "isOnline" ON "riders"
FOR EACH ROW EXECUTE FUNCTION record_rider_availability();

-- Where availability history starts: everyone's flag now.
INSERT INTO "availability_changes" ("subjectType", "subjectId", "isOn", "state")
SELECT 'VENDOR', "id", "isOpen", "state" FROM "vendors";
INSERT INTO "availability_changes" ("subjectType", "subjectId", "isOn", "state")
SELECT 'RIDER', "id", "isOnline", "state" FROM "riders";
