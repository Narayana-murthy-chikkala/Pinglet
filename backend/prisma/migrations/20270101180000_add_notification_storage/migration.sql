BEGIN;

-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('EMAIL', 'SMS', 'PUSH', 'IN_APP');

-- CreateEnum
CREATE TYPE "notification_priority" AS ENUM ('LOW', 'NORMAL', 'HIGH');

-- CreateEnum
CREATE TYPE "notification_status" AS ENUM ('ACCEPTED', 'SCHEDULED', 'QUEUED', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED', 'PARTIALLY_DELIVERED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('ACCEPTED', 'SCHEDULED', 'QUEUED', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "confirmation_status" AS ENUM ('PENDING', 'UNSUPPORTED', 'UNCONFIRMED', 'CONFIRMED', 'FAILED');

-- CreateEnum
CREATE TYPE "delivery_attempt_status" AS ENUM ('STARTED', 'ACCEPTED', 'REJECTED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "outbox_event_type" AS ENUM ('DISPATCH', 'STATUS_CHANGED', 'DEAD_LETTER');

-- CreateEnum
CREATE TYPE "outbox_event_status" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'CANCELLED');

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "application_id" UUID NOT NULL,
    "environment" "application_environment" NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "request_fingerprint" CHAR(64) NOT NULL,
    "priority" "notification_priority" NOT NULL DEFAULT 'NORMAL',
    "status" "notification_status" NOT NULL DEFAULT 'ACCEPTED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "scheduled_at" TIMESTAMPTZ(6),
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CHECK (idempotency_key ~ '^[A-Za-z0-9._-]+$'),
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    CHECK (version > 0),
    CHECK (status <> 'SCHEDULED' OR scheduled_at IS NOT NULL),
    CHECK (metadata IS NULL OR jsonb_typeof(metadata) = 'object')
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "notification_id" UUID NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "recipient" JSONB,
    "content" JSONB,
    "status" "delivery_status" NOT NULL DEFAULT 'ACCEPTED',
    "confirmation_status" "confirmation_status",
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "dispatch_generation" INTEGER NOT NULL DEFAULT 1,
    "next_retry_at" TIMESTAMPTZ(6),
    "lease_token" UUID,
    "lease_expires_at" TIMESTAMPTZ(6),
    "provider_message_id" VARCHAR(255),
    "failure_code" VARCHAR(64),
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id"),
    CHECK (attempt_count >= 0 AND dispatch_generation > 0),
    CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
    CHECK (status <> 'RETRYING' OR next_retry_at IS NOT NULL),
    CHECK (status <> 'SENT' OR sent_at IS NOT NULL),
    CHECK (status <> 'DELIVERED' OR delivered_at IS NOT NULL),
    CONSTRAINT delivery_payload_present_or_redacted CHECK (
        (recipient IS NOT NULL AND content IS NOT NULL
         AND jsonb_typeof(recipient) = 'object' AND jsonb_typeof(content) = 'object')
        OR (recipient IS NULL AND content IS NULL AND status IN ('SENT', 'DELIVERED', 'FAILED', 'CANCELLED'))
    )
);

-- CreateTable
CREATE TABLE "delivery_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "delivery_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "dispatch_generation" INTEGER NOT NULL,
    "provider" VARCHAR(120) NOT NULL,
    "status" "delivery_attempt_status" NOT NULL DEFAULT 'STARTED',
    "provider_response_id" VARCHAR(255),
    "error_code" VARCHAR(64),
    "error_message" VARCHAR(256),
    "duration_ms" INTEGER,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "delivery_attempts_pkey" PRIMARY KEY ("id"),
    CHECK (attempt_number > 0 AND dispatch_generation > 0),
    CHECK (duration_ms >= 0 AND completed_at >= started_at),
    CHECK ((status = 'STARTED') = (completed_at IS NULL))
);

-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_type" "outbox_event_type" NOT NULL,
    "notification_id" UUID,
    "delivery_id" UUID,
    "event_version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "outbox_event_status" NOT NULL DEFAULT 'PENDING',
    "publish_attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_token" UUID,
    "lease_expires_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id"),
    CHECK (event_version > 0 AND publish_attempts >= 0),
    CONSTRAINT outbox_event_target CHECK (
        (event_type = 'STATUS_CHANGED' AND notification_id IS NOT NULL AND delivery_id IS NULL)
        OR (event_type IN ('DISPATCH', 'DEAD_LETTER') AND delivery_id IS NOT NULL AND notification_id IS NULL)
    ),
    CONSTRAINT outbox_safe_payload CHECK (
        CASE WHEN event_type = 'STATUS_CHANGED' THEN
            payload ? 'status' AND (payload->>'status')::notification_status IS NOT NULL
            AND payload = jsonb_build_object('status', payload->>'status')
        ELSE payload = '{}'::jsonb END
    ),
    CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
    CHECK ((status = 'PROCESSING') = (lease_token IS NOT NULL)),
    CHECK ((status = 'PUBLISHED') = (published_at IS NOT NULL))
);

-- CreateIndex
CREATE INDEX "notifications_application_id_created_at_id_idx" ON "notifications"("application_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "notifications_application_id_status_created_at_id_idx" ON "notifications"("application_id", "status", "created_at", "id");

-- CreateIndex
CREATE INDEX "notifications_status_scheduled_at_idx" ON "notifications"("status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_application_id_idempotency_key_key" ON "notifications"("application_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "notification_deliveries_channel_status_idx" ON "notification_deliveries"("channel", "status");

-- CreateIndex
CREATE INDEX "notification_deliveries_status_next_retry_at_idx" ON "notification_deliveries"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_status_lease_expires_at_idx" ON "notification_deliveries"("status", "lease_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_deliveries_notification_id_channel_key" ON "notification_deliveries"("notification_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_attempts_delivery_id_attempt_number_key" ON "delivery_attempts"("delivery_id", "attempt_number");

-- CreateIndex
CREATE INDEX "notification_outbox_status_available_at_id_idx" ON "notification_outbox"("status", "available_at", "id");

-- CreateIndex
CREATE INDEX "notification_outbox_status_lease_expires_at_idx" ON "notification_outbox"("status", "lease_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_outbox_delivery_id_event_type_event_version_key" ON "notification_outbox"("delivery_id", "event_type", "event_version");

-- CreateIndex
CREATE UNIQUE INDEX "notification_outbox_notification_id_event_type_event_versio_key" ON "notification_outbox"("notification_id", "event_type", "event_version");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "notification_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "notification_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
