import { Check, Copy, Download, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { BundleShard } from '../../core/bundler';
import type { SourceRecord } from '../../db/database';

interface SourcePreviewModalProps {
  title: string;
  source?: SourceRecord | null;
  bundleMarkdown?: string | null;
  bundleFilename?: string;
  bundleShards?: BundleShard[];
  onClose: () => void;
}

function formatCompactKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 10 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export default function SourcePreviewModal({
  title,
  source,
  bundleMarkdown,
  bundleFilename = 'PROJECT_CONTEXT_BUNDLE.md',
  bundleShards,
  onClose,
}: SourcePreviewModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeShardIndex, setActiveShardIndex] = useState(0);

  const hasMultiShards = Boolean(bundleShards && bundleShards.length > 1);
  const safeShardIndex =
    bundleShards && bundleShards.length > 0
      ? Math.min(activeShardIndex, bundleShards.length - 1)
      : 0;
  const activeShard = bundleShards && bundleShards.length > 0 ? bundleShards[safeShardIndex] : null;

  const isBundle = Boolean(activeShard) || (bundleMarkdown !== undefined && bundleMarkdown !== null);
  const isImage = Boolean(
    source && source.kind === 'binary' && source.mimeType.startsWith('image/') && source.blob,
  );
  const textContent = activeShard
    ? activeShard.markdown
    : isBundle
      ? (bundleMarkdown ?? '')
      : (source?.extractedText ?? '');
  const activeDownloadName = activeShard?.filename ?? bundleFilename;
  const totalBundleBytes = bundleShards
    ? bundleShards.reduce((sum, shard) => sum + shard.bytes, 0)
    : 0;

  useEffect(() => {
    setActiveShardIndex(0);
  }, [bundleShards?.length]);

  useEffect(() => {
    if (!isImage || !source?.blob) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(source.blob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [isImage, source]);

  const handleCopy = async () => {
    if (!textContent) return;
    await navigator.clipboard.writeText(textContent).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (isBundle) {
      const blob = new Blob([textContent], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeDownloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }

    if (source?.blob) {
      const url = URL.createObjectURL(source.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = source.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">{hasMultiShards ? activeDownloadName : title}</div>
          <button type="button" className="icon-btn icon-btn-sm" onClick={onClose} aria-label="Đóng">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {hasMultiShards && bundleShards && (
          <div className="shard-tabs-block">
            <div className="shard-tabs" role="tablist" aria-label="Các phần bundle">
              {bundleShards.map((shard, idx) => {
                const selected = idx === safeShardIndex;
                return (
                  <button
                    key={shard.filename}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`shard-tab ${selected ? 'active' : ''}`}
                    onClick={() => {
                      setActiveShardIndex(idx);
                      setCopied(false);
                    }}
                  >
                    Phần {shard.index} · {formatCompactKb(shard.bytes)}
                  </button>
                );
              })}
            </div>
            <div className="meta-text">
              Tự chia {bundleShards.length} tệp (≤ 250 KB/tệp) · Tổng {formatCompactKb(totalBundleBytes)}
            </div>
          </div>
        )}

        {!hasMultiShards && activeShard && (
          <div className="meta-text">
            {activeShard.filename} · {formatCompactKb(activeShard.bytes)} ·{' '}
            {activeShard.chars.toLocaleString('vi-VN')} ký tự
          </div>
        )}

        {source && (
          <div className="meta-text">
            {source.kind === 'docx' ? 'DOCX' : source.kind === 'binary' ? source.mimeType : 'Text'} ·{' '}
            {(source.size / 1024).toFixed(1)} KB
            {source.extractedText && ` · ${source.extractedText.length.toLocaleString('vi-VN')} ký tự`}
          </div>
        )}

        {isImage && imageUrl ? (
          <img className="preview-image" src={imageUrl} alt={source?.name ?? 'preview'} />
        ) : source?.kind === 'binary' ? (
          <div className="notice notice-info">
            File nhị phân sẽ được đính kèm riêng cùng bundle khi tạo cuộc trò chuyện mới.
          </div>
        ) : (
          <pre className="code-preview">{textContent || '(Trống)'}</pre>
        )}

        <div className="modal-footer">
          {textContent && (
            <button type="button" className="btn btn-surface btn-sm" onClick={handleCopy}>
              {copied ? <Check size={14} strokeWidth={1.75} /> : <Copy size={14} strokeWidth={1.75} />}
              {copied ? 'Đã copy' : 'Copy'}
            </button>
          )}
          {(isBundle || source?.blob) && (
            <button type="button" className="btn btn-surface btn-sm" onClick={handleDownload}>
              <Download size={14} strokeWidth={1.75} />
              Tải xuống
            </button>
          )}
          <button type="button" className="btn btn-cta btn-sm" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
