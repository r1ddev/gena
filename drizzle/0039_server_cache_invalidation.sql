CREATE FUNCTION notify_user_cache_invalidation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(current_setting('application_name', true), '') NOT IN ('gena-worker', 'gena-migrate') THEN
    PERFORM pg_notify('gena_user_cache_invalidate', NEW.user_id::text);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER notify_user_cache_invalidation
AFTER INSERT ON audit_events
FOR EACH ROW
EXECUTE FUNCTION notify_user_cache_invalidation();
