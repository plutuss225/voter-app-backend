import { pool } from './db.js';

async function ensureColumnExists(tableName, columnName, definitionSql) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );

  if (rows.length === 0) {
    await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definitionSql}`);
  }
}

async function ensureIndexExists(tableName, indexName, indexSql) {
  const [rows] = await pool.query(
    `SELECT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [tableName, indexName]
  );

  if (rows.length === 0) {
    await pool.query(`ALTER TABLE ${tableName} ADD ${indexSql}`);
  }
}

async function dropColumnIfExists(tableName, columnName) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );

  if (rows.length > 0) {
    await pool.query(`ALTER TABLE ${tableName} DROP COLUMN ${columnName}`);
  }
}

/**
 * Ensures required application tables and columns exist in the database.
 */
export async function initDatabaseSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS parties (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      short_name VARCHAR(30) NULL,
      symbol VARCHAR(100) NULL,
      city VARCHAR(100) NOT NULL,
      state VARCHAR(100) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NULL,
      name VARCHAR(120) NOT NULL DEFAULT 'Admin',
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(50) NOT NULL DEFAULT 'admin',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      token_version INT UNSIGNED NOT NULL DEFAULT 1,
      last_login_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_admins_party_id (party_id),
      CONSTRAINT fk_admins_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumnExists('admins', 'party_id', 'INT UNSIGNED NULL AFTER id');
  await ensureColumnExists('admins', 'token_version', 'INT UNSIGNED NOT NULL DEFAULT 1 AFTER is_active');
  await ensureIndexExists('admins', 'idx_admins_party_id', 'INDEX idx_admins_party_id (party_id)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wards (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NOT NULL,
      ward_no VARCHAR(30) NOT NULL,
      ward_name VARCHAR(150) NOT NULL,
      polling_booth VARCHAR(150) NOT NULL,
      constituency VARCHAR(120) NOT NULL,
      city VARCHAR(100) NOT NULL,
      state VARCHAR(100) NOT NULL,
      pincode VARCHAR(10) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_party_ward (party_id, ward_no),
      INDEX idx_wards_party_id (party_id),
      CONSTRAINT fk_wards_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS booths (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NOT NULL,
      ward_id INT UNSIGNED NOT NULL,
      booth_code VARCHAR(32) NOT NULL,
      booth_number VARCHAR(20) NOT NULL,
      name VARCHAR(150) NOT NULL,
      address VARCHAR(255) NULL,
      city VARCHAR(100) NOT NULL,
      state VARCHAR(100) NOT NULL,
      pincode VARCHAR(10) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_party_booth_code (party_id, booth_code),
      INDEX idx_booths_party_id (party_id),
      INDEX idx_booths_ward_id (ward_id),
      CONSTRAINT fk_booths_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_booths_ward
        FOREIGN KEY (ward_id) REFERENCES wards(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS families (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NULL,
      ward_id INT UNSIGNED NULL,
      booth_id INT UNSIGNED NULL,
      family_code VARCHAR(32) NOT NULL UNIQUE,
      head_name VARCHAR(120) NOT NULL,
      house_no VARCHAR(50) NOT NULL,
      address_line VARCHAR(255) NOT NULL,
      ward_no VARCHAR(30) NOT NULL,
      polling_booth VARCHAR(150) NOT NULL,
      constituency VARCHAR(120) NOT NULL,
      city VARCHAR(100) NOT NULL,
      state VARCHAR(100) NOT NULL,
      pincode VARCHAR(10) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_families_party_id (party_id),
      INDEX idx_families_ward_id (ward_id),
      INDEX idx_families_booth_id (booth_id),
      CONSTRAINT fk_families_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_families_ward
        FOREIGN KEY (ward_id) REFERENCES wards(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_families_booth
        FOREIGN KEY (booth_id) REFERENCES booths(id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumnExists('families', 'party_id', 'INT UNSIGNED NULL AFTER id');
  await ensureColumnExists('families', 'ward_id', 'INT UNSIGNED NULL AFTER party_id');
  await ensureColumnExists('families', 'booth_id', 'INT UNSIGNED NULL AFTER ward_id');
  await ensureIndexExists('families', 'idx_families_party_id', 'INDEX idx_families_party_id (party_id)');
  await ensureIndexExists('families', 'idx_families_ward_id', 'INDEX idx_families_ward_id (ward_id)');
  await ensureIndexExists('families', 'idx_families_booth_id', 'INDEX idx_families_booth_id (booth_id)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS field_executives (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NOT NULL,
      name VARCHAR(120) NOT NULL,
      phone VARCHAR(20) NOT NULL UNIQUE,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      token_version INT UNSIGNED NOT NULL DEFAULT 1,
      last_login_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_field_executives_party_id (party_id),
      CONSTRAINT fk_field_executives_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumnExists(
    'field_executives',
    'token_version',
    'INT UNSIGNED NOT NULL DEFAULT 1 AFTER is_active'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS voters (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NULL,
      ward_id INT UNSIGNED NULL,
      area VARCHAR(150) NULL,
      family_id INT UNSIGNED NOT NULL,
      epic_number VARCHAR(20) NOT NULL UNIQUE,
      full_name VARCHAR(150) NOT NULL,
      relation_type ENUM('Father', 'Mother', 'Husband', 'Wife', 'Other') NOT NULL DEFAULT 'Father',
      relative_name VARCHAR(150) NOT NULL,
      relationship_to_head VARCHAR(60) NOT NULL,
      gender ENUM('Male', 'Female', 'Other') NOT NULL,
      age TINYINT UNSIGNED NOT NULL,
      date_of_birth DATE NOT NULL,
      mobile VARCHAR(15) NULL,
      part_number VARCHAR(20) NOT NULL,
      serial_number INT UNSIGNED NOT NULL,
      color_code VARCHAR(30) NULL DEFAULT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'pending',
      is_visited TINYINT(1) NOT NULL DEFAULT 0,
      is_vip TINYINT(1) NOT NULL DEFAULT 0,
      voter_condition VARCHAR(20) NULL DEFAULT NULL,
      visited_by_executive_id INT UNSIGNED NULL,
      visited_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_voters_party_id (party_id),
      INDEX idx_voters_ward_id (ward_id),
      INDEX idx_voters_family_id (family_id),
      INDEX idx_voters_full_name (full_name),
      INDEX idx_voters_color_code (color_code),
      INDEX idx_voters_is_vip (is_vip),
      INDEX idx_voters_visited_by_executive_id (visited_by_executive_id),
      CONSTRAINT fk_voters_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_voters_ward
        FOREIGN KEY (ward_id) REFERENCES wards(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_voters_family
        FOREIGN KEY (family_id) REFERENCES families(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_voters_visited_by_executive
        FOREIGN KEY (visited_by_executive_id) REFERENCES field_executives(id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumnExists('voters', 'party_id', 'INT UNSIGNED NULL AFTER id');
  await ensureColumnExists('voters', 'ward_id', 'INT UNSIGNED NULL AFTER party_id');
  await ensureColumnExists('voters', 'area', 'VARCHAR(150) NULL AFTER ward_id');
  await ensureIndexExists('voters', 'idx_voters_area', 'INDEX idx_voters_area (area)');
  await ensureColumnExists(
    'voters',
    'color_code',
    'VARCHAR(30) NULL DEFAULT NULL AFTER serial_number'
  );
  await ensureColumnExists(
    'voters',
    'status',
    "VARCHAR(50) NOT NULL DEFAULT 'pending' AFTER color_code"
  );
  await ensureColumnExists(
    'voters',
    'is_visited',
    'TINYINT(1) NOT NULL DEFAULT 0 AFTER status'
  );
  await ensureColumnExists(
    'voters',
    'is_vip',
    'TINYINT(1) NOT NULL DEFAULT 0 AFTER is_visited'
  );
  await ensureColumnExists(
    'voters',
    'voter_condition',
    'VARCHAR(20) NULL DEFAULT NULL AFTER is_vip'
  );
  await dropColumnIfExists('voters', 'has_voted');
  await ensureColumnExists(
    'voters',
    'visited_by_executive_id',
    'INT UNSIGNED NULL AFTER is_visited'
  );
  await ensureColumnExists(
    'voters',
    'visited_at',
    'DATETIME NULL AFTER visited_by_executive_id'
  );
  await pool.query('ALTER TABLE voters MODIFY COLUMN color_code VARCHAR(30) NULL DEFAULT NULL');
  await pool.query("ALTER TABLE voters MODIFY COLUMN status VARCHAR(50) NOT NULL DEFAULT 'pending'");
  await ensureIndexExists('voters', 'idx_voters_party_id', 'INDEX idx_voters_party_id (party_id)');
  await ensureIndexExists('voters', 'idx_voters_is_vip', 'INDEX idx_voters_is_vip (is_vip)');
  await ensureIndexExists('voters', 'idx_voters_ward_id', 'INDEX idx_voters_ward_id (ward_id)');
  await ensureIndexExists('voters', 'idx_voters_color_code', 'INDEX idx_voters_color_code (color_code)');
  await ensureIndexExists(
    'voters',
    'idx_voters_visited_by_executive_id',
    'INDEX idx_voters_visited_by_executive_id (visited_by_executive_id)'
  );
  await ensureIndexExists(
    'voters',
    'idx_voters_party_ward_id',
    'INDEX idx_voters_party_ward_id (party_id, ward_id, id)'
  );
  await ensureIndexExists(
    'voters',
    'ft_voters_search',
    'FULLTEXT INDEX ft_voters_search (epic_number, full_name, relative_name, mobile, area)'
  );
  await ensureIndexExists(
    'families',
    'ft_families_search',
    'FULLTEXT INDEX ft_families_search (family_code, head_name, address_line, polling_booth)'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NULL,
      created_by_admin_id INT UNSIGNED NULL,
      event_name VARCHAR(200) NOT NULL,
      place VARCHAR(200) NOT NULL,
      location VARCHAR(255) NOT NULL,
      event_date DATETIME NULL,
      description TEXT NULL,
      image_data LONGBLOB NULL,
      image_mime_type VARCHAR(100) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_events_party_id (party_id),
      CONSTRAINT fk_events_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_events_admin
        FOREIGN KEY (created_by_admin_id) REFERENCES admins(id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumnExists('events', 'image_data', 'LONGBLOB NULL AFTER description');
  await ensureColumnExists('events', 'image_mime_type', 'VARCHAR(100) NULL AFTER image_data');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_visits (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      event_id INT UNSIGNED NOT NULL,
      voter_id INT UNSIGNED NOT NULL,
      visited_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_event_voter_visit (event_id, voter_id),
      INDEX idx_event_visits_voter_id (voter_id),
      CONSTRAINT fk_event_visits_event
        FOREIGN KEY (event_id) REFERENCES events(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_event_visits_voter
        FOREIGN KEY (voter_id) REFERENCES voters(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS voter_mismatch_records (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      party_id INT UNSIGNED NULL,
      voter_id INT UNSIGNED NOT NULL,
      executive_id INT UNSIGNED NULL,
      mobile_no VARCHAR(20) NULL,
      whatsapp_no VARCHAR(20) NULL,
      position VARCHAR(120) NULL,
      new_address VARCHAR(255) NULL,
      society VARCHAR(150) NULL,
      flat_no VARCHAR(50) NULL,
      email VARCHAR(255) NULL,
      dob DATE NULL,
      more_info_1 VARCHAR(255) NULL,
      more_info_2 VARCHAR(255) NULL,
      more_info_3 VARCHAR(255) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_mismatch_voter_id (voter_id),
      INDEX idx_mismatch_party_id (party_id),
      CONSTRAINT fk_mismatch_voter
        FOREIGN KEY (voter_id) REFERENCES voters(id)
        ON DELETE CASCADE,
      CONSTRAINT fk_mismatch_executive
        FOREIGN KEY (executive_id) REFERENCES field_executives(id)
        ON DELETE SET NULL,
      CONSTRAINT fk_mismatch_party
        FOREIGN KEY (party_id) REFERENCES parties(id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}
