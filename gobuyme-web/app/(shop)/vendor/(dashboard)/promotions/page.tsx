'use client';

import { useState, useEffect, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/Confirm';
import ImageRepositionModal from '@/components/ui/ImageRepositionModal';
import { positionStyle } from '@/lib/imagePosition';
import api from '@/services/api';
import { useAutoTour } from '@/components/tour/useTour';
import { HelpNote, TourHelpButton } from '@/components/tour/HelpBits';
import { uploadToCloudinary } from '@/services/cloudinary';

interface Promo { id: string; title: string; description?: string; imageUrl?: string; imagePosition?: string | null; code?: string | null; isActive: boolean; expiresAt?: string; approvalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED'; rejectionReason?: string | null; }

export default function VendorPromotionsPage() {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const fileRef   = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [promos, setPromos] = useState<Promo[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', imageUrl: '', imagePosition: '', expiresAt: '' });
  const [imgBusy, setImgBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [tier, setTier] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  // Which saved promo (or the form's draft image) is being repositioned.
  const [repositionTarget, setRepositionTarget] = useState<'form' | Promo | null>(null);

  useEffect(() => {
    Promise.all([
      api.get('/vendors/me/promotions'),
      api.get('/vendors/me'),
    ]).then(([pRes, vRes]) => {
      setPromos(pRes.data.data ?? []);
      setTier(vRes.data.data?.commissionTier ?? null);
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setCropFile(file);
  };

  const savePromoPosition = async (promo: Promo, position: string) => {
    try {
      await api.patch(`/vendors/me/promotions/${promo.id}/position`, { imagePosition: position });
      setPromos(prev => prev.map(p => p.id === promo.id ? { ...p, imagePosition: position } : p));
      toast('Position saved', 'success');
    } catch { toast('Could not save position', 'error'); }
  };

  const uploadCroppedImage = async ({ file, position }: { file?: File; position: string }) => {
    setCropFile(null);
    if (!file) return;
    setImgBusy(true);
    try {
      const url = await uploadToCloudinary(file, 'vendor-promotions');
      setForm(f => ({ ...f, imageUrl: url, imagePosition: position }));
      toast('Image uploaded', 'success');
    } catch (err: any) { toast(err?.message || 'Upload failed', 'error'); }
    finally { setImgBusy(false); }
  };

  const reload = async () => {
    try { const r = await api.get('/vendors/me/promotions'); setPromos(r.data.data ?? []); } catch {}
  };

  const openNew = () => {
    setEditId(null);
    setForm({ title: '', description: '', imageUrl: '', imagePosition: '', expiresAt: '' });
    setModal(true);
  };

  const openEdit = (p: Promo) => {
    setEditId(p.id);
    setForm({ title: p.title, description: p.description ?? '', imageUrl: p.imageUrl ?? '', imagePosition: p.imagePosition ?? '', expiresAt: '' });
    setModal(true);
  };

  const save = async () => {
    if (!form.title) { toast('Title required', 'error'); return; }
    if (!form.imageUrl) { toast('Please add a promotion image', 'error'); return; }
    setSaving(true);
    try {
      const body = { title: form.title, imageUrl: form.imageUrl, imagePosition: form.imagePosition || undefined };
      const { data } = editId
        ? await api.patch(`/vendors/me/promotions/${editId}`, body)
        : await api.post('/vendors/me/promotions', body);
      setModal(false);
      setEditId(null);
      await reload();
      toast(data?.message ?? 'Submitted for review', 'success');
    } catch (e: any) {
      toast(e?.response?.data?.message ?? 'Save failed', 'error');
    } finally { setSaving(false); }
  };

  const toggle = async (id: string) => {
    try {
      await api.patch(`/vendors/me/promotions/${id}/toggle`);
      await reload(); // only one card can be live, so other cards may have switched off
    } catch (e: any) { toast(e?.response?.data?.message ?? 'Update failed', 'error'); }
  };

  const del = async (id: string) => {
    if (!(await confirmDialog('Delete this promotion?', { confirmLabel: 'Delete' }))) return;
    try {
      await api.delete(`/vendors/me/promotions/${id}`);
      setPromos(prev => prev.filter(p => p.id !== id));
      toast('Deleted', 'info');
    } catch { toast('Delete failed', 'error'); }
  };

  useAutoTour('vendor.promotions', !loading && tier !== null && !modal);

  const howItWorks = (
    <HelpNote title="How a promo card works" style={{ marginBottom: 20 }}>
      Your card appears in the carousel at the top of the customer home screen and opens your store when tapped. GoBuyMe reviews each card first. Once approved, switch it on. One card is live at a time, and editing a card sends it back for review.
    </HelpNote>
  );

  if (tier === 'TIER_1') return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 28 }}>
        <h1 className="t-page">Promotions</h1>
        <TourHelpButton tourId="vendor.promotions" />
      </div>
      {howItWorks}
      <div className="card card-pad" style={{ textAlign: 'center', padding: 48 }} data-tour="promos.plan">
        <div style={{ fontSize: 56, marginBottom: 20 }}>🔒</div>
        <h3 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>Promotions are a Tier 2 Feature</h3>
        <p className="muted" style={{ fontSize: 14, marginBottom: 24 }}>Upgrade to Tier 2 to unlock promotional cards and reach more customers.</p>
        <a href="/vendor/settings" className="btn btn-primary">Upgrade to Tier 2 →</a>
      </div>
    </div>
  );

  return (
    <div>
      <div className="between" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h1 className="t-page">Promotions</h1>
          <TourHelpButton tourId="vendor.promotions" />
        </div>
        <button className="btn btn-primary" data-tour="promos.add" onClick={openNew}>+ New Promotion</button>
      </div>
      {howItWorks}

      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {[...Array(3)].map((_, i) => <div key={i} className="sk" style={{ height: 200 }} />)}
        </div>
      ) : promos.length === 0 ? (
        <div className="empty"><div className="emoji">🎁</div><h3>No promotions</h3><p>Create your first promotion to attract more customers.</p><button className="btn btn-primary" style={{ marginTop: 20 }} onClick={openNew}>+ New Promotion</button></div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {promos.map(p => (
            <div key={p.id} className="card" style={{ overflow: 'hidden', opacity: p.isActive || p.approvalStatus !== 'APPROVED' ? 1 : .75 }}>
              {p.imageUrl ? <img src={p.imageUrl} alt="" style={{ width: '100%', height: 160, objectFit: 'cover', ...positionStyle(p.imagePosition) }} /> : <div style={{ width: '100%', height: 160, background: 'linear-gradient(135deg, var(--brand-tint), var(--surface2))', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 48 }}>🎁</div>}
              <div style={{ padding: 16 }}>
                <div className="between" style={{ marginBottom: 8 }}>
                  <span style={{ fontWeight: 700 }}>{p.title}</span>
                  <label className="switch" style={{ transform: 'scale(.85)' }}><input type="checkbox" checked={p.isActive} disabled={!p.isActive && p.approvalStatus !== 'APPROVED'} title={p.approvalStatus !== 'APPROVED' ? 'Available once approved' : undefined} onChange={() => toggle(p.id)} /><span className="track" /></label>
                </div>
                <div style={{ marginBottom: 8, fontSize: 12, fontWeight: 700, color: p.approvalStatus === 'APPROVED' ? 'var(--success, #1A9E5F)' : p.approvalStatus === 'REJECTED' ? 'var(--danger, #E23B3B)' : '#F5A623' }}>
                  {p.approvalStatus === 'APPROVED' ? (p.isActive ? 'Approved · Live' : 'Approved · Off') : p.approvalStatus === 'REJECTED' ? 'Rejected' : 'In review'}
                </div>
                {p.approvalStatus === 'REJECTED' && <p style={{ fontSize: 12, marginBottom: 10, color: 'var(--danger, #E23B3B)' }}>Not approved{p.rejectionReason ? ': ' + p.rejectionReason : '.'} Edit it and resubmit.</p>}
                {p.approvalStatus === 'PENDING' && <p className="muted" style={{ fontSize: 12, marginBottom: 10 }}>Waiting for admin approval. You can switch it on once approved.</p>}
                {p.description && <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{p.description}</p>}
                <div style={{ display: 'flex', gap: 8 }}>
                  {p.imageUrl && <button className="btn btn-ghost btn-sm" onClick={() => setRepositionTarget(p)}>✥ Reposition</button>}
                  <button className="btn btn-ghost btn-sm" onClick={() => openEdit(p)}>{p.approvalStatus === 'REJECTED' ? '✎ Edit & Resubmit' : '✎ Edit'}</button>
                  <button className="btn btn-danger btn-sm" onClick={() => del(p.id)}>Delete</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal && (
        <div className="modal-overlay" onClick={() => setModal(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-head"><h3>{editId ? 'Edit Promotion' : 'New Promotion'}</h3><button onClick={() => setModal(false)}>✕</button></div>
            <div className="modal-body">
              <input ref={fileRef}   type="file" accept="image/*"                      style={{ display: 'none' }} onChange={handleImageFile} />
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleImageFile} />

              <div className="form-group"><label className="label">Title *</label><input className="input" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} /></div>
              <div className="form-group"><label className="label">Description</label><textarea className="textarea" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} /></div>

              {/* Image upload */}
              <div className="form-group">
                <label className="label">Promotion Image <span className="muted" style={{ fontSize: 11 }}>(1080×580 px, 1.86:1)</span></label>
                <div style={{ width: '100%', height: 120, borderRadius: 4, border: '1.5px dashed var(--line)', background: 'var(--surface2)', overflow: 'hidden', marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
                  {imgBusy ? (
                    <span className="spin" style={{ borderColor: 'var(--line)', borderTopColor: 'var(--brand)', width: 24, height: 24 }} />
                  ) : form.imageUrl ? (
                    <>
                      <img src={form.imageUrl} alt="promo" style={{ width: '100%', height: '100%', objectFit: 'cover', ...positionStyle(form.imagePosition) }} />
                      <button onClick={() => setForm(f => ({ ...f, imageUrl: '' }))} style={{ position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: '50%', background: 'rgba(0,0,0,.55)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
                    </>
                  ) : (
                    <div style={{ textAlign: 'center', color: 'var(--muted)' }}>
                      <div style={{ fontSize: 24, marginBottom: 4 }}>🖼️</div>
                      <div style={{ fontSize: 11 }}>No image</div>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ flex: 1 }} disabled={imgBusy} onClick={() => fileRef.current?.click()}>📁 Choose File</button>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ flex: 1 }} disabled={imgBusy} onClick={() => cameraRef.current?.click()}>📷 Camera</button>
                  {form.imageUrl && <button type="button" className="btn btn-ghost btn-sm" style={{ flex: 1 }} disabled={imgBusy} onClick={() => setRepositionTarget('form')}>✥ Reposition</button>}
                </div>
              </div>

              <div className="form-group"><label className="label">Expires At</label><input className="input" type="datetime-local" value={form.expiresAt} onChange={e => setForm(f => ({ ...f, expiresAt: e.target.value }))} /></div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setModal(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={save} disabled={saving || imgBusy}>{saving ? <><span className="spin" />Saving…</> : editId ? 'Save & Resubmit' : 'Submit for Review'}</button>
            </div>
          </div>
        </div>
      )}

      <ImageRepositionModal
        file={cropFile}
        aspect={1080 / 580}
        onCancel={() => setCropFile(null)}
        onConfirm={uploadCroppedImage}
      />
      <ImageRepositionModal
        src={repositionTarget === 'form' ? form.imageUrl : repositionTarget?.imageUrl ?? null}
        position={repositionTarget === 'form' ? form.imagePosition : repositionTarget?.imagePosition}
        aspect={1080 / 580}
        onCancel={() => setRepositionTarget(null)}
        onConfirm={({ position }) => {
          const target = repositionTarget;
          setRepositionTarget(null);
          if (target === 'form') setForm(f => ({ ...f, imagePosition: position }));
          else if (target) void savePromoPosition(target, position);
        }}
      />
    </div>
  );
}
