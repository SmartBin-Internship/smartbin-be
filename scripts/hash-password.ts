import * as bcrypt from 'bcrypt';

async function main() {
  const password = process.argv[2] ?? process.env.PASSWORD;

  if (!password) {
    throw new Error('Provide a password as the first argument or set PASSWORD');
  }

  const saltRounds = Number(process.env.SALT_ROUNDS ?? 10);
  const hash = await bcrypt.hash(password, saltRounds);

  console.log('Hash:', hash);
}

main().catch((err) => {
  console.error('Error hashing password:', err.message);
  process.exit(1);
});
