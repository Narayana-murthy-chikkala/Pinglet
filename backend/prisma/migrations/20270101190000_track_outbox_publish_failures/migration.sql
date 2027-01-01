BEGIN;

ALTER TYPE "outbox_event_status" ADD VALUE 'FAILED';

ALTER TABLE "notification_outbox"
    ADD COLUMN "last_attempt_at" TIMESTAMPTZ(6),
    ADD COLUMN "last_error_code" VARCHAR(64);

COMMIT;
