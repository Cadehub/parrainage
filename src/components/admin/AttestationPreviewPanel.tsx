'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Download,
  ExternalLink,
  FileText,
  Maximize2,
} from 'lucide-react';
import type { ParticipantLangue } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { useLanguage } from '@/components/providers/LanguageProvider';

export interface PreviewFilleulOption {
  filleulId: string;
  filleulName: string;
  parrainName: string;
}

interface AttestationPreviewPanelProps {
  assignedOptions?: PreviewFilleulOption[];
  selectedFilleulId?: string;
  onSelectFilleulId?: (id: string) => void;
  docLocale?: ParticipantLangue;
  showManageLink?: boolean;
}

export function AttestationPreviewPanel({
  assignedOptions = [],
  selectedFilleulId,
  onSelectFilleulId,
  docLocale = 'FR',
  showManageLink = false,
}: AttestationPreviewPanelProps) {
  const { dict } = useLanguage();
  const [internalSelectedId, setInternalSelectedId] = useState('');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const activeId = selectedFilleulId ?? internalSelectedId;
  const setActiveId = onSelectFilleulId ?? setInternalSelectedId;

  const { inlineUrl, downloadUrl } = useMemo(() => {
    if (activeId) {
      return {
        inlineUrl: `/api/admin/attestation/${encodeURIComponent(activeId)}?locale=${docLocale}&inline=1`,
        downloadUrl: `/api/admin/attestation/${encodeURIComponent(activeId)}?locale=${docLocale}`,
      };
    }
    return {
      inlineUrl: `/api/admin/attestation/preview?locale=${docLocale}`,
      downloadUrl: `/api/admin/attestation/preview?locale=${docLocale}&download=1`,
    };
  }, [activeId, docLocale]);

  return (
    <section className="rounded-panel border border-surface-border bg-white shadow-subtle">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-surface-border px-6 py-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-bordeaux-light text-bordeaux-primary">
            <FileText className="h-4 w-4" strokeWidth={1.6} />
          </span>
          <div>
            <h2 className="font-serif text-lg font-medium text-ink">
              {dict.admin.attestationPreviewTitle}
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {dict.admin.attestationPreviewSubtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setFullscreenOpen(true)}
          >
            <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>{dict.admin.attestationPreviewFullscreen}</span>
          </Button>
          <a
            href={inlineUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-control border border-surface-border bg-white px-3 text-xs font-medium text-ink transition-colors hover:bg-surface-secondary"
          >
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>{dict.admin.attestationPreviewOpenTab}</span>
          </a>
          <a
            href={downloadUrl}
            className="inline-flex h-9 items-center gap-1.5 rounded-control bg-bordeaux-primary px-3.5 text-xs font-medium text-white transition-colors hover:bg-bordeaux-institutional"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>{dict.admin.attestationPreviewDownload}</span>
          </a>
        </div>
      </div>

      <div className="p-6">
        {assignedOptions.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <label
              htmlFor="attestation-preview-select"
              className="text-xs font-medium text-ink-secondary"
            >
              {dict.admin.attestationPreviewSelectLabel}
            </label>
            <Select
              id="attestation-preview-select"
              value={activeId}
              onChange={(e) => setActiveId(e.target.value)}
              className="h-10 w-full max-w-md text-xs"
            >
              <option value="">{dict.admin.attestationPreviewTemplateOption}</option>
              {assignedOptions.map((opt) => (
                <option key={opt.filleulId} value={opt.filleulId}>
                  {opt.filleulName} → {opt.parrainName}
                </option>
              ))}
            </Select>
          </div>
        )}

        {/* Live A4 Landscape PDF Viewer */}
        <div className="mx-auto max-w-4xl overflow-hidden rounded-card border border-bordeaux-primary/20 bg-surface-secondary/70">
          <iframe
            key={inlineUrl}
            src={`${inlineUrl}#view=Fit&toolbar=0&navpanes=0&scrollbar=0`}
            title={dict.admin.attestationPreviewIframeTitle}
            className="aspect-[1.414/1] w-full min-h-[340px] border-0 bg-white"
          />
        </div>

        {showManageLink && (
          <div className="mt-4 flex justify-end">
            <Link
              href="/admin/attestations"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-bordeaux-primary hover:text-bordeaux-institutional"
            >
              <span>{dict.admin.attestationPreviewManageLink}</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
            </Link>
          </div>
        )}
      </div>

      {/* Fullscreen PDF Preview Modal */}
      <Modal
        open={fullscreenOpen}
        onClose={() => setFullscreenOpen(false)}
        title={dict.admin.attestationPreviewModalTitle}
        maxWidthClass="max-w-5xl"
      >
        <div className="space-y-4">
          <div className="overflow-hidden rounded-card border border-surface-border bg-surface-secondary">
            <iframe
              key={`modal-${inlineUrl}`}
              src={`${inlineUrl}#view=Fit`}
              title={dict.admin.attestationPreviewIframeTitle}
              className="h-[72vh] w-full border-0 bg-white"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2.5 border-t border-surface-border pt-3">
            <a
              href={inlineUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-control border border-surface-border bg-white px-4 text-xs font-medium text-ink hover:bg-surface-secondary"
            >
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{dict.admin.attestationPreviewOpenTab}</span>
            </a>
            <a
              href={downloadUrl}
              className="inline-flex h-10 items-center gap-1.5 rounded-control bg-bordeaux-primary px-4 text-xs font-medium text-white hover:bg-bordeaux-institutional"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{dict.admin.attestationPreviewDownload}</span>
            </a>
          </div>
        </div>
      </Modal>
    </section>
  );
}
