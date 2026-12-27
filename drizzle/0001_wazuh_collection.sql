ALTER TABLE "alerts" ADD COLUMN "origin" text DEFAULT 'logs' NOT NULL;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "routing_key" text;--> statement-breakpoint
ALTER TABLE "log_events" ADD COLUMN "origin" text DEFAULT 'logs' NOT NULL;--> statement-breakpoint
ALTER TABLE "log_events" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "log_events" ADD COLUMN "wazuh" jsonb;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "kind" text DEFAULT 'logs' NOT NULL;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "collection_policy" jsonb;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "policy_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "policy_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "accepted_count" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "filtered_count" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "rejected_count" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "collector_stats" jsonb;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "last_filter_reason" text;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "last_event_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "alerts_routing_idx" ON "alerts" USING btree ("server_id","routing_key","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "log_events_external_idx" ON "log_events" USING btree ("server_id","origin","external_id");