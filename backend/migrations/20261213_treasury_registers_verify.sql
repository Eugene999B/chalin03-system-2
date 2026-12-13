SELECT migration_name,applied_at FROM schema_migrations WHERE migration_name='20261213_treasury_registers';
SELECT COUNT(*) invalid_movements FROM treasury_movements WHERE amount<0 OR (amount=0 AND transaction_type<>'nonfinancial') OR charges<0 OR levy<0 OR (transaction_type='nonfinancial' AND (amount<>0 OR charges<>0 OR levy<>0)) OR (status='verified' AND (verified_by IS NULL OR verified_at IS NULL OR verification_reference IS NULL OR verified_by=recorded_by)) OR (status='voided' AND (voided_by IS NULL OR voided_at IS NULL OR void_reason IS NULL));
SELECT COUNT(*) invalid_accounts FROM treasury_accounts WHERE opening_reference='' OR account_last4 NOT REGEXP '^[0-9]{4}$';
SELECT COUNT(*) invalid_reconciliations FROM treasury_reconciliations WHERE from_date>to_date;
