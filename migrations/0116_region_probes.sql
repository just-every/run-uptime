-- PROBE-001: where a hosted installation's own regional checks last ran. One row per region: the generation names the Durable Object
-- its checks go to (a refused result moves the region to the next one, created with the region's location hint again), the data
-- center its last check measured, and why that result was refused, if it was. Additive and installation-local: rebuilt by checking
-- again, never exported, and an installation without it simply starts every region at generation 0.
CREATE TABLE region_probes(
 region TEXT PRIMARY KEY,
 generation INTEGER NOT NULL,
 colo TEXT,
 refused TEXT CHECK(refused IN ('outside','unmeasured')),
 changed_at INTEGER NOT NULL
);
