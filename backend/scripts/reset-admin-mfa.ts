// Break-glass: clear an admin's two-factor sign-in when no other super admin can do it from the
// Admins page (e.g. the only super admin lost their phone). Run on the server, with DATABASE_URL set:
//   npx ts-node scripts/reset-admin-mfa.ts --email jane@gobuyme.shop
// At their next sign-in they set 2FA up again, which needs their password and a code sent to their email.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const i = process.argv.indexOf('--email');
  const email = i !== -1 ? process.argv[i + 1]?.trim().toLowerCase() : undefined;
  if (!email) throw new Error('Usage: npx ts-node scripts/reset-admin-mfa.ts --email <address>');

  const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
  if (!user) throw new Error(`No account with email ${email}`);

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null, refreshToken: null } }),
    prisma.auditLog.create({
      data: { userId: user.id, action: 'MFA_RESET', entity: 'User', entityId: user.id, meta: { via: 'cli' } },
    }),
  ]);
  console.log(`Two-factor sign-in reset for ${user.email} (${user.role}). They will set it up again at next sign-in.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
