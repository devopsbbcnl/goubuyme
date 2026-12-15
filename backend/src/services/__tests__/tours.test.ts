import {
  TOURS, checkProgressUpdate, riderChecklist, tourStates, toursForRole, vendorChecklist,
} from '../tours/rules';

describe('tour catalogue', () => {
  it('has unique ids and positive versions', () => {
    const ids = TOURS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    TOURS.forEach((t) => expect(t.version).toBeGreaterThan(0));
  });

  it('gives each app role its own tour', () => {
    expect(toursForRole('CUSTOMER').map((t) => t.id)).toEqual(['customer.home']);
    expect(toursForRole('VENDOR').map((t) => t.id)).toEqual(['vendor.dashboard']);
    expect(toursForRole('RIDER').map((t) => t.id)).toEqual(['rider.dashboard']);
    expect(toursForRole('SUPPORT_ADMIN').map((t) => t.id)).toEqual(['admin.console']);
    expect(toursForRole('LOGISTICS_COMPANY')).toEqual([]);
  });
});

describe('tourStates', () => {
  const vendor = (p: Parameters<typeof tourStates>[1]) => tourStates('VENDOR', p)[0];

  it('starts a tour nobody has seen', () => {
    expect(vendor([])).toMatchObject({ status: 'NEW', step: 0, autoStart: true });
  });

  it('resumes a tour left half-way', () => {
    expect(vendor([{ tourId: 'vendor.dashboard', version: 1, status: 'IN_PROGRESS', step: 3 }]))
      .toMatchObject({ status: 'IN_PROGRESS', step: 3, autoStart: true });
  });

  it.each(['COMPLETED', 'SKIPPED'] as const)('leaves a %s tour alone', (status) => {
    expect(vendor([{ tourId: 'vendor.dashboard', version: 1, status, step: 4 }]))
      .toMatchObject({ status, step: 0, autoStart: false });
  });

  it('offers a tour again once its version has been raised', () => {
    expect(vendor([{ tourId: 'vendor.dashboard', version: 0, status: 'COMPLETED', step: 4 }]))
      .toMatchObject({ status: 'NEW', autoStart: true });
  });

  it('ignores progress on other roles’ tours (a customer who is also a rider)', () => {
    const states = tourStates('RIDER', [{ tourId: 'customer.home', version: 1, status: 'COMPLETED', step: 0 }]);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ tourId: 'rider.dashboard', status: 'NEW' });
  });
});

describe('checkProgressUpdate', () => {
  it('accepts a valid update', () => {
    expect(checkProgressUpdate('VENDOR', 'vendor.dashboard', { status: 'IN_PROGRESS', step: 2 })).toBeNull();
    expect(checkProgressUpdate('VENDOR', 'vendor.dashboard', { status: 'SKIPPED' })).toBeNull();
  });

  it('refuses unknown tours, other roles’ tours, bad statuses and bad steps', () => {
    expect(checkProgressUpdate('VENDOR', 'nope', { status: 'COMPLETED' })).toMatch(/Unknown/);
    expect(checkProgressUpdate('CUSTOMER', 'vendor.dashboard', { status: 'COMPLETED' })).toMatch(/role/);
    expect(checkProgressUpdate('VENDOR', 'vendor.dashboard', { status: 'DONE' })).toMatch(/status/);
    expect(checkProgressUpdate('VENDOR', 'vendor.dashboard', { status: 'IN_PROGRESS', step: -1 })).toMatch(/step/);
    expect(checkProgressUpdate('VENDOR', 'vendor.dashboard', { status: 'IN_PROGRESS', step: 1.5 })).toMatch(/step/);
    expect(checkProgressUpdate('VENDOR', 'vendor.dashboard', { status: 'IN_PROGRESS', step: '2' })).toMatch(/step/);
  });
});

describe('vendorChecklist', () => {
  const empty = {
    hasLogo: false, hasCover: false, menuItemCount: 0, hasBusinessHours: false, hasPayoutAccount: false, identityStatus: null,
  } as const;

  it('starts with nothing done', () => {
    const c = vendorChecklist(empty);
    expect(c).toMatchObject({ role: 'VENDOR', doneCount: 0, total: 5, complete: false });
  });

  it('is complete once everything is in place', () => {
    const c = vendorChecklist({
      hasLogo: true, hasCover: true, menuItemCount: 3, hasBusinessHours: true, hasPayoutAccount: true, identityStatus: 'PENDING',
    });
    expect(c.complete).toBe(true);
  });

  it('needs both a logo and a cover for branding', () => {
    expect(vendorChecklist({ ...empty, hasLogo: true }).items.find((i) => i.key === 'branding')!.done).toBe(false);
  });

  it('asks for the ID again after a rejection', () => {
    const id = vendorChecklist({ ...empty, identityStatus: 'REJECTED' }).items.find((i) => i.key === 'identity')!;
    expect(id.done).toBe(false);
    expect(id.title).toMatch(/again/);
  });
});

describe('riderChecklist', () => {
  it('tracks photo, documents, payout and going online', () => {
    const c = riderChecklist({ hasAvatar: true, documentStatus: 'VERIFIED', hasPayoutAccount: false, hasGoneOnline: false });
    expect(c).toMatchObject({ role: 'RIDER', doneCount: 2, total: 4, complete: false });
    expect(c.items.map((i) => i.target)).toEqual(['rider.profile', 'rider.documents', 'rider.payout', 'rider.dashboard']);
  });

  it('asks for documents again after a rejection', () => {
    const d = riderChecklist({ hasAvatar: false, documentStatus: 'REJECTED', hasPayoutAccount: false, hasGoneOnline: false })
      .items.find((i) => i.key === 'documents')!;
    expect(d.done).toBe(false);
  });
});
