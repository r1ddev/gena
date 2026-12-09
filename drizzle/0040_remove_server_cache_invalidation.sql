DROP TRIGGER IF EXISTS notify_user_cache_invalidation ON audit_events;
--> statement-breakpoint
DROP FUNCTION IF EXISTS notify_user_cache_invalidation();
