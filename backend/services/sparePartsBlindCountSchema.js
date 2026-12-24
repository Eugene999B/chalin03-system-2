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
      "CREATE TABLE IF NOT EXISTS spare_parts_blind_count_entry_basis (",
      "count_id BIGINT UNSIGNED NOT NULL,product_id INT NOT NULL,",
      "system_qty_at_save INT NOT NULL,captured_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),",
      "PRIMARY KEY (count_id,product_id),",
      "CONSTRAINT fk_blind_entry_basis_item FOREIGN KEY (count_id,product_id) REFERENCES spare_parts_blind_count_items(count_id,product_id) ON DELETE CASCADE",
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
]);
const TABLES=Object.freeze(["spare_parts_blind_counts","spare_parts_blind_count_items","spare_parts_blind_count_entry_basis","spare_parts_blind_count_shares"]);
module.exports={SCHEMA,TABLES};
