import axios from 'axios';
import logger from '../utils/logger';

const BASE = 'https://api.paystack.co';
const headers = () => ({ Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` });

// 10-minute in-memory cache — avoids redundant Paystack lookups and rate-limit hits
const resolveCache = new Map<string, { accountName: string; expiresAt: number }>();

// Installed app versions send these NIBSS codes, which Paystack does not accept.
const LEGACY_BANK_CODES: Record<string, string> = {
  '090267': '50211', '90267': '50211', // Kuda
  '100004': '999992', // OPay
  '100033': '999991', // PalmPay
};
export const paystackBankCode = (code: string): string => LEGACY_BANK_CODES[code] ?? code;

export const resolveAccountNumber = async (
  accountNumber: string,
  requestedCode: string,
): Promise<{ accountName: string }> => {
  const bankCode = paystackBankCode(requestedCode);
  const cacheKey = `${accountNumber}:${bankCode}`;
  const cached = resolveCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return { accountName: cached.accountName };
  }

  const { data } = await axios.get(
    `${BASE}/bank/resolve?account_number=${accountNumber}&bank_code=${bankCode}`,
    { headers: headers() },
  );
  const accountName = data.data.account_name as string;
  resolveCache.set(cacheKey, { accountName, expiresAt: Date.now() + 10 * 60 * 1000 });
  return { accountName };
};

export const createTransferRecipient = async (
  name: string,
  accountNumber: string,
  bankCode: string,
): Promise<string> => {
  const { data } = await axios.post(
    `${BASE}/transferrecipient`,
    { type: 'nuban', name, account_number: accountNumber, bank_code: paystackBankCode(bankCode), currency: 'NGN' },
    { headers: headers() },
  ).catch((err) => {
    const status = err?.response?.status;
    if (status !== 400 && status !== 422) throw err;
    throw Object.assign(new Error('The bank did not accept that account. Check the account number and bank.'), { statusCode: 422 });
  });
  logger.info(`Paystack recipient created: ${data.data.recipient_code}`);
  return data.data.recipient_code as string;
};

export const initiateTransfer = async (
  recipientCode: string,
  amountNaira: number,
  reason: string,
): Promise<{ transferCode: string; status: string }> => {
  const { data } = await axios.post(
    `${BASE}/transfer`,
    {
      source: 'balance',
      amount: Math.round(amountNaira * 100), // kobo
      recipient: recipientCode,
      reason,
    },
    { headers: headers() },
  );
  logger.info(`Paystack transfer initiated: ${data.data.transfer_code}`);
  return { transferCode: data.data.transfer_code as string, status: data.data.status as string };
};

/** Naira available in the Paystack balance that transfers are paid from. */
export const getNgnBalance = async (): Promise<number> => {
  const { data } = await axios.get(`${BASE}/balance`, { headers: headers() });
  const ngn = (data.data as { currency: string; balance: number }[]).find((b) => b.currency === 'NGN');
  return (ngn?.balance ?? 0) / 100; // kobo → naira
};
