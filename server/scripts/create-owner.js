require('dotenv').config();

const bcrypt = require('bcryptjs');
const { pool } = require('../src/pool');

async function main() {
  const { ADMIN_NAME, ADMIN_PHONE, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_NAME || !ADMIN_PHONE || !ADMIN_PASSWORD) {
    throw new Error('Set ADMIN_NAME, ADMIN_PHONE and ADMIN_PASSWORD in the private server environment first.');
  }
  if (!/^\\+?[0-9]{10,15}$/.test(ADMIN_PHONE)) throw new Error('ADMIN_PHONE format is invalid.');
  if (ADMIN_PASSWORD.length < 12) throw new Error('ADMIN_PASSWORD must contain at least 12 characters.');
  const count = await pool.query("SELECT COUNT(*)::int AS count FROM admins");
  if (count.rows[0].count > 0) throw new Error('An admin already exists. This one-time owner setup is disabled.');
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  await pool.query(
    "INSERT INTO admins (full_name, phone, password_hash, role) VALUES ($1,$2,$3,'owner')",
    [ADMIN_NAME.trim(), ADMIN_PHONE, hash]
  );
  process.stdout.write('Initial owner account created. Remove the ADMIN_* variables from the environment now.\\n');
}

main().catch(error => {
  process.stderr.write(error.message + '\\n');
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
