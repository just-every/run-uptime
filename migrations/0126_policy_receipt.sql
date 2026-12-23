-- The digest of the signed policy this installation holds, beside the policy and never inside it: an earlier version
-- compares the saved policy with each renewal and must find nothing it does not know. seq and iat name the policy meant.
CREATE TABLE IF NOT EXISTS uptime_policy_receipt (
 id INTEGER PRIMARY KEY CHECK(id=1),
 seq INTEGER NOT NULL,
 iat INTEGER NOT NULL,
 policy_sha256 TEXT NOT NULL
);
