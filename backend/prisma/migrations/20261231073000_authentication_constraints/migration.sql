CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));

ALTER TABLE "users"
ADD CONSTRAINT "users_full_name_not_empty_check"
CHECK (length(btrim("full_name")) > 0);

ALTER TABLE "users"
ADD CONSTRAINT "users_role_check"
CHECK ("role" IN ('USER', 'ADMIN'));
