-- Keep one guess per voter and count writes by network and UTC day.
CREATE TABLE votes (
  voter TEXT PRIMARY KEY,
  choice TEXT NOT NULL CHECK (choice IN ('already', 'never', 'when')),
  month TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE vote_writes (
  net TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (net, day)
);
