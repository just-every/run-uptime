-- A move receipt prevents replay after a local edit or erasure. Contains no source records or addresses.
CREATE TABLE pingdom_move_receipts (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 digest TEXT NOT NULL,
 receipt TEXT NOT NULL
);
