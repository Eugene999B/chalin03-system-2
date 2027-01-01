"use strict";
const roundMoney=x=>Number(Number(x||0).toFixed(2));
async function loadDebtDeskAccounts(database,branchId, { includePaid = false } = {}) {
  const [linked] = await database.query(
    `SELECT
       CONCAT('customer-', MAX(COALESCE(s.customer_id, d.customer_id))) AS customer_key,
       MAX(COALESCE(s.customer_id, d.customer_id)) AS customer_id,
       COALESCE(
         MAX(NULLIF(c.name, '')),
         MAX(NULLIF(d.customer_name, '')),
         MAX(NULLIF(s.customer_name, '')),
         'Unnamed Customer'
       ) AS customer_name,
       COALESCE(
         MAX(NULLIF(c.phone, '')),
         MAX(NULLIF(d.customer_phone, '')),
         MAX(NULLIF(s.customer_phone, ''))
       ) AS customer_phone,
       MAX(c.location) AS customer_location,
       MAX(c.name) AS master_customer_name,
       MAX(c.phone) AS master_customer_phone,
       COUNT(d.id) AS debt_count,
       SUM(CASE WHEN d.balance > 0 THEN 1 ELSE 0 END) AS active_debt_count,
       SUM(CASE WHEN d.balance > 0 AND d.amount_paid > 0 THEN 1 ELSE 0 END) AS partial_debt_count,
       SUM(CASE WHEN d.balance > 0 AND d.due_date IS NOT NULL AND d.due_date < CURRENT_DATE THEN 1 ELSE 0 END) AS overdue_count,
       COALESCE(SUM(d.amount_owed), 0) AS total_owed,
       COALESCE(SUM(d.amount_paid), 0) AS total_paid,
       COALESCE(SUM(d.balance), 0) AS outstanding_balance,
       MIN(d.created_at) AS first_debt_date,
       MAX(d.created_at) AS last_debt_date,
       MIN(CASE WHEN d.balance > 0 THEN d.due_date END) AS next_due_date,
       MAX(payment_summary.last_payment_at) AS last_payment_at,
       0 AS legacy_record
     FROM debts d
     LEFT JOIN sales s
       ON s.id = d.sale_id
      AND s.branch_id = d.branch_id
     LEFT JOIN customers c
       ON c.id = COALESCE(s.customer_id, d.customer_id)
      AND c.branch_id = d.branch_id
     LEFT JOIN (
       SELECT branch_id, debt_id, MAX(paid_at) AS last_payment_at
       FROM debt_payments
       GROUP BY branch_id, debt_id
     ) payment_summary
       ON payment_summary.branch_id = d.branch_id
      AND payment_summary.debt_id = d.id
     WHERE d.branch_id = ?
       AND COALESCE(s.customer_id, d.customer_id) IS NOT NULL
     GROUP BY COALESCE(s.customer_id, d.customer_id)
     HAVING (? = 1 OR SUM(CASE WHEN d.balance > 0 THEN 1 ELSE 0 END) > 0)`,
    [branchId, includePaid ? 1 : 0]
  );

  const [legacy] = await database.query(
    `SELECT
       CONCAT('legacy-', d.id) AS customer_key,
       NULL AS customer_id,
       COALESCE(NULLIF(d.customer_name, ''), NULLIF(s.customer_name, ''), 'Legacy Customer') AS customer_name,
       COALESCE(NULLIF(d.customer_phone, ''), NULLIF(s.customer_phone, '')) AS customer_phone,
       NULL AS customer_location,
       d.customer_name AS master_customer_name,
       d.customer_phone AS master_customer_phone,
       1 AS debt_count,
       CASE WHEN d.balance > 0 THEN 1 ELSE 0 END AS active_debt_count,
       CASE WHEN d.balance > 0 AND d.amount_paid > 0 THEN 1 ELSE 0 END AS partial_debt_count,
       CASE WHEN d.balance > 0 AND d.due_date IS NOT NULL AND d.due_date < CURRENT_DATE THEN 1 ELSE 0 END AS overdue_count,
       d.amount_owed AS total_owed,
       d.amount_paid AS total_paid,
       d.balance AS outstanding_balance,
       d.created_at AS first_debt_date,
       d.created_at AS last_debt_date,
       CASE WHEN d.balance > 0 THEN d.due_date ELSE NULL END AS next_due_date,
       payment_summary.last_payment_at,
       1 AS legacy_record
     FROM debts d
     LEFT JOIN sales s
       ON s.id = d.sale_id
      AND s.branch_id = d.branch_id
     LEFT JOIN (
       SELECT branch_id, debt_id, MAX(paid_at) AS last_payment_at
       FROM debt_payments
       GROUP BY branch_id, debt_id
     ) payment_summary
       ON payment_summary.branch_id = d.branch_id
      AND payment_summary.debt_id = d.id
     WHERE d.branch_id = ?
       AND COALESCE(s.customer_id, d.customer_id) IS NULL
       AND (? = 1 OR d.balance > 0)`,
    [branchId, includePaid ? 1 : 0]
  );

  const accounts = [...linked, ...legacy]
    .map((row) => ({
      ...row,
      customer_id: row.customer_id ? Number(row.customer_id) : null,
      debt_count: Number(row.debt_count || 0),
      active_debt_count: Number(row.active_debt_count || 0),
      partial_debt_count: Number(row.partial_debt_count || 0),
      overdue_count: Number(row.overdue_count || 0),
      total_owed: roundMoney(row.total_owed),
      total_paid: roundMoney(row.total_paid),
      outstanding_balance: roundMoney(row.outstanding_balance),
      legacy_record: Number(row.legacy_record || 0) === 1,
    }))
    .sort((left, right) => {
      const overdueDifference = Number(right.overdue_count || 0) - Number(left.overdue_count || 0);
      if (overdueDifference !== 0) return overdueDifference;
      return Number(right.outstanding_balance || 0) - Number(left.outstanding_balance || 0);
    });

  const [collectionRows] = await database.query(
    `SELECT
       COALESCE(SUM(CASE WHEN DATE(paid_at) = CURRENT_DATE THEN amount ELSE 0 END), 0) AS collected_today,
       COALESCE(SUM(CASE
         WHEN YEAR(paid_at) = YEAR(CURRENT_DATE)
          AND MONTH(paid_at) = MONTH(CURRENT_DATE)
         THEN amount ELSE 0 END), 0) AS collected_this_month
     FROM debt_payments
     WHERE branch_id = ?`,
    [branchId]
  );

  const summary = accounts.reduce(
    (result, account) => {
      result.customer_count += 1;
      if (account.outstanding_balance > 0) result.customers_owing += 1;
      if (account.overdue_count > 0) result.overdue_customers += 1;
      result.debt_record_count += account.debt_count;
      result.active_debt_count += account.active_debt_count;
      result.total_owed += account.total_owed;
      result.total_paid += account.total_paid;
      result.outstanding_balance += account.outstanding_balance;
      return result;
    },
    {
      customer_count: 0,
      customers_owing: 0,
      overdue_customers: 0,
      debt_record_count: 0,
      active_debt_count: 0,
      total_owed: 0,
      total_paid: 0,
      outstanding_balance: 0,
      collected_today: roundMoney(collectionRows[0]?.collected_today),
      collected_this_month: roundMoney(collectionRows[0]?.collected_this_month),
    }
  );

  summary.total_owed = roundMoney(summary.total_owed);
  summary.total_paid = roundMoney(summary.total_paid);
  summary.outstanding_balance = roundMoney(summary.outstanding_balance);

  return { accounts, summary };
}


module.exports={loadDebtDeskAccounts};
