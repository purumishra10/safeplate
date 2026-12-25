CREATE TABLE "table_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"diner_name" text NOT NULL,
	"diner_diet" text NOT NULL,
	"diner_allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "table_items_diet_check" CHECK ("table_items"."diner_diet" IN ('veg', 'jain', 'eggetarian', 'nonveg')),
	CONSTRAINT "table_items_quantity_check" CHECK ("table_items"."quantity" >= 1 AND "table_items"."quantity" <= 20)
);
--> statement-breakpoint
CREATE TABLE "table_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"host_user_id" uuid NOT NULL,
	"restaurant_id" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"high_value_prompted_at" timestamp with time zone,
	"order_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "table_sessions_code_unique" UNIQUE("code"),
	CONSTRAINT "table_sessions_status_check" CHECK ("table_sessions"."status" IN ('OPEN', 'ORDERED'))
);
--> statement-breakpoint
ALTER TABLE "table_items" ADD CONSTRAINT "table_items_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_items" ADD CONSTRAINT "table_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_host_user_id_users_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "table_items_session_idx" ON "table_items" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "table_sessions_host_idx" ON "table_sessions" USING btree ("host_user_id");