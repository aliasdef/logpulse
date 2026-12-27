import { bigint, boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { CollectionPolicy, CollectorStats, WazuhMetadata } from "../lib/collection";

export const servers = pgTable("servers", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(), host: text("host").notNull(), environment: text("environment").notNull().default("production"),
  tokenHash: text("token_hash").notNull().unique(),
  kind: text("kind").notNull().default("logs"),
  collectionPolicy: jsonb("collection_policy").$type<CollectionPolicy>(),
  policyUpdatedAt: timestamp("policy_updated_at", { withTimezone: true }).defaultNow().notNull(),
  policyFetchedAt: timestamp("policy_fetched_at", { withTimezone: true }),
  acceptedCount: bigint("accepted_count", { mode: "number" }).notNull().default(0),
  filteredCount: bigint("filtered_count", { mode: "number" }).notNull().default(0),
  rejectedCount: bigint("rejected_count", { mode: "number" }).notNull().default(0),
  collectorStats: jsonb("collector_stats").$type<CollectorStats>(),
  lastFilterReason: text("last_filter_reason"),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  lastSeen: timestamp("last_seen", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const logEvents = pgTable("log_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  serverId: uuid("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  timestamp: timestamp("timestamp", { withTimezone: true }).defaultNow().notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  level: text("level").notNull(), source: text("source").notNull(), message: text("message").notNull(),
  origin: text("origin").notNull().default("logs"), externalId: text("external_id"), wazuh: jsonb("wazuh").$type<WazuhMetadata>(),
}, table => [index("log_events_time_idx").on(table.timestamp), index("log_events_server_time_idx").on(table.serverId, table.receivedAt), uniqueIndex("log_events_external_idx").on(table.serverId, table.origin, table.externalId)]);
export const alertRules = pgTable("alert_rules", {
  id: uuid("id").defaultRandom().primaryKey(), name: text("name").notNull(), description: text("description").notNull().default(""),
  pattern: text("pattern").notNull(), level: text("level").notNull().default("ALL"), source: text("source").notNull().default(""),
  threshold: integer("threshold").notNull().default(1), windowMinutes: integer("window_minutes").notNull().default(5), cooldownMinutes: integer("cooldown_minutes").notNull().default(15),
  enabled: boolean("enabled").notNull().default(true), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const alerts = pgTable("alerts", {
  id: uuid("id").defaultRandom().primaryKey(), ruleId: uuid("rule_id").references(() => alertRules.id, { onDelete: "set null" }),
  ruleName: text("rule_name").notNull(), serverId: uuid("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  message: text("message").notNull(), eventsCount: integer("events_count").notNull().default(1), status: text("status").notNull().default("pending"),
  origin: text("origin").notNull().default("logs"), routingKey: text("routing_key"), deliveryError: text("delivery_error"),
  acknowledged: boolean("acknowledged").notNull().default(false), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(), deliveredAt: timestamp("delivered_at", { withTimezone: true }),
}, table => [index("alerts_rule_server_time_idx").on(table.ruleId, table.serverId, table.createdAt), index("alerts_routing_idx").on(table.serverId, table.routingKey, table.createdAt)]);
export const appSettings = pgTable("app_settings", {
  id: text("id").primaryKey().default("main"), chatId: text("chat_id").notNull().default(""), enabled: boolean("enabled").notNull().default(true), retentionDays: integer("retention_days").notNull().default(30),
});
