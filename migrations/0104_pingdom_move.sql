-- A move receipt prevents replay after a local edit or erasure. Contains no source records or addresses.
CREATE TABLE pingdom_move_receipts (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 digest TEXT NOT NULL,
 receipt TEXT NOT NULL,
 stage_id TEXT,
 agent_ref TEXT,
 undo_state TEXT NOT NULL DEFAULT '{}',
 undo_receipt TEXT
);

CREATE TABLE pingdom_move_stage (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 id TEXT NOT NULL,
 agent_ref TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 ciphertext TEXT NOT NULL
);
