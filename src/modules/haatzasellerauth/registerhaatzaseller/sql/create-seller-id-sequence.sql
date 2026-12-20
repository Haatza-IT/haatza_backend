-- Run ONCE per database before using POST /seller/register.
-- This creates only a sequence (no new table, no new column).
-- First call to nextval() returns 1001 -> sellerId "HN1001".
--
-- If sellers with HN-style IDs already exist, start AFTER the highest one, e.g.:
--   SELECT MAX(CAST(SUBSTRING("sellerId" FROM 3) AS INT)) FROM user_masters WHERE "sellerId" ~ '^HN[0-9]+$';
-- then use START WITH <max + 1>.
CREATE SEQUENCE IF NOT EXISTS seller_id_seq
  START WITH 1001
  INCREMENT BY 1
  MINVALUE 1001
  NO CYCLE;