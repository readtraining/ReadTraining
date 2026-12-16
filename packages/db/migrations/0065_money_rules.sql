-- M4-53: the money rules the schema can't say by itself.

-- 1. Every Stripe webhook event handled is kept as it was received (the brief: append-only tables get the trigger that blocks
-- update and delete), like the ledger (0017) and the wallet (0060): the record of what Stripe told us is never changed or removed.
CREATE OR REPLACE FUNCTION private.block_stripe_event_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'stripe_events is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint

CREATE TRIGGER stripe_events_no_update_delete BEFORE UPDATE OR DELETE ON public.stripe_events FOR EACH ROW EXECUTE FUNCTION private.block_stripe_event_change();--> statement-breakpoint
CREATE TRIGGER stripe_events_no_truncate BEFORE TRUNCATE ON public.stripe_events FOR EACH STATEMENT EXECUTE FUNCTION private.block_stripe_event_change();--> statement-breakpoint

-- 2. A provider's terms as a buyer accepted them are never reworded afterwards: a new wording is a new version. (A version goes
-- only with its provider, and only while no order points to it.)
CREATE OR REPLACE FUNCTION private.block_provider_terms_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'provider_terms versions are never changed' USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint

CREATE TRIGGER provider_terms_no_update BEFORE UPDATE ON public.provider_terms FOR EACH ROW EXECUTE FUNCTION private.block_provider_terms_change();--> statement-breakpoint

-- 3. An order never has more learners than places. Checked after each learner is added (or moved to another order) and after an
-- order's places change, under a lock on the order's row: two saves at the same moment take turns, so the second counts the
-- first's learners and can't get past the limit.
CREATE OR REPLACE FUNCTION private.check_order_learners()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target uuid;
  places integer;
  learners integer;
BEGIN
  -- each table reads only its own field (one expression naming both would fail on the table without it)
  IF TG_TABLE_NAME = 'orders' THEN
    target := NEW.id;
  ELSE
    target := NEW.order_id;
  END IF;
  SELECT o.quantity INTO places FROM public.orders o WHERE o.id = target FOR UPDATE;
  SELECT count(*) INTO learners FROM public.order_delegates d WHERE d.order_id = target;
  IF learners > places THEN
    RAISE EXCEPTION 'An order can''t have more learners than places (% learners, % places)', learners, places USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE TRIGGER order_delegates_within_places AFTER INSERT OR UPDATE OF order_id ON public.order_delegates FOR EACH ROW EXECUTE FUNCTION private.check_order_learners();--> statement-breakpoint
CREATE TRIGGER orders_places_cover_learners AFTER UPDATE OF quantity ON public.orders FOR EACH ROW WHEN (NEW.quantity < OLD.quantity) EXECUTE FUNCTION private.check_order_learners();--> statement-breakpoint

-- never callable through the Data API
REVOKE ALL ON FUNCTION private.block_stripe_event_change() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
REVOKE ALL ON FUNCTION private.block_provider_terms_change() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
REVOKE ALL ON FUNCTION private.check_order_learners() FROM PUBLIC, anon, authenticated;
