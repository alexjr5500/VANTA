-- Preserve Gold preferences and migrate the retired Monochrome option.
UPDATE "UserSettings" SET "accent" = 'violet' WHERE "accent" = 'monochrome';
ALTER TABLE "UserSettings" ALTER COLUMN "accent" SET DEFAULT 'gold';
