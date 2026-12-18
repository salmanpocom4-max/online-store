require('dotenv').config();

const bcrypt = require('bcryptjs');
const { pool } = require('../src/pool');

async function main() {
  const name = typeof process.env.ADMIN_NAME === 'string' ? process.env.ADMIN_NAME.trim() : '';
  const phone = typeof process.env.ADMIN_PHONE === 'string' ? process.env.ADMIN_PHONE.trim() : '';
  const password = typeof process.env.ADMIN_PASSWORD === 'string' ? process.env.ADMIN_PASSWORD : '';

  if (!name || !phone || !password) {
    throw new Error('Set ADMIN_NAME, ADMIN_PHONE and ADMIN_PASSWORD in the private server environment first.');
  }
  if (name.length > 160) throw new Error('ADMIN_NAME must be at most 160 characters.');
  if (!/^\\+?[0-9]{10,15}$/.test(phone)) throw new Error('ADMIN_PHONE format is invalid.');
  if (password.length < 12 || password.length > 200) {
    throw new Error('ADMIN_PASSWORD must contain between 12 and 200 characters.');
  }

  const hash = await bcrypt.hash(password, 12);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize first-owner setup so two simultaneous runs cannot both pass the empty-table check.
    await client.query('SELECT pg_advisory_xact_lock(741852963)');
    const count = await client.query('SELECT COUNT(*)::int AS count FROM admins');
    if (count.rows[0].count > 0) {
      throw new Error('An admin already exists. This one-time owner setup is disabled.');
    }
    await client.query(
      "INSERT INTO admins (full_name, phone, password_hash, role) VALUES ($1,$2,$3,'owner')",
      [name, phone, hash]
    );
    await client.query('COMMIT');
    process.stdout.write('Initial owner account created. Remove the ADMIN_* variables from the environment now.\\n');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

main().catch(error => {
  process.stderr.write(error.message + '\\n');
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
