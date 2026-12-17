/**
 * Database bootstrap.
 *
 * Creates the SQLite database by executing THE ORIGINAL MySQL ERD script
 * (server/db/schema/prepaid_telecom_mysql.sql - the approved T1-T18 model)
 * through the MySQL->SQLite translation layer, then adds the small set of
 * auxiliary application tables (auth accounts, checkout metadata, customer
 * ticket replies, audit log, idempotency keys) and demo login accounts.
 *
 * Run: npm run db:init
 */
import fs from 'node:fs';
import path from 'node:path';
import argon2 from 'argon2';
import { execScript, getDb, resetDatabaseFile, closeDb } from '../db/sqlite.js';

const SCHEMA_FILE = path.resolve(process.cwd(), 'server/db/schema/prepaid_telecom_mysql.sql');
const DB_PATH = path.resolve(process.cwd(), process.env.DATABASE_PATH ?? 'server/db/nile.db');

const SCHEMA_VERSION_TABLE = `
CREATE TABLE IF NOT EXISTS APP_SCHEMA_VERSION (
  ID INTEGER PRIMARY KEY CHECK (ID = 1),
  Version INTEGER NOT NULL,
  Source_Script TEXT NOT NULL,
  Initialized_At TEXT NOT NULL
);
`;

const AUX_TABLES = `
CREATE TABLE IF NOT EXISTS APP_ACCOUNTS (
  Account_ID           INTEGER PRIMARY KEY AUTOINCREMENT,
  Account_Type         TEXT NOT NULL CHECK (Account_Type IN ('CUSTOMER', 'EMPLOYEE')),
  Customer_ID          INTEGER NULL REFERENCES CUSTOMERS (Customer_ID) ON DELETE CASCADE,
  Employee_ID          INTEGER NULL REFERENCES EMPLOYEES (Employee_ID) ON DELETE CASCADE,
  Email                TEXT NOT NULL UNIQUE,
  Password_Hash        TEXT NOT NULL,
  Failed_Login_Attempts INTEGER NOT NULL DEFAULT 0,
  Locked_Until         TEXT NULL,
  Sessions_Json        TEXT NOT NULL DEFAULT '[]',
  CHECK (
    (Account_Type = 'CUSTOMER' AND Customer_ID IS NOT NULL AND Employee_ID IS NULL)
    OR
    (Account_Type = 'EMPLOYEE' AND Employee_ID IS NOT NULL AND Customer_ID IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS APP_TRANSACTION_META (
  Transaction_ID        INTEGER PRIMARY KEY REFERENCES TRANSACTIONS (Transaction_ID) ON DELETE CASCADE,
  Reference_Code        TEXT NOT NULL UNIQUE,
  Customer_ID           INTEGER NOT NULL REFERENCES CUSTOMERS (Customer_ID),
  Description           TEXT NULL,
  Provider_Ref          TEXT NULL,
  Failure_Reason        TEXT NULL,
  Expires_At            TEXT NULL,
  Related_Transaction_ID INTEGER NULL REFERENCES TRANSACTIONS (Transaction_ID)
);

CREATE TABLE IF NOT EXISTS APP_TICKET_REPLIES (
  Reply_ID    INTEGER PRIMARY KEY AUTOINCREMENT,
  Ticket_ID   INTEGER NOT NULL REFERENCES SUPPORT_TICKETS (Ticket_ID) ON DELETE CASCADE,
  Customer_ID INTEGER NOT NULL REFERENCES CUSTOMERS (Customer_ID),
  Message     TEXT NOT NULL,
  Created_At  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS Audit_Logs (
  Audit_ID       INTEGER PRIMARY KEY AUTOINCREMENT,
  Actor_Type     TEXT NOT NULL CHECK (Actor_Type IN ('CUSTOMER', 'EMPLOYEE', 'SYSTEM')),
  Actor_ID       INTEGER NULL,
  Action         TEXT NOT NULL,
  Entity_Type    TEXT NOT NULL,
  Entity_ID      TEXT NULL,
  Before_Summary TEXT NULL,
  After_Summary  TEXT NULL,
  Ip_Address     TEXT NULL,
  Created_At     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON Audit_Logs (Actor_Type, Actor_ID);
CREATE INDEX IF NOT EXISTS idx_audit_action ON Audit_Logs (Action, Created_At);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON Audit_Logs (Entity_Type, Entity_ID);

CREATE TABLE IF NOT EXISTS Idempotency_Keys (
  ID            INTEGER PRIMARY KEY AUTOINCREMENT,
  Idempotency_Key TEXT NOT NULL,
  User_Scope    TEXT NOT NULL,
  Endpoint      TEXT NOT NULL,
  Request_Hash  TEXT NOT NULL,
  Status        TEXT NOT NULL DEFAULT 'Pending' CHECK (Status IN ('Pending', 'Completed', 'Failed')),
  Response_Code INTEGER NULL,
  Response_Body TEXT NULL,
  Created_At    TEXT NOT NULL,
  Expires_At    TEXT NOT NULL,
  UNIQUE (Idempotency_Key, User_Scope, Endpoint)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expiry ON Idempotency_Keys (Expires_At);
`;

function slugEmail(fullName: string, domain: string): string {
  const slug = fullName
    .toLowerCase()
    .replace(/['`]/g, '')
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
  return `${slug}@${domain}`;
}

async function seedAccounts(): Promise<void> {
  const db = getDb();
  const adminHash = await argon2.hash('NileAdmin@2026!', { type: argon2.argon2id });
  const agentHash = await argon2.hash('NileAgent@2026!', { type: argon2.argon2id });
  const customerHash = await argon2.hash('NileDemo@2026!', { type: argon2.argon2id });

  const insertAccount = db.prepare(`
    INSERT INTO APP_ACCOUNTS (Account_Type, Customer_ID, Employee_ID, Email, Password_Hash)
    VALUES (?, ?, ?, ?, ?)
  `);

  // Employees: Branch Manager -> ADMIN role account, others -> AGENT.
  const employees = db.prepare('SELECT Employee_ID, Full_Name, Job_Role, Employee_Status FROM EMPLOYEES ORDER BY Employee_ID').all() as Array<{
    Employee_ID: number;
    Full_Name: string;
    Job_Role: string;
    Employee_Status: string;
  }>;
  for (const emp of employees) {
    if (emp.Employee_Status === 'Terminated') continue;
    const isAdmin = emp.Job_Role === 'Branch Manager';
    const email = slugEmail(emp.Full_Name, 'niletelecom.eg');
    insertAccount.run('EMPLOYEE', null, emp.Employee_ID, email, isAdmin ? adminHash : agentHash);
  }

  // Customers: use the ERD Email column (skip customers without email).
  const customers = db.prepare('SELECT Customer_ID, Full_Name, Email FROM CUSTOMERS ORDER BY Customer_ID').all() as Array<{
    Customer_ID: number;
    Full_Name: string;
    Email: string | null;
  }>;
  for (const cus of customers) {
    if (!cus.Email) continue;
    insertAccount.run('CUSTOMER', cus.Customer_ID, null, cus.Email.toLowerCase(), customerHash);
  }
}

async function main(): Promise<void> {
  if (!fs.existsSync(SCHEMA_FILE)) {
    console.error(`MySQL schema script not found: ${SCHEMA_FILE}`);
    process.exit(1);
  }

  console.log('-> Resetting SQLite database file...');
  resetDatabaseFile();

  console.log(`-> Reading MySQL script: ${SCHEMA_FILE}`);
  const mysqlScript = fs.readFileSync(SCHEMA_FILE, 'utf8');

  console.log('-> Translating MySQL DDL/DML to SQLite and executing...');
  const result = execScript(mysqlScript + ';');
  for (const warning of result.warnings) {
    console.warn(`   [translation warning] ${warning}`);
  }
  console.log(`   Executed ${result.executed} statements from the original MySQL script.`);

  console.log('-> Creating auxiliary application tables...');
  execScript(SCHEMA_VERSION_TABLE + AUX_TABLES);

  console.log('-> Seeding demo authentication accounts...');
  await seedAccounts();

  const db = getDb();
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>
  ).map((t) => t.name);

  const counts: Record<string, number> = {};
  for (const table of tables) {
    counts[table] = (db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get() as { c: number }).c;
  }

  db.prepare(
    'INSERT INTO APP_SCHEMA_VERSION (ID, Version, Source_Script, Initialized_At) VALUES (1, 1, ?, ?)',
  ).run('prepaid_telecom_mysql.sql', new Date().toISOString().slice(0, 19).replace('T', ' '));

  console.log('\n=== Database ready:', DB_PATH, '===');
  for (const [table, count] of Object.entries(counts)) {
    console.log(`   ${table.padEnd(26)} ${count}`);
  }

  closeDb();
  console.log('\nDemo logins:');
  console.log('  ADMIN    hoda.abdel-rahman.fathy@niletelecom.eg / NileAdmin@2026!');
  console.log('  AGENT    mostafa.adel.kamal@niletelecom.eg      / NileAgent@2026!');
  console.log('  CUSTOMER ahmed.sabry@example.com                / NileDemo@2026!');
}

void main();
