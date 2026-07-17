import * as bcrypt from 'bcrypt';
async function main() {
  const password = 'admin123';
  const hash = await bcrypt.hash(password, 10);
  console.log('Hash:', hash);
}
main().catch((err) => {
  console.error('Error hashing password:', err);
});
