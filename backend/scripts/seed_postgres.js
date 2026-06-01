const fs = require('fs');
const path = require('path');

try {
  require('dotenv').config();
} catch (error) {
  // dotenv is already a runtime dependency, but keep the script robust if it is unavailable.
}

const { Pool } = require('pg');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'db.json');

const columnsByTable = {
  users: ['id', 'name', 'email', 'password', 'role', 'created_at', 'updated_at', 'phone', 'department', 'bio'],
  assets: ['id', 'name', 'type', 'location', 'purchase_date', 'warranty_end', 'status', 'created_at', 'updated_at'],
  work_orders: ['id', 'title', 'description', 'priority', 'status', 'assigned_to', 'remarks', 'completion_details', 'created_by', 'created_at', 'updated_at', 'completed_at'],
  tenant_requests: ['id', 'tenant_name', 'tenant_email', 'subject', 'description', 'status', 'created_at', 'updated_at'],
  revenue_entries: ['id', 'period', 'amount', 'description', 'notes', 'created_at', 'updated_at', 'source', 'category'],
  contacts: ['id', 'name', 'email', 'phone', 'subject', 'message', 'status', 'created_at', 'updated_at']
};

const createTableSql = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TEXT,
    updated_at TEXT,
    phone TEXT,
    department TEXT,
    bio TEXT
  );

  CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT,
    location TEXT,
    purchase_date TEXT,
    warranty_end TEXT,
    status TEXT,
    created_at TEXT,
    updated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS work_orders (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    priority TEXT,
    status TEXT,
    assigned_to INTEGER,
    remarks TEXT,
    completion_details TEXT,
    created_by INTEGER,
    created_at TEXT,
    updated_at TEXT,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS tenant_requests (
    id INTEGER PRIMARY KEY,
    tenant_name TEXT,
    tenant_email TEXT,
    subject TEXT,
    description TEXT,
    status TEXT,
    created_at TEXT,
    updated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS revenue_entries (
    id INTEGER PRIMARY KEY,
    period TEXT,
    amount NUMERIC,
    description TEXT,
    notes TEXT,
    source TEXT,
    category TEXT,
    created_at TEXT,
    updated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY,
    name TEXT,
    email TEXT,
    phone TEXT,
    subject TEXT,
    message TEXT,
    status TEXT,
    created_at TEXT,
    updated_at TEXT
  );
`;

function readSeedData() {
  if (!fs.existsSync(SRC)) {
    throw new Error(`Seed file not found: ${SRC}`);
  }

  const payload = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  return {
    users: Array.isArray(payload.users) ? payload.users : [],
    assets: Array.isArray(payload.assets) ? payload.assets : [],
    work_orders: Array.isArray(payload.work_orders) ? payload.work_orders : [],
    tenant_requests: Array.isArray(payload.tenant_requests) ? payload.tenant_requests : [],
    revenue_entries: Array.isArray(payload.revenue_entries) ? payload.revenue_entries : [],
    contacts: Array.isArray(payload.contacts) ? payload.contacts : []
  };
}

function buildValues(row, columns) {
  return columns.map((column) => (row[column] === undefined ? null : row[column]));
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to seed Postgres.');
  }

  const pool = new Pool({
    connectionString,
    ssl: /sslmode=require/i.test(connectionString) || process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });

  const seed = readSeedData();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(createTableSql);

    for (const table of ['contacts', 'revenue_entries', 'tenant_requests', 'work_orders', 'assets', 'users']) {
      await client.query(`DELETE FROM ${table}`);
    }

    for (const [table, rows] of Object.entries(seed)) {
      const columns = columnsByTable[table];
      if (!columns) continue;

      for (const row of rows) {
        const values = buildValues(row, columns);
        const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
        await client.query(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
          values
        );
      }
    }

    await client.query('COMMIT');
    console.log('Seeded Postgres from', SRC);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});