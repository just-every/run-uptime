-- PROBE-001: a runner's region is what its operator bound and the installation verified, never its name or the edge's reading of
-- where it connects from. The binding (region, network, egress addresses, operator, time, end, and a seal that ties it to this
-- installation and runner) and the latest signed contact (the address the edge saw and when) live on the runner row; region_state is
-- the verdict of that contact against the bound egress. Additive and installation-local like the row it extends: rows already
-- present read as unbound and not yet contacted by a signed request.
ALTER TABLE runners ADD COLUMN contact_addr TEXT;
ALTER TABLE runners ADD COLUMN contact_place TEXT;
ALTER TABLE runners ADD COLUMN signed_contact_at INTEGER;
ALTER TABLE runners ADD COLUMN bound_region TEXT;
ALTER TABLE runners ADD COLUMN bound_network TEXT;
ALTER TABLE runners ADD COLUMN bound_egress TEXT;
ALTER TABLE runners ADD COLUMN bound_by TEXT;
ALTER TABLE runners ADD COLUMN bound_at INTEGER;
ALTER TABLE runners ADD COLUMN bound_until INTEGER;
ALTER TABLE runners ADD COLUMN bound_mac TEXT;
ALTER TABLE runners ADD COLUMN region_state TEXT;
