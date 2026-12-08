-- Invariants that belong in the database, where no code path can bypass them.
-- A test that a constraint EXISTS is worth more than a test that code respects it.

-- The total must add up, in both price modes. An earlier draft used
--   total = subtotal - discount + tax + round_off
-- which double-counts tax on an inclusive-priced bill. See docs/HISTORY.md.
ALTER TABLE invoices
  ADD CONSTRAINT invoices_total_adds_up
  CHECK (total_paise = taxable_paise + tax_paise + round_off_paise);

-- Direction carries the sign, so a negative amount is always a bug.
ALTER TABLE khata_entries
  ADD CONSTRAINT khata_amount_positive CHECK (amount_paise > 0);
ALTER TABLE khata_entries
  ADD CONSTRAINT khata_direction_known CHECK (direction IN ('DEBIT', 'CREDIT'));

ALTER TABLE invoices
  ADD CONSTRAINT invoices_status_known CHECK (status IN ('ISSUED', 'CANCELLED'));

ALTER TABLE invoice_lines
  ADD CONSTRAINT invoice_lines_tier_known
  CHECK (price_tier IN ('RETAIL', 'WHOLESALE', 'OVERRIDE'));

ALTER TABLE parties
  ADD CONSTRAINT parties_kind_known CHECK (kind IN ('CUSTOMER', 'SUPPLIER'));
ALTER TABLE parties
  ADD CONSTRAINT parties_tier_known CHECK (price_tier IN ('RETAIL', 'WHOLESALE'));

-- A series must be able to produce numbers within Rule 46(b)'s sixteen characters:
-- prefix + device + '/' + 4-digit FY + '/' + 5-digit sequence.
ALTER TABLE invoice_series
  ADD CONSTRAINT invoice_series_fits_16_chars
  CHECK (length(prefix) + length(device_code) + length(fin_year) + 7 <= 16);

ALTER TABLE invoice_number_blocks
  ADD CONSTRAINT blocks_range_sane CHECK (seq_to >= seq_from AND seq_from >= 1);

-- Two rate rows must never cover the same HSN on the same date, or a single date
-- resolves to two answers. This is the failure mode that silently produces
-- inconsistent tax and is impossible to debug after the fact.
ALTER TABLE tax_rates
  ADD CONSTRAINT tax_rates_no_overlap
  EXCLUDE USING gist (
    hsn_code WITH =,
    daterange(effective_from, effective_to, '[)') WITH &&
  );

ALTER TABLE tax_rates ADD CONSTRAINT tax_rates_bp_sane CHECK (rate_bp >= 0 AND rate_bp <= 1000000);
