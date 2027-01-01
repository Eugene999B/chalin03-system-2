"use strict";
// Additive schema shared by local setup and the controlled production predeploy.
// Legacy sessions keep their original creator; no grants are backfilled.
const SCHEMA=Object.freeze([
  [
      "CREATE TABLE IF NOT EXISTS spare_parts_blind_counts (",
      "id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,",
      "branch_id INT NOT NULL,",
      "title VARCHAR(150) NOT NULL,",
      "status ENUM('draft','submitted','reviewed') NOT NULL DEFAULT 'draft',",
      "created_by INT NOT NULL,submitted_by INT NULL,reviewed_by INT NULL,",
      "review_notes VARCHAR(2000) NULL,",
      "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,",
      "submitted_at DATETIME NULL,reviewed_at DATETIME NULL,",
      "INDEX idx_blind_branch (branch_id,created_at),",
      "INDEX idx_blind_status (branch_id,status)",
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
  ].join(" "),
  [
      "CREATE TABLE IF NOT EXISTS spare_parts_blind_count_items (",
      "count_id BIGINT UNSIGNED NOT NULL,product_id INT NOT NULL,",
      "product_name VARCHAR(250) NOT NULL,product_size VARCHAR(160) NULL,",
      "category VARCHAR(160) NULL,barcode VARCHAR(160) NULL,",
      "expected_qty INT NOT NULL,unit_cost DECIMAL(14,2) NOT NULL,",
      "unit_price DECIMAL(14,2) NOT NULL,",
      "counted_qty INT NULL,system_qty_at_submit INT NULL,",
      "remarks VARCHAR(600) NULL,counted_by INT NULL,counted_at DATETIME NULL,",
      "PRIMARY KEY (count_id,product_id),",
      "INDEX idx_blind_products (product_id)",
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
  ].join(" "),
  [
      "CREATE TABLE IF NOT EXISTS spare_parts_blind_count_shares (",
      "id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,",
      "count_id BIGINT UNSIGNED NOT NULL,viewer_id INT NOT NULL,",
      "granted_by INT NOT NULL,granted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,",
      "revoked_by INT NULL,revoked_at DATETIME NULL,",
      "INDEX idx_blind_share_viewer (viewer_id,count_id,revoked_at),",
      "INDEX idx_blind_share_count (count_id,viewer_id,revoked_at),",
      "CONSTRAINT fk_blind_share_count FOREIGN KEY (count_id) REFERENCES spare_parts_blind_counts(id) ON DELETE CASCADE",
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
  ].join(" "),
  `CREATE TABLE IF NOT EXISTS spare_parts_blind_count_context (
     count_id BIGINT UNSIGNED NOT NULL PRIMARY KEY, stock_date DATE NOT NULL,
     source_kind ENUM('historical_import') NOT NULL,
     fingerprint CHAR(64) NOT NULL UNIQUE, later_products_json JSON NULL,
     CONSTRAINT fk_blind_context_count FOREIGN KEY (count_id) REFERENCES spare_parts_blind_counts(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS spare_parts_blind_count_evidence (
     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, count_id BIGINT UNSIGNED NOT NULL,
     product_id INT NULL,name VARCHAR(250) NOT NULL,size VARCHAR(160) NOT NULL,category VARCHAR(160) NOT NULL,
     source VARCHAR(200) NOT NULL,page INT NOT NULL,evidence_position INT NOT NULL,
     status VARCHAR(32) NOT NULL,printed_qty INT NULL,counted_qty INT NULL,notes VARCHAR(600) NOT NULL,
     INDEX idx_blind_evidence (count_id,product_id),
     CONSTRAINT fk_blind_evidence_count FOREIGN KEY (count_id) REFERENCES spare_parts_blind_counts(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
]);
const TABLES=Object.freeze(["spare_parts_blind_counts","spare_parts_blind_count_items","spare_parts_blind_count_shares","spare_parts_blind_count_context","spare_parts_blind_count_evidence"]);
module.exports={SCHEMA,TABLES};

