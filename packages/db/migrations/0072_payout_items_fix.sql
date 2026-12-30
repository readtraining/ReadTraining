-- Payouts made before M4-47 were amounts, not lists of bookings: the run paid a provider's balance up to the day, less what was in
-- payouts not sent yet and less the bookings with a refund request or dispute open (plan M12). 0070 gave each of them every ledger
-- entry up to its day, so a payout could list bookings it never paid: ones held back for an open case, and entries saved after it
-- was made (QA AR-1: PO-2026-9585 listed £380.50 for £131.06; PO-2026-3961, sent, £1,870.53 for £1,645.53). Those entries were
-- then never owed again.
-- For each payout whose items don't add up to its amount: take back the entries saved after it was made, and those of bookings
-- with a refund request or dispute open when it was made, so the next run pays them (once their case is decided). Anything still
-- apart (the old run's figures can't always be matched entry by entry) is settled by a pair of adjustments: one in the payout, so it
-- lists exactly what it paid, and its opposite left for the next payout, so the provider's balance is unchanged. Payouts made by
-- the new run always add up, so this touches only the old ones; on a database without them it does nothing.
DO $$
DECLARE
  w record;
  listed integer;
  apart integer;
  line bigint;
BEGIN
  FOR w IN
    SELECT p.id, p.ref, p.provider_id, p.amount_pence, p.created_at FROM public.payouts p
    WHERE p.amount_pence <> (SELECT coalesce(sum(i.provider_pence), 0) FROM public.payout_items i WHERE i.payout_id = p.id)
    ORDER BY p.created_at, p.id
  LOOP
    DELETE FROM public.payout_items i USING public.ledger_entries l
    WHERE i.payout_id = w.id AND l.id = i.ledger_entry_id
      AND (l.at > w.created_at
        OR (l.order_id IS NOT NULL AND (
              EXISTS (SELECT 1 FROM public.refunds r WHERE r.order_id = l.order_id AND r.created_at <= w.created_at AND (r.decided_at IS NULL OR r.decided_at > w.created_at))
           OR EXISTS (SELECT 1 FROM public.disputes d WHERE d.order_id = l.order_id AND d.created_at <= w.created_at AND (d.closed_at IS NULL OR d.closed_at > w.created_at)))));
    SELECT coalesce(sum(i.provider_pence), 0) INTO listed FROM public.payout_items i WHERE i.payout_id = w.id;
    apart := w.amount_pence - listed;
    IF apart <> 0 THEN
      INSERT INTO public.ledger_entries (type, provider_id, provider_pence, note)
      VALUES ('adjust', w.provider_id, apart, 'Payout ' || w.ref || ': paid beyond the bookings it lists (made before payouts listed their bookings)')
      RETURNING id INTO line;
      INSERT INTO public.payout_items (payout_id, ledger_entry_id, provider_pence) VALUES (w.id, line, apart);
      INSERT INTO public.ledger_entries (type, provider_id, provider_pence, note)
      VALUES ('adjust', w.provider_id, -apart, 'Payout ' || w.ref || ': the line above, settled in the next payout');
    END IF;
  END LOOP;
END $$;
