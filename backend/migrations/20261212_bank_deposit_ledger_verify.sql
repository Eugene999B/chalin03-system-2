SELECT migration_name,applied_at FROM schema_migrations WHERE migration_name='20261212_bank_deposit_ledger';
SELECT COUNT(*) AS invalid_deposits FROM bank_deposits WHERE amount<=0 OR (status='verified' AND (verified_by IS NULL OR verified_at IS NULL OR verification_reference IS NULL)) OR (status='voided' AND (voided_by IS NULL OR voided_at IS NULL OR void_reason IS NULL));
