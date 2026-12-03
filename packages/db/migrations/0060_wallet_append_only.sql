-- A learner's wallet is append-only, like the money ledger (0017): a credit or spend, once written, is never changed or removed,
-- even by the database owner. A mistake is put right with a new entry, so every balance can be rebuilt from the rows.
CREATE OR REPLACE FUNCTION private.block_wallet_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'wallet_entries is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint

CREATE TRIGGER wallet_entries_no_update_delete BEFORE UPDATE OR DELETE ON public.wallet_entries FOR EACH ROW EXECUTE FUNCTION private.block_wallet_change();--> statement-breakpoint
CREATE TRIGGER wallet_entries_no_truncate BEFORE TRUNCATE ON public.wallet_entries FOR EACH STATEMENT EXECUTE FUNCTION private.block_wallet_change();--> statement-breakpoint

-- never callable through the Data API
REVOKE ALL ON FUNCTION private.block_wallet_change() FROM PUBLIC, anon, authenticated;
