import prisma from '../config/db';
import logger from '../utils/logger';
import { recordError } from '../utils/recordError';
import { PayoutStatus } from '@prisma/client';
import { notifyUser } from './notification.service';
import { initiateTransfer, getNgnBalance } from './paystack.service';
import { sendTelegramAlert } from './telegram.service';
import { groupEarningsByPayee, roundMoney } from './fleetPayout.rules';

const RIDER_NET_CUT = parseFloat(process.env.RIDER_NET_CUT || '0.85');
const RIDER_PLATFORM_CUT = parseFloat(process.env.RIDER_PLATFORM_CUT || '0.15');

export const calcRiderEarning = (deliveryFee: number) => ({
  grossAmount: deliveryFee,
  platformCut: Math.round(deliveryFee * RIDER_PLATFORM_CUT * 100) / 100,
  netAmount: Math.round(deliveryFee * RIDER_NET_CUT * 100) / 100,
});

/**
 * Warn before paying out when the Paystack balance can't cover what is owed. The same-day batch
 * runs before that day's card payments settle into the balance, so it relies on a buffer.
 * The batch still runs: transfers go out until the money runs short and the rest are marked FAILED.
 */
const checkBalanceCoversBatch = async (): Promise<void> => {
  try {
    const [riders, vendors, balance] = await Promise.all([
      prisma.earning.aggregate({ where: { payoutStatus: PayoutStatus.PENDING }, _sum: { netAmount: true } }),
      prisma.vendorPayout.aggregate({ where: { payoutStatus: PayoutStatus.PENDING }, _sum: { netAmount: true } }),
      getNgnBalance(),
    ]);
    const owed = (riders._sum.netAmount ?? 0) + (vendors._sum.netAmount ?? 0);
    logger.info(`Payout batch: owed ₦${owed.toLocaleString()}, Paystack balance ₦${balance.toLocaleString()}`);
    if (owed > balance) {
      const short = owed - balance;
      logger.warn(`Payout batch: balance short by ₦${short.toLocaleString()}`);
      void sendTelegramAlert(
        `⚠️ <b>Payout batch is short</b>
Owed to vendors, riders and fleets: ₦${owed.toLocaleString()}
Paystack balance: ₦${balance.toLocaleString()}
Short by: ₦${short.toLocaleString()}

Top up the Paystack balance; transfers that fail are marked FAILED in admin Payouts and can be re-run.`,
      );
    }
  } catch (err) {
    // A failed check must not stop people being paid.
    recordError('payout', 'Balance check before payout batch failed', err);
  }
};

export const runPayoutBatch = async (): Promise<void> => {
  logger.info('Payout batch started');
  await checkBalanceCoversBatch();

  try {
    // ── Rider earnings: one batch + one Paystack transfer per payee ────────────
    // An independent rider is paid into their own account. Earnings made while a
    // rider was in a fleet are paid into the company's account, all of that fleet's
    // in one transfer, and the company pays its riders on its own arrangements.
    const pendingEarnings = await prisma.earning.findMany({
      where: { payoutStatus: PayoutStatus.PENDING },
      include: {
        rider: {
          include: {
            payoutAccount: true,
            user: { select: { id: true, name: true } },
          },
        },
        company: {
          include: {
            payoutAccount: true,
            user: { select: { id: true } },
          },
        },
      },
    });

    for (const [, { payee, earnings }] of groupEarningsByPayee(pendingEarnings)) {
      const totalNet      = roundMoney(earnings.reduce((s, e) => s + e.netAmount, 0));
      const totalPlatform = roundMoney(earnings.reduce((s, e) => s + e.platformCut, 0));

      if (payee.kind === 'COMPANY') {
        const company = earnings[0].company!;
        if (!company.payoutAccount?.paystackRecipientCode) {
          recordError('payout', `Logistics company ${company.companyName} has no payout account — skipping`, undefined, { companyId: company.id });
          notifyUser(company.user.id, {
            title: 'Add a bank account to get paid',
            body:  `₦${totalNet.toLocaleString()} from your riders' deliveries is waiting. Add your company's bank account so it can be paid at the next 7 PM payout.`,
            type:  'payout',
            data:  { amount: totalNet },
          }).catch(() => {});
          continue;
        }

        const batch = await prisma.payoutBatch.create({
          data: {
            batchDate:            new Date(),
            totalRiderPayout:     totalNet,
            totalPlatformRevenue: totalPlatform,
            status:               PayoutStatus.PROCESSING,
            companyId:            company.id,
          },
        });

        await prisma.earning.updateMany({
          where: { id: { in: earnings.map(e => e.id) } },
          data:  { payoutStatus: PayoutStatus.PROCESSING, payoutBatchId: batch.id },
        });

        try {
          const { transferCode } = await initiateTransfer(
            company.payoutAccount.paystackRecipientCode,
            totalNet,
            `GoBuyMe Fleet Payout — ${company.companyName}`,
          );

          await prisma.payoutBatch.update({
            where: { id: batch.id },
            data:  { paystackBatchRef: transferCode },
          });

          logger.info(`Company ${company.companyName}: ₦${totalNet} for ${earnings.length} deliveries, transfer ${transferCode}`);

          notifyUser(company.user.id, {
            title: 'Fleet payout processing 💸',
            body:  `₦${totalNet.toLocaleString()} for ${earnings.length} ${earnings.length === 1 ? 'delivery' : 'deliveries'} by your riders is on its way to your bank account.`,
            type:  'payout',
            data:  { batchId: batch.id, amount: totalNet },
          }).catch(() => {});

          // Tell each rider where their money went, and how much of it was theirs.
          const perRider = new Map<string, { userId: string; total: number }>();
          for (const e of earnings) {
            const entry = perRider.get(e.riderId) ?? { userId: e.rider.user.id, total: 0 };
            entry.total += e.netAmount;
            perRider.set(e.riderId, entry);
          }
          for (const { userId, total } of perRider.values()) {
            notifyUser(userId, {
              role:  'RIDER',
              title: 'Earnings sent to your company',
              body:  `₦${roundMoney(total).toLocaleString()} from your deliveries was paid to ${company.companyName}. Your company pays you on its own arrangements.`,
              type:  'payout',
              data:  { batchId: batch.id, amount: roundMoney(total) },
            }).catch(() => {});
          }
        } catch (err) {
          recordError('payout', `Fleet payout transfer failed for ${company.companyName}`, err, { companyId: company.id, batchId: batch.id, amount: totalNet });
          await prisma.payoutBatch.update({
            where: { id: batch.id },
            data:  { status: PayoutStatus.FAILED, failureReason: 'Transfer initiation failed' },
          });
          await prisma.earning.updateMany({
            where: { payoutBatchId: batch.id },
            data:  { payoutStatus: PayoutStatus.FAILED },
          });
        }
        continue;
      }

      const riderId = payee.id;
      const { rider } = earnings[0];

      if (!rider.payoutAccount?.paystackRecipientCode) {
        recordError('payout', `Rider ${rider.user.name} has no payout account — skipping`, undefined, { riderId });
        continue;
      }

      const batch = await prisma.payoutBatch.create({
        data: {
          batchDate:            new Date(),
          totalRiderPayout:     totalNet,
          totalPlatformRevenue: totalPlatform,
          status:               PayoutStatus.PROCESSING,
        },
      });

      await prisma.earning.updateMany({
        where: { id: { in: earnings.map(e => e.id) } },
        data:  { payoutStatus: PayoutStatus.PROCESSING, payoutBatchId: batch.id },
      });

      try {
        const { transferCode } = await initiateTransfer(
          rider.payoutAccount.paystackRecipientCode,
          totalNet,
          `GoBuyMe Rider Payout — ${rider.user.name}`,
        );

        await prisma.payoutBatch.update({
          where: { id: batch.id },
          data:  { paystackBatchRef: transferCode },
        });

        logger.info(`Rider ${rider.user.name}: ₦${totalNet} transfer ${transferCode}`);

        notifyUser(rider.user.id, {
          role: 'RIDER',
          title: 'Payout Processing 💸',
          body:  `Your earnings of ₦${totalNet.toLocaleString()} are being processed and will arrive shortly.`,
          type:  'payout',
          data:  { batchId: batch.id, amount: totalNet },
        }).catch(() => {});
      } catch (err) {
        recordError('payout', `Rider payout transfer failed for ${rider.user.name}`, err, { riderId, batchId: batch.id, amount: totalNet });
        await prisma.payoutBatch.update({
          where: { id: batch.id },
          data:  { status: PayoutStatus.FAILED, failureReason: 'Transfer initiation failed' },
        });
        await prisma.earning.updateMany({
          where: { payoutBatchId: batch.id },
          data:  { payoutStatus: PayoutStatus.FAILED },
        });
      }
    }

    // ── Vendor payouts (one batch + one Paystack transfer per vendor) ──────────
    const pendingVendorPayouts = await prisma.vendorPayout.findMany({
      where: { payoutStatus: PayoutStatus.PENDING },
      include: { vendor: { include: { payoutAccount: true, parent: { include: { payoutAccount: true } } } } },
    });

    // Group by vendor
    const payoutsByVendor = new Map<string, typeof pendingVendorPayouts>();
    for (const vp of pendingVendorPayouts) {
      const group = payoutsByVendor.get(vp.vendorId) ?? [];
      group.push(vp);
      payoutsByVendor.set(vp.vendorId, group);
    }

    for (const [vendorId, payouts] of payoutsByVendor) {
      const { vendor } = payouts[0];

      // A branch is paid into its main business's account.
      const account = vendor.payoutAccount ?? vendor.parent?.payoutAccount;
      if (!account?.paystackRecipientCode) {
        recordError('payout', `Vendor ${vendor.businessName} has no payout account — skipping`, undefined, { vendorId });
        continue;
      }

      const totalNet      = payouts.reduce((s, p) => s + p.netAmount, 0);
      const totalPlatform = payouts.reduce((s, p) => s + p.platformFee, 0);

      const batch = await prisma.payoutBatch.create({
        data: {
          batchDate:            new Date(),
          totalVendorPayout:    totalNet,
          totalPlatformRevenue: totalPlatform,
          status:               PayoutStatus.PROCESSING,
        },
      });

      await prisma.vendorPayout.updateMany({
        where: { id: { in: payouts.map(p => p.id) } },
        data:  { payoutStatus: PayoutStatus.PROCESSING, payoutBatchId: batch.id },
      });

      try {
        const { transferCode } = await initiateTransfer(
          account.paystackRecipientCode,
          totalNet,
          `GoBuyMe Vendor Payout — ${vendor.businessName}`,
        );

        await prisma.payoutBatch.update({
          where: { id: batch.id },
          data:  { paystackBatchRef: transferCode },
        });

        logger.info(`Vendor ${vendor.businessName}: ₦${totalNet} transfer ${transferCode}`);

        notifyUser(vendor.userId, {
          role: 'VENDOR',
          title: 'Payout Processing 💸',
          body:  `Your payout of ₦${totalNet.toLocaleString()} is being processed and will arrive shortly.`,
          type:  'payout',
          data:  { batchId: batch.id, amount: totalNet },
        }).catch(() => {});
      } catch (err) {
        recordError('payout', `Vendor payout transfer failed for ${vendor.businessName}`, err, { vendorId, batchId: batch.id, amount: totalNet });
        await prisma.payoutBatch.update({
          where: { id: batch.id },
          data:  { status: PayoutStatus.FAILED, failureReason: 'Transfer initiation failed' },
        });
        await prisma.vendorPayout.updateMany({
          where: { payoutBatchId: batch.id },
          data:  { payoutStatus: PayoutStatus.FAILED },
        });
      }
    }

    if (!pendingEarnings.length && !pendingVendorPayouts.length) {
      logger.info('Payout batch: nothing to process');
    } else {
      logger.info('Payout batch completed');
    }
  } catch (err) {
    recordError('payout', 'Payout batch failed', err);
  }
};
