import prisma from '../config/db';

export interface OrderPayoutLine {
  party: 'Vendor' | 'Rider' | 'Company';
  /** `v_<vendorId>`, `r_<riderId>` or `c_<companyId>`. */
  payee: string;
  name: string;
  amount: number;
  status: string;
  hasAccount: boolean;
  note: string | null;
}

/** Who is owed for one order and where each payment stands. Empty until it is delivered. */
export async function orderPayoutLines(orderId: string): Promise<OrderPayoutLine[]> {
  const [vendorPayout, earning] = await Promise.all([
    prisma.vendorPayout.findUnique({
      where: { orderId },
      include: { payoutBatch: true, vendor: { include: { payoutAccount: true, parent: { include: { payoutAccount: true } } } } },
    }),
    prisma.earning.findUnique({
      where: { orderId },
      include: {
        payoutBatch: true,
        company: { include: { payoutAccount: true } },
        rider: { include: { payoutAccount: true, user: { select: { name: true } } } },
      },
    }),
  ]);

  const lines: OrderPayoutLine[] = [];
  if (vendorPayout) {
    const v = vendorPayout.vendor;
    lines.push({
      party: 'Vendor', payee: `v_${vendorPayout.vendorId}`, name: v.businessName, amount: vendorPayout.netAmount, status: vendorPayout.payoutStatus,
      hasAccount: !!(v.payoutAccount ?? v.parent?.payoutAccount)?.paystackRecipientCode,
      note: vendorPayout.payoutBatch?.failureReason ?? null,
    });
  }
  if (earning) {
    lines.push({
      party: earning.company ? 'Company' : 'Rider',
      payee: earning.companyId ? `c_${earning.companyId}` : `r_${earning.riderId}`,
      name: earning.company ? earning.company.companyName : earning.rider.user.name,
      amount: earning.netAmount, status: earning.payoutStatus,
      hasAccount: !!(earning.company ? earning.company.payoutAccount : earning.rider.payoutAccount)?.paystackRecipientCode,
      note: earning.payoutBatch?.failureReason ?? null,
    });
  }
  return lines;
}
