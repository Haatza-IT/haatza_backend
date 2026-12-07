-- CreateTable (matches existing public.delivery_rates table in PostgreSQL)
CREATE TABLE IF NOT EXISTS "delivery_rates" (
    "id" VARCHAR(30) NOT NULL,
    "zone_id" VARCHAR(50) NOT NULL,
    "minimum_weight_kg" NUMERIC(10, 3) NOT NULL DEFAULT 0,
    "maximum_weight_kg" NUMERIC(10, 3) NOT NULL DEFAULT 0,
    "prepaid_charges" NUMERIC(10, 2) NOT NULL DEFAULT 0,
    "cod_charges" NUMERIC(10, 2) NOT NULL DEFAULT 0,
    "cod_charge_percentage" NUMERIC(5, 2) NOT NULL DEFAULT 0,
    "status" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMPTZ(6),
    "effective_to" TIMESTAMPTZ(6),
    "created_by" VARCHAR(50),
    "updated_by" VARCHAR(50),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_rates_pkey" PRIMARY KEY ("id")
);
