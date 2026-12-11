import {
  invoiceMachine,
  invoiceRequestMachine,
  invoiceStatusAfterPayments,
  paymentMachine,
} from './finance.state';

describe('invoiceStatusAfterPayments (BR-19)', () => {
  it('belum ada pembayaran terverifikasi: status tetap', () => {
    expect(invoiceStatusAfterPayments('menunggu', '1000.00', '0')).toBe(
      'menunggu',
    );
  });
  it('sebagian bila ada pembayaran tapi belum penuh', () => {
    expect(invoiceStatusAfterPayments('menunggu', '1000.00', '0.01')).toBe(
      'sebagian',
    );
    expect(invoiceStatusAfterPayments('sebagian', '1000.00', '999.99')).toBe(
      'sebagian',
    );
  });
  it('lunas bila sisa 0 (tanpa kesalahan float)', () => {
    expect(invoiceStatusAfterPayments('menunggu', '0.30', '0.30')).toBe(
      'lunas',
    );
    expect(invoiceStatusAfterPayments('sebagian', '1000.00', '1000.00')).toBe(
      'lunas',
    );
  });
  it('invoice batal tidak berubah', () => {
    expect(invoiceStatusAfterPayments('batal', '1000.00', '1000.00')).toBe(
      'batal',
    );
  });
});

describe('mesin permintaan invoice', () => {
  const ctx = {
    requestId: 1n,
    billingBasis: 'PO aktif, uang muka 50%',
    poStatus: 'aktif',
    poFrozen: false,
    hasInvoice: false,
  };
  it('issue ditolak tanpa dasar tagihan atau saat PO dibekukan', async () => {
    await expect(
      invoiceRequestMachine.resolve('diperiksa', 'issue', {
        ...ctx,
        billingBasis: ' ',
        poFrozen: true,
      }),
    ).rejects.toMatchObject({
      reasons: expect.arrayContaining([
        expect.objectContaining({ code: 'BILLING_BASIS_REQUIRED' }),
        expect.objectContaining({ code: 'INVOICE_PO_NOT_ACTIVE' }),
      ]),
    });
  });
  it('issue lolos bila syarat terpenuhi', async () => {
    await expect(
      invoiceRequestMachine.resolve('diajukan', 'issue', ctx),
    ).resolves.toBe('diterbitkan');
  });
  it('yang sudah diterbitkan tidak punya transisi', () => {
    expect(invoiceRequestMachine.actionsFor('diterbitkan')).toEqual([]);
  });
});

describe('mesin invoice', () => {
  it('batal ditolak bila sudah ada pembayaran', async () => {
    await expect(
      invoiceMachine.resolve('menunggu', 'cancel', {
        invoiceId: 1n,
        livePayments: 1,
      }),
    ).rejects.toMatchObject({
      reasons: [expect.objectContaining({ code: 'INVOICE_HAS_PAYMENTS' })],
    });
  });
  it('tidak ada transisi manual ke sebagian atau lunas', () => {
    for (const s of ['terbit', 'menunggu'] as const)
      for (const a of invoiceMachine.actionsFor(s))
        expect(['send', 'cancel']).toContain(a);
    expect(invoiceMachine.actionsFor('sebagian')).toEqual([]);
    expect(invoiceMachine.actionsFor('lunas')).toEqual([]);
  });
});

describe('mesin pembayaran', () => {
  const ctx = {
    paymentId: 1n,
    amount: '500.00',
    proofDocId: 9n,
    invoiceStatus: 'menunggu' as const,
    invoiceAmount: '1000.00',
    invoicePaid: '600.00',
  };
  it('verifikasi ditolak tanpa bukti dan bila melebihi tagihan', async () => {
    await expect(
      paymentMachine.resolve('menunggu_verifikasi', 'verify', {
        ...ctx,
        proofDocId: null,
      }),
    ).rejects.toMatchObject({
      reasons: expect.arrayContaining([
        expect.objectContaining({ code: 'PAYMENT_PROOF_REQUIRED' }),
        expect.objectContaining({ code: 'PAYMENT_EXCEEDS_INVOICE' }),
      ]),
    });
  });
  it('verifikasi lolos bila pas dengan sisa tagihan', async () => {
    await expect(
      paymentMachine.resolve('menunggu_verifikasi', 'verify', {
        ...ctx,
        invoicePaid: '500.00',
      }),
    ).resolves.toBe('terverifikasi');
  });
});
