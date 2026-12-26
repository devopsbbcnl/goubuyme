'use client';
import RevealIdButton from '@/components/ui/RevealIdButton';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDeleteModal } from '@/components/ui/ConfirmDeleteModal';
import { AddVendorModal } from '@/components/vendor/AddVendorModal';
import { Pagination } from '@/components/ui/Pagination';
import { OtherRoles, OtherRole } from '@/components/ui/OtherRoles';
import { api } from '@/lib/api';
import { AdminTourHelpButton, useAdminAutoTour } from '@/components/tour/AdminTour';
import { VendorFullDetail, FullDetail } from '@/components/vendor/VendorFullDetail';

type Status = 'APPROVED' | 'PENDING' | 'REJECTED' | 'SUSPENDED';
type Tier = 'TIER_1' | 'TIER_2';
type DocStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
type LicenseStatus = 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED';
type LicenseType = 'NAFDAC' | 'PHARMACIST' | 'FOOD_HANDLER' | 'BUSINESS_PERMIT' | 'IMPORT_PERMIT';

const VENDOR_DOCUMENT_ITEMS: { value: string; label: string }[] = [
  { value: 'ID_FRONT', label: 'ID document (front)' },
  { value: 'ID_BACK', label: 'ID document (back)' },
  { value: 'SELFIE', label: 'Selfie photo' },
];

interface Vendor {
  id: string; userId: string; businessName: string; ownerName: string; category: string;
  otherRoles?: OtherRole[];
  city: string; totalOrders: number; totalRevenue: number;
  rating: number; approvalStatus: Status; commissionTier: Tier; createdAt: string;
  // A branch is a full vendor listing owned by a main business.
  isBranch?: boolean; parentVendorId?: string | null; parentName?: string | null;
  branchLabel?: string | null; branchCount?: number; totalMenuItems?: number;
}

interface PlanChange {
  id: string;
  fromTier: Tier;
  toTier: Tier;
  initiatedBy: 'VENDOR' | 'ADMIN';
  createdAt: string;
  actor: { name: string; email: string } | null;
}

interface VendorDetail extends FullDetail {
  otherRoles?: OtherRole[];
  id: string; businessName: string; slug: string; description: string | null;
  logo: string | null; coverImage: string | null; category: string;
  address: string; city: string; state: string;
  latitude: number | null; longitude: number | null;
  isOpen: boolean; approvalStatus: Status; commissionTier: string;
  rating: number; totalRatings: number;
  openingTime: string | null; closingTime: string | null; avgDeliveryTime: number | null;
  createdAt: string; updatedAt: string;
  totalOrders: number; totalMenuItems: number; totalRevenue: number;
  terminology?: { itemPlural: string };
  responseRate30d: number | null; noResponseIncidents30d: number;
  user: {
    name: string; email: string; phone: string | null;
    isEmailVerified: boolean; isPhoneVerified?: boolean; isActive: boolean; createdAt: string;
  };
  document: {
    id: string; type: string; number: string;
    imageUrl: string; imageUrlBack: string | null;
    status: DocStatus; reviewNote: string | null; rejectedItem: string | null;
    createdAt: string; updatedAt: string;
  } | null;
  licenses: License[];
  planChanges: PlanChange[];
}

interface License {
  id: string;
  type: LicenseType;
  licenseNumber: string;
  imageUrl: string;
  expiresAt: string | null;
  status: LicenseStatus;
  reviewNote: string | null;
  createdAt: string;
}

const fmtCurrency = (n: number) => {
  if (n >= 1_000_000) return `₦${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `₦${Math.round(n / 1_000)}k`;
  return n === 0 ? '₦0' : `₦${n.toLocaleString()}`;
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const capFirst = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const tierLabel = (t: Tier) => (t === 'TIER_2' ? 'Growth' : 'Starter');

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
const CATEGORY_OPTIONS = ['RESTAURANT', 'EMART', 'PHARMACY', 'BAKERY', 'DRINKS', 'BUTCHER', 'GAS'] as const;

const DOC_STATUS_COLORS: Record<DocStatus, { bg: string; text: string }> = {
  PENDING:  { bg: '#FFF3CD', text: '#856404' },
  VERIFIED: { bg: '#D1FAE5', text: '#065F46' },
  REJECTED: { bg: '#FEE2E2', text: '#991B1B' },
};

const LIC_STATUS_COLORS: Record<LicenseStatus, { bg: string; text: string }> = {
  PENDING:  { bg: '#FFF3CD', text: '#856404' },
  VERIFIED: { bg: '#D1FAE5', text: '#065F46' },
  REJECTED: { bg: '#FEE2E2', text: '#991B1B' },
  EXPIRED:  { bg: '#F3F4F6', text: '#6B7280' },
};

const LICENSE_LABELS: Record<LicenseType, string> = {
  NAFDAC:          'NAFDAC Registration',
  PHARMACIST:      'Pharmacist License',
  FOOD_HANDLER:    'Food Handler Permit',
  BUSINESS_PERMIT: 'Business Operating Permit',
  IMPORT_PERMIT:   'Import / Trade Permit',
};

export default function VendorsPage() {
  const { theme: T } = useTheme();
  const { user } = useAuth();
  const canDelete = user?.role === 'SUPER_ADMIN';
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | Status>('ALL');
  const [catFilter, setCatFilter] = useState<'' | 'RESTAURANT' | 'EMART' | 'PHARMACY' | 'BAKERY' | 'DRINKS' | 'BUTCHER' | 'GAS'>('');
  const [tierFilter, setTierFilter] = useState<'' | Tier>('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey(k => k + 1);

  // Detail modal
  const [addVendorOpen, setAddVendorOpen] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<VendorDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const [rejectedItem, setRejectedItem] = useState('');
  const [docActing, setDocActing] = useState(false);
  const [catSaving, setCatSaving] = useState(false);
  const [pendingCategory, setPendingCategory] = useState<string | null>(null);
  const [licActing, setLicActing] = useState<string | null>(null);
  const [licReviewNotes, setLicReviewNotes] = useState<Record<string, string>>({});
  const [regeocoding, setRegeocoding] = useState(false);
  const [regeocodeError, setRegeocodeError] = useState<string | null>(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteVendorId, setDeleteVendorId] = useState<string | null>(null);
  const [deleteVendorName, setDeleteVendorName] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [tierRates, setTierRates] = useState<{ TIER_1: number; TIER_2: number }>({ TIER_1: 3, TIER_2: 7.5 });

  useEffect(() => {
    api.get<{ data: { TIER_1: { platformPercent: number }; TIER_2: { platformPercent: number } } }>('/vendors/commission-rates')
      .then(r => setTierRates({ TIER_1: r.data.TIER_1.platformPercent, TIER_2: r.data.TIER_2.platformPercent }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => { setPage(1); setDebouncedSearch(search); }, 400);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(perPage) });
    if (filter !== 'ALL') params.set('status', filter);
    if (catFilter) params.set('category', catFilter);
    if (tierFilter) params.set('tier', tierFilter);
    if (debouncedSearch) params.set('search', debouncedSearch);
    api.get<{ data: Vendor[]; pagination: { total: number } }>(`/admin/vendors?${params}`)
      .then(res => { setVendors(res.data); setTotal(res.pagination.total); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [page, perPage, filter, catFilter, tierFilter, debouncedSearch, refreshKey]);

  const setStatus = async (id: string, status: Status) => {
    setVendors(vs => vs.map(v => v.id === id ? { ...v, approvalStatus: status } : v));
    if (detail?.id === id) setDetail(d => d ? { ...d, approvalStatus: status } : d);
    try {
      await api.patch(`/admin/vendors/${id}/status`, { status });
    } catch {
      refresh();
    }
  };

  const changeCategory = async (category: string) => {
    if (!detail || category === detail.category) return;
    setCatSaving(true);
    try {
      await api.patch(`/admin/vendors/${detail.id}/category`, { category });
      setDetail(d => d ? { ...d, category } : d);
      setVendors(vs => vs.map(v => v.id === detail.id ? { ...v, category } : v));
      setPendingCategory(null);
    } catch {
      // backend validated; leave state unchanged
    } finally {
      setCatSaving(false);
    }
  };

  const handleRegeocode = async () => {
    if (!detail) return;
    setRegeocoding(true);
    setRegeocodeError(null);
    try {
      const res = await api.post<{ data: { latitude: number; longitude: number } }>(
        `/admin/vendors/${detail.id}/regeocode`, {},
      );
      setDetail(d => d ? { ...d, latitude: res.data.latitude, longitude: res.data.longitude } : d);
    } catch (e) {
      setRegeocodeError(e instanceof Error ? e.message : 'Could not resolve coordinates for this address.');
    } finally {
      setRegeocoding(false);
    }
  };

  const openDetail = async (id: string) => {
    setDetailOpen(true);
    setDetail(null);
    setReviewNote('');
    setRejectedItem('');
    setPendingCategory(null);
    setRegeocodeError(null);
    setDetailLoading(true);
    try {
      const res = await api.get<{ data: VendorDetail }>(`/admin/vendors/${id}`);
      setDetail(res.data);
    } catch {
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const reviewDocument = async (status: 'VERIFIED' | 'REJECTED') => {
    if (!detail) return;
    if (status === 'REJECTED' && !rejectedItem) return;
    setDocActing(true);
    try {
      const appliedRejectedItem = status === 'REJECTED' ? rejectedItem : null;
      await api.patch(`/admin/vendors/${detail.id}/document/status`, {
        status,
        reviewNote: reviewNote.trim() || undefined,
        rejectedItem: appliedRejectedItem || undefined,
      });
      setDetail(d => d ? {
        ...d,
        document: d.document ? { ...d.document, status, reviewNote: reviewNote.trim() || null, rejectedItem: appliedRejectedItem } : null,
      } : d);
      setReviewNote('');
      setRejectedItem('');
    } catch {
      // show nothing — backend will have validated
    } finally {
      setDocActing(false);
    }
  };

  const reviewLicense = async (licenseId: string, status: 'VERIFIED' | 'REJECTED') => {
    if (!detail) return;
    setLicActing(licenseId);
    try {
      const note = licReviewNotes[licenseId]?.trim();
      await api.patch(`/admin/vendors/${detail.id}/licenses/${licenseId}/status`, {
        status,
        reviewNote: note || undefined,
      });
      setDetail(d => d ? {
        ...d,
        licenses: d.licenses.map(l => l.id === licenseId
          ? { ...l, status, reviewNote: note || null }
          : l),
      } : d);
      setLicReviewNotes(n => ({ ...n, [licenseId]: '' }));
    } catch {
      // keep existing state
    } finally {
      setLicActing(null);
    }
  };

  const deleteVendorHandler = async () => {
    if (!deleteVendorId) return;
    setDeleteLoading(true);
    try {
      await api.del(`/admin/vendors/${deleteVendorId}`);
      setVendors(vs => vs.filter(v => v.id !== deleteVendorId));
      setTotal(t => t - 1);
      if (detail?.id === deleteVendorId) setDetailOpen(false);
      setDeleteVendorId(null);
      setDeleteVendorName('');
    } catch {
      // error handled by api wrapper
    } finally {
      setDeleteLoading(false);
    }
  };

  const openDeleteModal = (id: string, name: string) => {
    setDeleteVendorId(id);
    setDeleteVendorName(name);
    setDeleteModalOpen(true);
  };

  const tabs: Array<'ALL' | Status> = ['ALL', 'PENDING', 'APPROVED', 'SUSPENDED', 'REJECTED'];

  useAdminAutoTour('admin.vendors', !loading && !detailOpen && !addVendorOpen);

  return (
    <>
      <AddVendorModal
        open={addVendorOpen}
        onClose={() => setAddVendorOpen(false)}
        onCreated={() => { setAddVendorOpen(false); refresh(); }}
      />

      <ConfirmDeleteModal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Delete Vendor"
        message="This will deactivate the vendor's account. Historical orders and payout records are retained. If the same person also rides or has customer orders (see the Also tags), only the vendor role is removed and the account stays."
        itemName={deleteVendorName}
        onConfirm={deleteVendorHandler}
        isLoading={deleteLoading}
        isDangerous
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>Vendors</div>
              <AdminTourHelpButton tourId="admin.vendors" />
            </div>
            <div style={{ fontSize: 13, color: T.textSec }}>
              {loading ? 'Loading…' : `${total} total`}
            </div>
          </div>
          <button data-tour="vendors.add" onClick={() => setAddVendorOpen(true)} style={{ padding: '10px 20px', borderRadius: 4, background: T.primary, border: 'none', color: '#fff', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>
            + Add Vendor
          </button>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 10 }}>
          <div data-tour="vendors.tabs" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {tabs.map(t => (
              <button key={t} onClick={() => { setFilter(t); setPage(1); }} style={{
                padding: '7px 14px', borderRadius: 4,
                border: filter === t ? `1px solid ${T.primary}` : 'none',
                background: filter === t ? T.primaryTint : T.surface2,
                color: filter === t ? T.primary : T.textSec,
                fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
              }}>
                {t}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              value={catFilter}
              onChange={e => { setCatFilter(e.target.value as typeof catFilter); setPage(1); }}
              style={{
                background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: '8px 12px', color: T.text, fontSize: 13, outline: 'none', cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              <option value="">All Categories</option>
              <option value="RESTAURANT">Restaurant</option>
              <option value="EMART">EMART</option>
              <option value="PHARMACY">Pharmacy</option>
              <option value="BAKERY">Bakery</option>
              <option value="DRINKS">Drinks</option>
              <option value="BUTCHER">Butcher</option>
              <option value="GAS">Gas</option>
            </select>
            <select
              value={tierFilter}
              onChange={e => { setTierFilter(e.target.value as '' | Tier); setPage(1); }}
              style={{
                background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: '8px 12px', color: T.text, fontSize: 13, outline: 'none', cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              <option value="">All Plans</option>
              <option value="TIER_1">Starter (Tier 1)</option>
              <option value="TIER_2">Growth (Tier 2)</option>
            </select>
            <input
              value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search vendors…"
              style={{
                background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: '8px 14px', color: T.text, fontSize: 13, outline: 'none',
                flex: '1 1 160px', minWidth: 140, maxWidth: 220,
              }}
            />
          </div>
        </div>

        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: T.surface2 }}>
                {['Vendor', 'Owner', 'Category', 'Plan', 'City', 'Orders', 'Revenue', 'Rating', 'Status', 'Actions'].map(h => (
                  <th key={h} style={{ padding: '11px 16px', fontSize: 11, fontWeight: 700, color: T.textSec, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} style={{ padding: '32px 16px', textAlign: 'center', fontSize: 13, color: T.textSec }}>
                    Loading vendors…
                  </td>
                </tr>
              ) : vendors.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ padding: '32px 16px', textAlign: 'center', fontSize: 13, color: T.textSec }}>
                    No vendors match the current filter.
                  </td>
                </tr>
              ) : vendors.map((v, idx) => (
                <tr
                  key={v.id}
                  data-tour={idx === 0 ? 'vendors.firstRow' : undefined}
                  onClick={() => openDetail(v.id)}
                  style={{ borderTop: `1px solid ${T.border}`, cursor: 'pointer', transition: 'background 0.1s' }}
                  onMouseEnter={e => (e.currentTarget.style.background = T.surface2)}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <td style={{ padding: '13px 16px' }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{v.businessName}</div>
                    <div style={{ fontSize: 11, color: T.textMuted }}>{v.id.slice(0, 8)}</div>
                    {v.isBranch && <div style={{ fontSize: 11, color: T.primary, fontWeight: 600 }}>Branch of {v.parentName}</div>}
                    {!v.isBranch && (v.branchCount ?? 0) > 0 && <div style={{ fontSize: 11, color: T.primary, fontWeight: 600 }}>{v.branchCount} branch{v.branchCount === 1 ? '' : 'es'}</div>}
                  </td>
                  <td style={{ padding: '13px 16px', fontSize: 13, color: T.textSec }}>
                    {v.ownerName}
                    <OtherRoles roles={v.otherRoles} />
                  </td>
                  <td style={{ padding: '13px 16px', fontSize: 13, color: T.textSec }}>{capFirst(v.category)}</td>
                  <td style={{ padding: '13px 16px' }}><TierPill tier={v.commissionTier} T={T} /></td>
                  <td style={{ padding: '13px 16px', fontSize: 13, color: T.textSec }}>{v.city}</td>
                  <td style={{ padding: '13px 16px', fontSize: 13, fontWeight: 600, color: T.text }}>{v.totalOrders}</td>
                  <td style={{ padding: '13px 16px', fontSize: 13, fontWeight: 700, color: T.success }}>{fmtCurrency(v.totalRevenue)}</td>
                  <td style={{ padding: '13px 16px', fontSize: 13, color: T.text }}>
                    {v.rating > 0 ? `⭐ ${v.rating.toFixed(1)}` : '—'}
                  </td>
                  <td style={{ padding: '13px 16px' }}><Badge status={v.approvalStatus} /></td>
                  <td style={{ padding: '13px 16px' }} onClick={e => e.stopPropagation()}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Link href={`/crm/profiles/${v.userId}`} style={{ padding: '5px 10px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface2, color: T.text, fontSize: 11, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>CRM</Link>
                      {v.approvalStatus === 'PENDING' && <>
                        <button onClick={() => setStatus(v.id, 'APPROVED')} style={{ padding: '5px 10px', borderRadius: 4, border: 'none', background: T.success, color: '#fff', fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>Approve</button>
                        <button onClick={() => setStatus(v.id, 'REJECTED')} style={{ padding: '5px 10px', borderRadius: 4, border: `1px solid ${T.error}`, background: 'none', color: T.error, fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>Reject</button>
                      </>}
                      {v.approvalStatus === 'APPROVED' && (
                        <button onClick={() => setStatus(v.id, 'SUSPENDED')} style={{ padding: '5px 10px', borderRadius: 4, border: `1px solid ${T.warning}`, background: 'none', color: T.warning, fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>Suspend</button>
                      )}
                      {(v.approvalStatus === 'SUSPENDED' || v.approvalStatus === 'REJECTED') && (
                        <button onClick={() => setStatus(v.id, 'APPROVED')} style={{ padding: '5px 10px', borderRadius: 4, border: 'none', background: T.primary, color: '#fff', fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>Reinstate</button>
                      )}
                      {canDelete && (
                        <button onClick={() => openDeleteModal(v.id, v.businessName)} style={{ padding: '5px 10px', borderRadius: 4, border: `1px solid ${T.error}`, background: 'none', color: T.error, fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>Delete</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <Pagination
            total={total}
            page={page}
            perPage={perPage}
            onPageChange={setPage}
            onPerPageChange={(size) => { setPerPage(size); setPage(1); }}
          />
        </div>
      </div>

      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail?.businessName ?? 'Vendor Detail'}
        width={780}
      >
        {detailLoading || !detail ? (
          <div style={{ padding: '48px 24px', textAlign: 'center', fontSize: 13, color: T.textSec }}>
            {detailLoading ? 'Loading…' : 'Failed to load vendor.'}
          </div>
        ) : (
          <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 24 }}>

            {/* Cover image */}
            {detail.coverImage && (
              <div style={{
                height: 160, borderRadius: 4, overflow: 'hidden',
                background: T.surface2, position: 'relative',
              }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={detail.coverImage} alt="Cover" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                {detail.logo && (
                  <div style={{
                    position: 'absolute', bottom: 12, left: 12,
                    width: 56, height: 56, borderRadius: 4,
                    border: `2px solid ${T.surface}`, overflow: 'hidden', background: T.surface2,
                  }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={detail.logo} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>
                )}
              </div>
            )}

            {/* Stats row */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
              {[
                { label: 'Orders', value: detail.totalOrders },
                { label: 'Revenue', value: fmtCurrency(detail.totalRevenue) },
                { label: detail.terminology?.itemPlural ?? 'Menu Items', value: detail.totalMenuItems },
                { label: 'Rating', value: detail.rating > 0 ? `${detail.rating.toFixed(1)} (${detail.totalRatings})` : '—' },
                { label: 'Response Rate (30d)', value: detail.responseRate30d != null ? `${Math.round(detail.responseRate30d * 100)}%` : '—' },
                { label: 'No-Response Incidents (30d)', value: detail.noResponseIncidents30d },
              ].map(s => (
                <div key={s.label} style={{ background: T.surface2, borderRadius: 4, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, color: T.textSec, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 4 }}>{s.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: T.text }}>{s.value}</div>
                </div>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 20 }}>
              {/* Business info */}
              <div>
                <SectionHead label="Business Info" T={T} />
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 11, color: T.textSec, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 4 }}>Category</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <select
                      value={pendingCategory ?? detail.category}
                      disabled={catSaving}
                      onChange={e => setPendingCategory(e.target.value === detail.category ? null : e.target.value)}
                      style={{
                        background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4,
                        padding: '7px 10px', color: T.text, fontSize: 13, outline: 'none',
                        cursor: catSaving ? 'wait' : 'pointer', fontFamily: 'inherit', flex: 1,
                      }}
                    >
                      {CATEGORY_OPTIONS.map(c => <option key={c} value={c}>{capFirst(c)}</option>)}
                    </select>
                    {catSaving && <span style={{ fontSize: 12, color: T.textSec }}>Saving…</span>}
                  </div>
                  {pendingCategory && pendingCategory !== detail.category && (
                    <p style={{ fontSize: 11, color: T.warning, margin: '4px 0 0' }}>
                      Unsaved change — press “Update Profile” to apply.
                    </p>
                  )}
                  {detail.category === 'PHARMACY' && (
                    <p style={{ fontSize: 11, color: T.textSec, margin: '4px 0 0' }}>Flagged for pharmacy compliance.</p>
                  )}
                </div>
                <InfoGrid rows={[
                  ['Tier', detail.commissionTier === 'TIER_2' ? `Growth (${tierRates.TIER_2}%)` : `Starter (${tierRates.TIER_1}%)`],
                  ['Status', detail.approvalStatus],
                  ['Address', detail.address],
                  ['City / State', `${detail.city}, ${detail.state}`],
                  ['Hours', detail.openingTime && detail.closingTime ? `${detail.openingTime} – ${detail.closingTime}` : '—'],
                  ['Avg Delivery', detail.avgDeliveryTime ? `${detail.avgDeliveryTime} min` : '—'],
                  ['Joined', fmtDate(detail.createdAt)],
                ]} T={T} />

                {/* Coordinates normally self-heal when the vendor edits their own profile —
                    a vendor who never does (e.g. failed geocode during onboarding, never
                    revisited) stays stuck with no coordinates, which silently blocks
                    delivery-fee calculation for every customer ordering from them. */}
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginTop: 6 }}>
                  <span style={{ fontSize: 12, color: T.textSec, minWidth: 100, flexShrink: 0 }}>Coordinates</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {detail.latitude != null && detail.longitude != null ? (
                      <span style={{ fontSize: 13, color: T.text, fontWeight: 600 }}>
                        {detail.latitude.toFixed(5)}, {detail.longitude.toFixed(5)}
                      </span>
                    ) : (
                      <span style={{ fontSize: 12, color: T.error, fontWeight: 700 }}>
                        Missing — delivery fee can&apos;t be calculated for orders to this vendor
                      </span>
                    )}
                    <button
                      onClick={handleRegeocode}
                      disabled={regeocoding}
                      style={{
                        fontSize: 11, fontWeight: 700, color: T.primary,
                        background: 'none', border: `1px solid ${T.primary}`, borderRadius: 4,
                        padding: '3px 8px', cursor: regeocoding ? 'wait' : 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      {regeocoding ? 'Re-geocoding…' : 'Re-geocode'}
                    </button>
                  </div>
                </div>
                {regeocodeError && (
                  <p style={{ fontSize: 11, color: T.error, margin: '4px 0 0' }}>{regeocodeError}</p>
                )}
              </div>

              {/* Owner info */}
              <div>
                <SectionHead label="Owner" T={T} />
                <InfoGrid rows={[
                  ['Name', detail.user.name],
                  ['Email', detail.user.email],
                  ['Phone', detail.user.phone ?? '—'],
                  ['Email verified', detail.user.isEmailVerified ? 'Yes' : 'No'],
                  ['Phone verified (SMS)', detail.user.isPhoneVerified ? 'Yes' : 'No'],
                  ['Account active', detail.user.isActive ? 'Yes' : 'No'],
                  ['Registered', fmtDate(detail.user.createdAt)],
                ]} T={T} />
                <OtherRoles roles={detail.otherRoles} />
              </div>
            </div>

            {/* Description */}
            {detail.description && (
              <div>
                <SectionHead label="Description" T={T} />
                <p style={{ fontSize: 13, color: T.textSec, margin: 0, lineHeight: 1.6 }}>{detail.description}</p>
              </div>
            )}

            {/* Branches, full menu, hours, payouts, promotions, orders, flags */}
            <VendorFullDetail detail={detail} T={T} onOpenVendor={openDetail} canEdit={user?.role === 'SUPER_ADMIN' || user?.role === 'OPERATIONS_ADMIN'} />

            {/* Document section */}
            <div>
              <SectionHead label="Identity Document" T={T} />
              {!detail.document ? (
                <p style={{ fontSize: 13, color: T.textSec, margin: 0 }}>No document submitted yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <InfoGrid rows={[
                    ['Type', detail.document.type.replace('_', "'s ").replace('DRIVERS', "Driver's")],
                    ['Number', detail.document.number],
                    ['Submitted', fmtDate(detail.document.createdAt)],
                    ['Last updated', fmtDate(detail.document.updatedAt)],
                  ]} T={T} />
                  <RevealIdButton kind="VENDOR_ID" id={detail.id} T={T} />

                  {/* Current status badge */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: T.textSec }}>Current status:</span>
                    <span style={{
                      fontSize: 12, fontWeight: 700, borderRadius: 999,
                      padding: '3px 10px',
                      background: DOC_STATUS_COLORS[detail.document.status].bg,
                      color: DOC_STATUS_COLORS[detail.document.status].text,
                    }}>
                      {detail.document.status}
                    </span>
                    {detail.document.status === 'REJECTED' && detail.document.rejectedItem && (
                      <span style={{
                        fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '3px 10px',
                        background: T.error + '22', color: T.error,
                      }}>
                        {VENDOR_DOCUMENT_ITEMS.find(i => i.value === detail.document!.rejectedItem)?.label ?? detail.document.rejectedItem}
                      </span>
                    )}
                    {detail.document.reviewNote && (
                      <span style={{ fontSize: 12, color: T.textSec }}>— {detail.document.reviewNote}</span>
                    )}
                  </div>

                  {/* Document images */}
                  <div style={{ display: 'flex', gap: 12 }}>
                    <DocImage
                      label={detail.document.imageUrlBack ? 'Front' : 'Document'}
                      url={detail.document.imageUrl}
                      T={T}
                    />
                    {detail.document.imageUrlBack && (
                      <DocImage label="Back" url={detail.document.imageUrlBack} T={T} />
                    )}
                  </div>

                  {/* Review actions */}
                  <div style={{
                    background: T.surface2, borderRadius: 4,
                    padding: 14, display: 'flex', flexDirection: 'column', gap: 10,
                  }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: T.textSec }}>If rejecting, which item is affected?</div>
                    <select
                      value={rejectedItem}
                      onChange={e => setRejectedItem(e.target.value)}
                      style={{
                        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4,
                        padding: '8px 12px', color: T.text, fontSize: 13,
                        outline: 'none', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box',
                      }}
                    >
                      <option value="">Select an item…</option>
                      {VENDOR_DOCUMENT_ITEMS.map(item => (
                        <option key={item.value} value={item.value}>{item.label}</option>
                      ))}
                    </select>
                    <div style={{ fontSize: 12, fontWeight: 700, color: T.textSec }}>Review Note (optional)</div>
                    <textarea
                      value={reviewNote}
                      onChange={e => setReviewNote(e.target.value)}
                      placeholder="Add a note for the vendor (shown on rejection)…"
                      rows={2}
                      style={{
                        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4,
                        padding: '8px 12px', color: T.text, fontSize: 13,
                        outline: 'none', resize: 'vertical', fontFamily: 'inherit', width: '100%',
                        boxSizing: 'border-box',
                      }}
                    />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        disabled={docActing || detail.document.status === 'VERIFIED'}
                        onClick={() => reviewDocument('VERIFIED')}
                        style={{
                          padding: '8px 18px', borderRadius: 4, border: 'none',
                          background: docActing || detail.document.status === 'VERIFIED' ? T.surface2 : T.success,
                          color: docActing || detail.document.status === 'VERIFIED' ? T.textSec : '#fff',
                          fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                          cursor: docActing || detail.document.status === 'VERIFIED' ? 'default' : 'pointer',
                        }}
                      >
                        {docActing ? 'Saving…' : '✓ Verify Document'}
                      </button>
                      <button
                        disabled={docActing || detail.document.status === 'REJECTED' || !rejectedItem}
                        onClick={() => reviewDocument('REJECTED')}
                        title={!rejectedItem ? 'Select which item is affected first' : undefined}
                        style={{
                          padding: '8px 18px', borderRadius: 4,
                          border: `1px solid ${T.error}`,
                          background: 'none',
                          color: docActing || detail.document.status === 'REJECTED' || !rejectedItem ? T.textSec : T.error,
                          fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                          cursor: docActing || detail.document.status === 'REJECTED' || !rejectedItem ? 'default' : 'pointer',
                        }}
                      >
                        ✕ Reject Document
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Licenses & Permits */}
            <div>
              <SectionHead label="Licenses & Permits" T={T} />
              {!detail.licenses || detail.licenses.length === 0 ? (
                <p style={{ fontSize: 13, color: T.textSec, margin: 0 }}>No licenses submitted yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {detail.licenses.map(lic => {
                    const acting = licActing === lic.id;
                    const sc = LIC_STATUS_COLORS[lic.status];
                    return (
                      <div key={lic.id} style={{
                        border: `1px solid ${T.border}`, borderRadius: 4,
                        padding: 14, display: 'flex', flexDirection: 'column', gap: 12,
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: T.text }}>
                            {LICENSE_LABELS[lic.type] ?? lic.type}
                          </span>
                          <span style={{
                            fontSize: 11, fontWeight: 700, borderRadius: 999,
                            padding: '3px 10px', background: sc.bg, color: sc.text,
                          }}>
                            {lic.status}
                          </span>
                        </div>

                        <InfoGrid rows={[
                          ['License No.', lic.licenseNumber],
                          ['Submitted', fmtDate(lic.createdAt)],
                          ...(lic.expiresAt ? [['Expires', fmtDate(lic.expiresAt)] as [string, string]] : []),
                        ]} T={T} />

                        {lic.reviewNote && (
                          <div style={{ fontSize: 12, color: T.textSec }}>
                            Admin note: {lic.reviewNote}
                          </div>
                        )}

                        <DocImage label="License Image" url={lic.imageUrl} T={T} />

                        <div style={{ background: T.surface2, borderRadius: 4, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: T.textSec }}>Review Note (optional)</div>
                          <textarea
                            value={licReviewNotes[lic.id] ?? ''}
                            onChange={e => setLicReviewNotes(n => ({ ...n, [lic.id]: e.target.value }))}
                            placeholder="Add a note for the vendor (shown on rejection)…"
                            rows={2}
                            style={{
                              background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4,
                              padding: '8px 12px', color: T.text, fontSize: 13,
                              outline: 'none', resize: 'vertical', fontFamily: 'inherit', width: '100%',
                              boxSizing: 'border-box',
                            }}
                          />
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              disabled={acting || lic.status === 'VERIFIED'}
                              onClick={() => reviewLicense(lic.id, 'VERIFIED')}
                              style={{
                                padding: '8px 18px', borderRadius: 4, border: 'none',
                                background: acting || lic.status === 'VERIFIED' ? T.surface2 : T.success,
                                color: acting || lic.status === 'VERIFIED' ? T.textSec : '#fff',
                                fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                                cursor: acting || lic.status === 'VERIFIED' ? 'default' : 'pointer',
                              }}
                            >
                              {acting ? 'Saving…' : '✓ Verify'}
                            </button>
                            <button
                              disabled={acting || lic.status === 'REJECTED'}
                              onClick={() => reviewLicense(lic.id, 'REJECTED')}
                              style={{
                                padding: '8px 18px', borderRadius: 4,
                                border: `1px solid ${T.error}`, background: 'none',
                                color: acting || lic.status === 'REJECTED' ? T.textSec : T.error,
                                fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                                cursor: acting || lic.status === 'REJECTED' ? 'default' : 'pointer',
                              }}
                            >
                              ✕ Reject
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Plan change history */}
            <div>
              <SectionHead label="Plan Change History" T={T} />
              {!detail.planChanges || detail.planChanges.length === 0 ? (
                <p style={{ fontSize: 13, color: T.textSec, margin: 0 }}>No plan changes yet.</p>
              ) : (
                <div style={{ overflowX: 'auto', border: `1px solid ${T.border}`, borderRadius: 4 }}>
                  <table style={{ width: '100%', minWidth: 460, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: T.surface2 }}>
                        {['When', 'Change', 'Initiated by'].map(h => (
                          <th key={h} style={{ padding: '9px 14px', fontSize: 11, fontWeight: 700, color: T.textSec, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {detail.planChanges.map(pc => {
                        const upgrade = pc.fromTier === 'TIER_1' && pc.toTier === 'TIER_2';
                        return (
                          <tr key={pc.id} style={{ borderTop: `1px solid ${T.border}` }}>
                            <td style={{ padding: '10px 14px', fontSize: 12, color: T.textSec, whiteSpace: 'nowrap' }}>{fmtDateTime(pc.createdAt)}</td>
                            <td style={{ padding: '10px 14px', fontSize: 12, color: T.text, whiteSpace: 'nowrap' }}>
                              <span style={{ fontWeight: 600 }}>{tierLabel(pc.fromTier)}</span>
                              <span style={{ color: upgrade ? T.success : T.warning, fontWeight: 700 }}> → </span>
                              <span style={{ fontWeight: 600 }}>{tierLabel(pc.toTier)}</span>
                            </td>
                            <td style={{ padding: '10px 14px', fontSize: 12, color: T.textSec }}>
                              <span style={{
                                fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '2px 8px',
                                background: pc.initiatedBy === 'ADMIN' ? T.primaryTint : T.surface2,
                                color: pc.initiatedBy === 'ADMIN' ? T.primary : T.textSec,
                              }}>
                                {pc.initiatedBy === 'ADMIN' ? 'Admin' : 'Vendor'}
                              </span>
                              {pc.actor?.name && (
                                <span style={{ marginLeft: 6 }}>{pc.actor.name}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Account status actions */}
            <div style={{ borderTop: `1px solid ${T.border}`, paddingTop: 16 }}>
              <SectionHead label="Account Status" T={T} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {detail.approvalStatus === 'PENDING' && <>
                  <ActionButton label="Approve Account" color={T.success} textColor="#fff" onClick={() => setStatus(detail.id, 'APPROVED')} />
                  <ActionButton label="Reject Account" color="none" border={T.error} textColor={T.error} onClick={() => setStatus(detail.id, 'REJECTED')} />
                </>}
                {detail.approvalStatus === 'APPROVED' && (
                  <ActionButton label="Suspend Account" color="none" border={T.warning} textColor={T.warning} onClick={() => setStatus(detail.id, 'SUSPENDED')} />
                )}
                {(detail.approvalStatus === 'SUSPENDED' || detail.approvalStatus === 'REJECTED') && (
                  <ActionButton label="Reinstate Account" color={T.primary} textColor="#fff" onClick={() => setStatus(detail.id, 'APPROVED')} />
                )}
                {canDelete && (
                  <ActionButton label="Delete Account" color="none" border={T.error} textColor={T.error} onClick={() => openDeleteModal(detail.id, detail.businessName)} />
                )}
                <div style={{ flex: 1 }} />
                <ActionButton
                  label={catSaving ? 'Updating…' : 'Update Profile'}
                  color={T.primary}
                  textColor="#fff"
                  disabled={catSaving || !pendingCategory || pendingCategory === detail.category}
                  onClick={() => pendingCategory && changeCategory(pendingCategory)}
                />
                <div style={{ fontSize: 13, color: T.textSec, display: 'flex', alignItems: 'center', marginLeft: 4 }}>
                  Current: <Badge status={detail.approvalStatus} />
                </div>
              </div>
            </div>

          </div>
        )}
      </Modal>
    </>
  );
}

function TierPill({ tier, T }: { tier: Tier; T: Record<string, string> }) {
  const growth = tier === 'TIER_2';
  return (
    <span style={{
      fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
      borderRadius: 999, padding: '3px 9px',
      background: growth ? T.primaryTint : T.surface3,
      color: growth ? T.primary : T.textSec,
    }}>
      {growth ? 'Growth' : 'Starter'}
    </span>
  );
}

function SectionHead({ label, T }: { label: string; T: Record<string, string> }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 700, color: T.textSec, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10 }}>
      {label}
    </div>
  );
}

function InfoGrid({ rows, T }: { rows: [string, string][]; T: Record<string, string> }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {rows.map(([key, val]) => (
        <div key={key} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
          <span style={{ fontSize: 12, color: T.textSec, minWidth: 100, flexShrink: 0 }}>{key}</span>
          <span style={{ fontSize: 13, color: T.text, fontWeight: 600, wordBreak: 'break-word' }}>{val}</span>
        </div>
      ))}
    </div>
  );
}

function DocImage({ label, url, T }: { label: string; url: string; T: Record<string, string> }) {
  return (
    <div style={{ flex: 1 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: T.textSec, marginBottom: 6 }}>{label}</div>
      <a href={url} target="_blank" rel="noreferrer" style={{ display: 'block' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url} alt={label}
          style={{
            width: '100%', height: 140, objectFit: 'cover',
            borderRadius: 4, border: `1px solid ${T.border}`,
            display: 'block', cursor: 'zoom-in',
          }}
        />
        <div style={{ fontSize: 11, color: T.primary, marginTop: 4 }}>Open full size ↗</div>
      </a>
    </div>
  );
}

function ActionButton({
  label, color, border, textColor, onClick, disabled = false,
}: {
  label: string; color: string; border?: string; textColor: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        padding: '8px 16px', borderRadius: 4,
        border: border ? `1px solid ${border}` : 'none',
        background: color === 'none' ? 'transparent' : color,
        color: textColor, fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
        cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.45 : 1,
      }}
    >
      {label}
    </button>
  );
}
