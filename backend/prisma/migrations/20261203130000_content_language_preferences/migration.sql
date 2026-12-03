-- Private account-level content language preferences. Existing users have no preference.
ALTER TABLE "UserSettings" ADD COLUMN "contentLanguages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
