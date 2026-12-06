-- Rider-to-vendor pickup code: the vendor enters it before handing an order to a rider.
ALTER TABLE "orders" ADD COLUMN "pickupPin" TEXT;
ALTER TABLE "platform_settings" ADD COLUMN "requirePickupPin" BOOLEAN NOT NULL DEFAULT false;
