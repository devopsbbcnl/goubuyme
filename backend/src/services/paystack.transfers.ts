import axios from 'axios';

const BASE = 'https://api.paystack.co';
const options = () => ({ headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` }, timeout: 20_000 });

export class PaystackError extends Error {
  /** True when the request may or may not have landed, so the money may be moving. */
  readonly indeterminate: boolean;
  constructor(message: string, indeterminate: boolean) {
    super(message);
    this.indeterminate = indeterminate;
  }
}

export interface Transfer {
  transfer_code: string;
  status: string;
}

const toPaystackError = (err: unknown): PaystackError => {
  const e = err as { response?: { status: number; data?: { message?: string } }; message?: string };
  const message = e.response?.data?.message ?? e.message ?? 'Paystack request failed';
  // No answer, a server error, rate limiting or "that reference exists" all leave the outcome open.
  const open = !e.response || e.response.status >= 500 || e.response.status === 429 || /reference|duplicate/i.test(message);
  return new PaystackError(message, open);
};

export async function sendTransfer(input: { recipientCode: string; amountNaira: number; reference: string; reason: string }): Promise<Transfer> {
  try {
    const { data } = await axios.post(
      `${BASE}/transfer`,
      { source: 'balance', amount: Math.round(input.amountNaira * 100), recipient: input.recipientCode, reference: input.reference, reason: input.reason },
      options(),
    );
    return data.data as Transfer;
  } catch (err) {
    throw toPaystackError(err);
  }
}

const read = async (path: string): Promise<Transfer | null> => {
  try {
    const { data } = await axios.get(`${BASE}${path}`, options());
    return data.data as Transfer;
  } catch (err) {
    const e = toPaystackError(err);
    if ((err as { response?: { status: number } }).response?.status === 404 || /not found/i.test(e.message)) return null;
    throw e;
  }
};

/** Null when Paystack has no transfer with this reference. */
export const findTransfer = (reference: string) => read(`/transfer/verify/${encodeURIComponent(reference)}`);
/** For transfers sent before we attached references. */
export const findTransferByCode = (code: string) => read(`/transfer/${encodeURIComponent(code)}`);
