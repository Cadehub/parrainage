'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { RefreshCw, Save } from 'lucide-react';
import type { ParticipantLangue, PlatformSettings } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { AdminUsersManager } from '@/components/admin/AdminUsersManager';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';

export default function AdminSettingsPage() {
  const router = useRouter();
  const { dict } = useLanguage();
  const { setSettings } = useSettings();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<PlatformSettings | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/settings');
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.settings) {
        const msg = json?.error?.message ?? dict.admin.loadError;
        setLoadError(msg);
        toast.error(msg);
        return;
      }
      const loaded = json.settings as PlatformSettings;
      setForm(loaded);
      setSettings(loaded);
    } catch {
      setLoadError(dict.search.networkErrorDesc);
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setLoading(false);
    }
  }, [setSettings, dict.admin.loadError, dict.search.networkErrorDesc]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform_name_fr: form.platform_name_fr,
          platform_name_en: form.platform_name_en,
          academic_year: form.academic_year,
          institution_header_fr: form.institution_header_fr,
          institution_header_en: form.institution_header_en,
          department_header_fr: form.department_header_fr,
          department_header_en: form.department_header_en,
          attestation_subtitle_fr: form.attestation_subtitle_fr,
          attestation_subtitle_en: form.attestation_subtitle_en,
          attestation_city: form.attestation_city,
          signature_left_title_fr: form.signature_left_title_fr,
          signature_left_title_en: form.signature_left_title_en,
          signature_right_title_fr: form.signature_right_title_fr,
          signature_right_title_en: form.signature_right_title_en,
          seal_label: form.seal_label,
          contact_email: form.contact_email ?? '',
          contact_phone: form.contact_phone ?? '',
          contact_location: form.contact_location ?? '',
          intro_text_fr: form.intro_text_fr ?? '',
          intro_text_en: form.intro_text_en ?? '',
          default_language: form.default_language,
          logo_iut_url: form.logo_iut_url,
          logo_gi_url: form.logo_gi_url,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.saveError);
        return;
      }
      const updated = json.settings as PlatformSettings;
      setForm(updated);
      setSettings(updated);
      router.refresh();
      toast.success(dict.admin.settingsSaved);
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminShell>
      <div>
        <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
          {dict.admin.settingsTitle}
        </h1>
        <p className="mt-3 text-sm text-ink-secondary">{dict.admin.settingsSubtitle}</p>
      </div>

      {loading ? (
        <div className="mt-8 space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : loadError || !form ? (
        <div className="mt-8 rounded-panel border border-[#FECACA] bg-[#FEF2F2] p-6">
          <p className="text-sm text-[#991B1B]">{loadError ?? dict.admin.loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadSettings}
            className="mt-4"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>{dict.common.refresh}</span>
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSave} className="mt-8 space-y-6">
          {/* Official Logos Preview & Configuration */}
          <section className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
            <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
              {dict.admin.settingsLogosTitle}
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              {dict.admin.settingsLogosDesc}
            </p>
            <div className="mt-4">
              <OfficialLogos
                size="lg"
                surface="framed"
                logoIutUrl={form.logo_iut_url}
                logoGiUrl={form.logo_gi_url}
              />
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsLogoIutLabel}
                </label>
                <Input
                  value={form.logo_iut_url}
                  onChange={(e) => setForm({ ...form, logo_iut_url: e.target.value })}
                  required
                  className="mt-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsLogoGiLabel}
                </label>
                <Input
                  value={form.logo_gi_url}
                  onChange={(e) => setForm({ ...form, logo_gi_url: e.target.value })}
                  required
                  className="mt-1 font-mono text-xs"
                />
              </div>
            </div>
          </section>

          {/* General Identity */}
          <section className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
            <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
              {dict.admin.settingsIdentityTitle}
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsPlatformNameFr}
                </label>
                <Input
                  value={form.platform_name_fr}
                  onChange={(e) => setForm({ ...form, platform_name_fr: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsPlatformNameEn}
                </label>
                <Input
                  value={form.platform_name_en}
                  onChange={(e) => setForm({ ...form, platform_name_en: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsAcademicYear}
                </label>
                <Input
                  value={form.academic_year}
                  onChange={(e) => setForm({ ...form, academic_year: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsDefaultLang}
                </label>
                <Select
                  value={form.default_language}
                  onChange={(e) =>
                    setForm({ ...form, default_language: e.target.value as ParticipantLangue })
                  }
                  className="mt-1"
                >
                  <option value="FR">{dict.common.langFr}</option>
                  <option value="EN">{dict.common.langEn}</option>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsIntroFr}
                </label>
                <Textarea
                  value={form.intro_text_fr ?? ''}
                  onChange={(e) => setForm({ ...form, intro_text_fr: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsIntroEn}
                </label>
                <Textarea
                  value={form.intro_text_en ?? ''}
                  onChange={(e) => setForm({ ...form, intro_text_en: e.target.value })}
                  className="mt-1"
                />
              </div>
            </div>
          </section>

          {/* Attestation Configuration */}
          <section className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
            <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
              {dict.admin.settingsAttestationTitle}
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsInstHeaderFr}
                </label>
                <Input
                  value={form.institution_header_fr}
                  onChange={(e) => setForm({ ...form, institution_header_fr: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsInstHeaderEn}
                </label>
                <Input
                  value={form.institution_header_en}
                  onChange={(e) => setForm({ ...form, institution_header_en: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsDeptHeaderFr}
                </label>
                <Input
                  value={form.department_header_fr}
                  onChange={(e) => setForm({ ...form, department_header_fr: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsDeptHeaderEn}
                </label>
                <Input
                  value={form.department_header_en}
                  onChange={(e) => setForm({ ...form, department_header_en: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsAttSubFr}
                </label>
                <Input
                  value={form.attestation_subtitle_fr}
                  onChange={(e) => setForm({ ...form, attestation_subtitle_fr: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsAttSubEn}
                </label>
                <Input
                  value={form.attestation_subtitle_en}
                  onChange={(e) => setForm({ ...form, attestation_subtitle_en: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsSigLeftFr}
                </label>
                <Input
                  value={form.signature_left_title_fr}
                  onChange={(e) => setForm({ ...form, signature_left_title_fr: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsSigLeftEn}
                </label>
                <Input
                  value={form.signature_left_title_en}
                  onChange={(e) => setForm({ ...form, signature_left_title_en: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsSigRightFr}
                </label>
                <Input
                  value={form.signature_right_title_fr}
                  onChange={(e) => setForm({ ...form, signature_right_title_fr: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsSigRightEn}
                </label>
                <Input
                  value={form.signature_right_title_en}
                  onChange={(e) => setForm({ ...form, signature_right_title_en: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsCity}
                </label>
                <Input
                  value={form.attestation_city}
                  onChange={(e) => setForm({ ...form, attestation_city: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsSealLabel}
                </label>
                <Input
                  value={form.seal_label}
                  onChange={(e) => setForm({ ...form, seal_label: e.target.value })}
                  required
                  className="mt-1"
                />
              </div>
            </div>
          </section>

          {/* Institutional Contact */}
          <section className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
            <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
              {dict.admin.settingsContactTitle}
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsEmail}
                </label>
                <Input
                  type="email"
                  value={form.contact_email ?? ''}
                  onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsPhone}
                </label>
                <Input
                  value={form.contact_phone ?? ''}
                  onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.settingsLocation}
                </label>
                <Input
                  value={form.contact_location ?? ''}
                  onChange={(e) => setForm({ ...form, contact_location: e.target.value })}
                  className="mt-1"
                />
              </div>
            </div>
          </section>

          <div className="flex justify-end">
            <Button type="submit" size="lg" disabled={saving}>
              <Save className="h-4 w-4" strokeWidth={1.6} />
              <span>{saving ? dict.common.saving : dict.common.save}</span>
            </Button>
          </div>
        </form>
      )}

      <AdminUsersManager />
    </AdminShell>
  );
}
