import { Check, Copy, Download, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SourceRecord } from '../../db/database';

interface SourcePreviewModalProps {
  title: string;
  source?: SourceRecord | null;
  bundleMarkdown?: string | null;
  bundleFilename?: string;
  onClose: () => void;
}

export default function SourcePreviewModal({
  title,
  source,
  bundleMarkdown,
  bundleFilename = 'PROJECT_CONTEXT_BUNDLE.md',
  onClose,
}: SourcePreviewModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const isBundle = bundleMarkdown !== undefined && bundleMarkdown !== null;
  const isImage = Boolean(source && source.kind === 'binary' && source.mimeType.startsWith('image/') && source.blob);
  const textContent = isBundle ? bundleMarkdown : source?.extractedText ?? '';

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
      const blob = new Blob([bundleMarkdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = bundleFilename;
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
          <div className="modal-title">{title}</div>
          <button type="button" className="icon-btn icon-btn-sm" onClick={onClose} aria-label="Đóng">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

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
