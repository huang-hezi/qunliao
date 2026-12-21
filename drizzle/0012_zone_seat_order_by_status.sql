CREATE TEMP TABLE seat_zone_order AS
SELECT
  id,
  CASE
    WHEN id = 'owner' THEN 0
    ELSE 1 + (
      SELECT COUNT(*)
      FROM members AS other
      WHERE other.id != 'owner'
        AND other.id != members.id
        AND (
          (CASE other.status WHEN 'online' THEN 0 WHEN 'standby' THEN 1 ELSE 2 END)
            < (CASE members.status WHEN 'online' THEN 0 WHEN 'standby' THEN 1 ELSE 2 END)
          OR (
            (CASE other.status WHEN 'online' THEN 0 WHEN 'standby' THEN 1 ELSE 2 END)
              = (CASE members.status WHEN 'online' THEN 0 WHEN 'standby' THEN 1 ELSE 2 END)
            AND (
              other.sort_order < members.sort_order
              OR (other.sort_order = members.sort_order AND other.id < members.id)
            )
          )
        )
    )
  END AS new_order
FROM members;
--> statement-breakpoint
UPDATE members
SET sort_order = (
  SELECT new_order FROM seat_zone_order WHERE seat_zone_order.id = members.id
);
--> statement-breakpoint
DROP TABLE seat_zone_order;
