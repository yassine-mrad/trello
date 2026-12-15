ALTER TABLE "tasks" ALTER COLUMN "status" SET DEFAULT 'new';--> statement-breakpoint
-- Map the old built-in statuses onto the spreadsheet workflow (in_progress is unchanged).
UPDATE "tasks" SET "status" = CASE "status"
	WHEN 'todo' THEN 'new'
	WHEN 'in_review' THEN 'dev_completed'
	WHEN 'done' THEN 'completed'
	WHEN 'blocked' THEN 'standby'
	ELSE "status"
END
WHERE "status" IN ('todo', 'in_review', 'done', 'blocked');
