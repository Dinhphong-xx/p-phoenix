ALTER TABLE players ADD COLUMN maps TEXT NOT NULL DEFAULT '["vn"]';
--> statement-breakpoint
ALTER TABLE players ADD COLUMN map TEXT NOT NULL DEFAULT 'vn';
