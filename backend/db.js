const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

let Pool = null;
try {
  ({ Pool } = require('pg')); // eslint-disable-line global-require
} catch (err) {
  Pool = null;
}

const isVercel = process.env.VERCEL === '1';
const usePostgres = Boolean(process.env.DATABASE_URL);
const dataDir = isVercel ? '/tmp' : path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const DB_FILE = path.join(dataDir, 'db.json');
const seedFile = path.join(__dirname, 'data', 'db.json');

function getSeedSnapshot() {
  try {
    return normalizeData(require('./data/db.json'));
  } catch (error) {
    return createDefaultData();
  }
}

if (!usePostgres && isVercel && !fs.existsSync(DB_FILE) && fs.existsSync(seedFile)) {
  fs.copyFileSync(seedFile, DB_FILE);
}

const createDefaultData = () => ({
  users: [],
  assets: [],
  work_orders: [],
  tenant_requests: [],
  revenue_entries: [],
  contacts: []
});

const ensureArray = (value) => (Array.isArray(value) ? value : []);

function normalizeData(input = {}) {
  const data = {
    ...createDefaultData(),
    ...input
  };

  data.users = ensureArray(data.users);
  data.assets = ensureArray(data.assets);
  data.work_orders = ensureArray(data.work_orders);
  data.tenant_requests = ensureArray(data.tenant_requests);
  data.revenue_entries = ensureArray(data.revenue_entries);
  data.contacts = ensureArray(data.contacts);

  return data;
}

function applyDefaultUsers(data) {
  const now = new Date().toISOString();
  const hash = (value) => bcrypt.hashSync(value, 10);
  const users = data.users || [];
  let changed = false;

  const ensureUser = (name, email, password, role) => {
    if (!users.some((user) => String(user.email).toLowerCase() === email.toLowerCase())) {
      const nextId = users.length ? Math.max(...users.map((user) => Number(user.id) || 0)) + 1 : 1;
      users.push({
        id: nextId,
        name,
        email,
        password: hash(password),
        role,
        created_at: now
      });
      changed = true;
    }
  };

  ensureUser('Super Admin', 'superadmin@example.com', 'superpass', 'super-admin');
  ensureUser('Admin User', 'admin@example.com', 'adminpass', 'admin');
  ensureUser('Manager User', 'manager@example.com', 'managerpass', 'manager');
  ensureUser('Tech One', 'tech1@example.com', 'techpass1', 'technician');
  ensureUser('Tech Two', 'tech2@example.com', 'techpass2', 'technician');
  ensureUser('Tech Three', 'tech3@example.com', 'techpass3', 'technician');

  data.users = users;
  return changed;
}

async function readJsonSnapshot() {
  try {
    const raw = await fs.promises.readFile(DB_FILE, 'utf8');
    return normalizeData(raw ? JSON.parse(raw) : createDefaultData());
  } catch (err) {
    if (err.code === 'ENOENT') {
      return getSeedSnapshot();
    }
    throw err;
  }
}

const postgresColumns = {
  users: ['id', 'name', 'email', 'password', 'role', 'created_at', 'updated_at', 'phone', 'department', 'bio'],
  assets: ['id', 'name', 'type', 'location', 'purchase_date', 'warranty_end', 'status', 'created_at', 'updated_at'],
  work_orders: ['id', 'title', 'description', 'priority', 'status', 'assigned_to', 'remarks', 'completion_details', 'created_by', 'created_at', 'updated_at', 'completed_at'],
  tenant_requests: ['id', 'tenant_name', 'tenant_email', 'subject', 'description', 'status', 'created_at', 'updated_at'],
  revenue_entries: ['id', 'period', 'amount', 'description', 'source', 'category', 'notes', 'created_at', 'updated_at'],
  contacts: ['id', 'name', 'email', 'phone', 'subject', 'message', 'status', 'created_at', 'updated_at']
};

function toSqlValue(value) {
  return value === undefined ? null : value;
}

function getPool() {
  if (!Pool) {
    throw new Error('pg is not installed. Run `npm install` in backend/ to enable DATABASE_URL support.');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;

  const shouldUseSsl = /sslmode=require/i.test(connectionString) || process.env.PGSSLMODE === 'require' || process.env.NODE_ENV === 'production' || isVercel;
  return new Pool({
    connectionString,
    ssl: shouldUseSsl ? { rejectUnauthorized: false } : false,
    max: 5,
    idleTimeoutMillis: 10000
  });
}

const pool = usePostgres ? getPool() : null;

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
    source TEXT,
    category TEXT,
    notes TEXT,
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

  CREATE INDEX IF NOT EXISTS idx_work_orders_assigned_to ON work_orders (assigned_to);
  CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders (status);
  CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);
`;

async function ensurePostgresSchema() {
  if (!pool) return;
  await pool.query(createTableSql);
}

async function readPostgresSnapshot() {
  const snapshot = createDefaultData();
  for (const table of Object.keys(snapshot)) {
    const result = await pool.query(`SELECT * FROM ${table} ORDER BY id ASC`);
    snapshot[table] = result.rows;
  }
  return normalizeData(snapshot);
}

async function writePostgresSnapshot(data) {
  const snapshot = normalizeData(data);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    for (const table of ['contacts', 'revenue_entries', 'tenant_requests', 'work_orders', 'assets', 'users']) {
      await client.query(`DELETE FROM ${table}`);
    }

    for (const [table, columns] of Object.entries(postgresColumns)) {
      const rows = snapshot[table] || [];
      for (const row of rows) {
        const values = columns.map((column) => toSqlValue(row[column]));
        const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
        await client.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`, values);
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const db = {
  data: createDefaultData(),
  async read() {
    if (!usePostgres) {
      try {
        this.data = await readJsonSnapshot();
      } catch (err) {
        if (err.code === 'ENOENT') {
          this.data = createDefaultData();
          await this.write();
        } else {
          throw err;
        }
      }
      return;
    }

    await initPromise;
    this.data = await readPostgresSnapshot();
  },
  async write() {
    if (!usePostgres) {
      await fs.promises.writeFile(DB_FILE, JSON.stringify(this.data, null, 2));
      return;
    }

    await initPromise;
    await writePostgresSnapshot(this.data);
  }
};

async function initLocalJson() {
  const snapshot = isVercel ? getSeedSnapshot() : await readJsonSnapshot();
  let changed = isVercel || !fs.existsSync(DB_FILE);
  changed = applyDefaultUsers(snapshot) || changed;
  db.data = snapshot;

  if (changed) {
    await db.write();
  }
}

async function initPostgres() {
  if (!pool) return;
  await ensurePostgresSchema();

  const snapshot = getSeedSnapshot();
  let seedNeeded = false;

  for (const table of Object.keys(snapshot)) {
    const result = await pool.query(`SELECT COUNT(*)::int AS count FROM ${table}`);
    const count = Number(result.rows?.[0]?.count || 0);
    if (count === 0) {
      seedNeeded = true;
      break;
    }
  }

  if (!seedNeeded) {
    db.data = await readPostgresSnapshot();
    return;
  }

  applyDefaultUsers(snapshot);
  db.data = snapshot;
  await writePostgresSnapshot(snapshot);
}

async function init() {
  if (usePostgres) {
    await initPostgres();
  } else {
    await initLocalJson();
  }
}

const initPromise = init().catch((err) => {
  console.error('DB init error', err);
  throw err;
});

module.exports = db;
