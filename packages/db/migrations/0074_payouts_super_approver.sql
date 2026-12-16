-- A payout is approved by someone other than the admin who made it, except the super admin (decided 11 Dec 2026: the owner may
-- approve their own; packages/permissions `superMayOwn`). The check from 0016 can't read admin_users, so a trigger keeps the rule
-- for everyone else: the API refuses first, and this stops any other path.
ALTER TABLE "payouts" DROP CONSTRAINT "payouts_second_approver";--> statement-breakpoint

CREATE OR REPLACE FUNCTION private.payouts_second_approver()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.approved_by IS NOT NULL AND NEW.created_by IS NOT NULL AND NEW.approved_by = NEW.created_by
     AND NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = NEW.approved_by AND a.is_super AND a.active) THEN
    RAISE EXCEPTION 'A payout is approved by another admin than the one who made it, except the super admin'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payouts_second_approver';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER payouts_second_approver BEFORE INSERT OR UPDATE OF approved_by, created_by ON public.payouts FOR EACH ROW EXECUTE FUNCTION private.payouts_second_approver();
