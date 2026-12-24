import { useState, useEffect, useRef, useCallback } from 'react';
import { X, ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CuratedFile, SimilarGroup } from '../types';

function ScoreBar({ value, label }: { value: number; label: string }) {
  const color = value >= 70 ? 'bg-green-500' : value >= 40 ? 'bg-yellow-500' : 'bg-red-500';
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-24 text-muted-foreground truncate shrink-0">{label}</span>
      <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden min-w-0">
        <div className={cn('h-full rounded-full', color)} style={{ width: `${value}%` }} />
      </div>
      <span className="w-7 text-right font-mono text-muted-foreground shrink-0">{value}</span>
    </div>
  );
}

interface ComparisonModalProps {
  group: SimilarGroup;
  onClose: () => void;
  onSelectBest: (assetId: string) => void;
}

export function ComparisonModal({ group, onClose, onSelectBest }: ComparisonModalProps) {
  const [focusIndex, setFocusIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const files = group.files;
  const focusedFile = files[focusIndex];

  const next = useCallback(() => setFocusIndex((i) => (i + 1) % files.length), [files.length]);
  const prev = useCallback(() => setFocusIndex((i) => (i - 1 + files.length) % files.length), [files.length]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [focusIndex]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Controls keep their own keys: Enter presses a button, arrows move the slider
      const target = e.target as HTMLElement;
      if (target.closest('input')) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { next(); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { prev(); return; }
      if (e.key === 'Enter' && focusedFile && !target.closest('button')) { handleSelectBest(focusedFile.assetId); return; }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [next, prev, focusedFile]);

  const handleSelectBest = (assetId: string) => {
    onSelectBest(assetId);
    onClose();
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (zoom <= 1) return;
    e.preventDefault();
    setIsDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !dragStart.current) return;
    setPan({
      x: dragStart.current.panX + (e.clientX - dragStart.current.x),
      y: dragStart.current.panY + (e.clientY - dragStart.current.y),
    });
  };

  const onMouseUp = () => {
    setIsDragging(false);
    dragStart.current = null;
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.2 : 0.2;
    setZoom((z) => Math.min(4, Math.max(1, z + delta)));
  };

  const isBest = focusedFile?.assetId === group.bestFileAssetId;

  return (
    <Dialog
      title="Compare Similar Images"
      onClose={onClose}
      hideHeader
      focusPanel
      className="inset-0 h-screen max-h-none w-screen max-w-none translate-x-0 translate-y-0 rounded-none border-0"
      bodyClassName="flex flex-col overflow-hidden p-0"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 bg-black text-white shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-medium text-sm">Compare Similar Images</span>
          <Badge variant="secondary" className="text-xs">{files.length} images</Badge>
          <span className="text-xs text-white/70">{focusIndex + 1} / {files.length}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-white/70">← → to navigate · Enter to select · Esc to close</span>
          <Button variant="ghost" size="icon" className="text-white h-8 w-8" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Main content */}
      <div className="flex flex-1 min-h-0 gap-0">
        {/* Image area */}
        <div
          className="flex-1 relative overflow-hidden flex items-center justify-center bg-black select-none"
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={onMouseUp}
          onWheel={onWheel}
          style={{ cursor: zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'default' }}
        >
          {focusedFile && (
            <img
              src={`asset://${focusedFile.filePath}`}
              alt={focusedFile.fileName}
              className="max-w-full max-h-full object-contain transition-transform"
              style={{
                transform: `scale(${zoom}) translate(${pan.x / zoom}px, ${pan.y / zoom}px)`,
                transformOrigin: 'center center',
                pointerEvents: 'none',
              }}
              draggable={false}
            />
          )}

          {/* Navigation arrows */}
          {files.length > 1 && (
            <>
              <button
                onClick={prev}
                aria-label="Previous image"
                className="inline-flex items-center justify-center absolute left-3 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white rounded-full p-2 transition-colors"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                onClick={next}
                aria-label="Next image"
                className="inline-flex items-center justify-center absolute right-3 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white rounded-full p-2 transition-colors"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {/* Zoom indicator */}
          {zoom > 1 && (
            <div className="absolute top-3 left-3 bg-black/60 text-white text-xs px-2 py-1 rounded">
              {Math.round(zoom * 100)}%
            </div>
          )}
        </div>

        {/* Side panel */}
        <div className="w-72 bg-background border-l flex flex-col overflow-y-auto shrink-0">
          {/* Focused file info */}
          {focusedFile && (
            <div className="p-4 border-b">
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="min-w-0">
                  <p className="font-medium text-sm truncate">{focusedFile.fileName}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {(focusedFile.fileSizeBytes / 1024 / 1024).toFixed(1)} MB
                    {focusedFile.width > 0 && ` · ${focusedFile.width}×${focusedFile.height}`}
                  </p>
                </div>
                {isBest && (
                  <Badge className="bg-green-500 text-white text-xs shrink-0">Best</Badge>
                )}
              </div>

              <div className="space-y-1 mb-4">
                <ScoreBar value={focusedFile.scores.overall} label="Overall" />
                <ScoreBar value={focusedFile.scores.technicalQuality} label="Technical" />
                <ScoreBar value={focusedFile.scores.composition} label="Composition" />
                <ScoreBar value={focusedFile.scores.subjectQuality} label="Subject" />
                <ScoreBar value={focusedFile.scores.editPotential} label="Edit potential" />
              </div>

              {focusedFile.explanation && (
                <p className="text-xs text-muted-foreground mb-4 leading-relaxed">{focusedFile.explanation}</p>
              )}

              <div className="flex gap-2">
                <Button
                  className="flex-1 text-xs h-8 bg-green-600 hover:bg-green-700"
                  onClick={() => handleSelectBest(focusedFile.assetId)}
                >
                  <Star className="h-3.5 w-3.5 mr-1" /> Select as Best
                </Button>
              </div>

              {focusedFile.reasonTags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-3">
                  {focusedFile.reasonTags.slice(0, 5).map((tag) => (
                    <Badge key={tag} variant="outline" className="text-[10px] py-0">{tag}</Badge>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Thumbnail strip */}
          <div className="p-3">
            <p className="text-xs text-muted-foreground mb-2">All images in group</p>
            <div className="space-y-2">
              {files.map((file, idx) => (
                <button
                  key={file.assetId}
                  onClick={() => setFocusIndex(idx)}
                  aria-current={idx === focusIndex}
                  className={cn(
                    'w-full flex items-center gap-2 p-2 rounded-md text-left transition-colors',
                    idx === focusIndex
                      ? 'bg-primary/10 ring-1 ring-primary'
                      : 'hover:bg-muted'
                  )}
                >
                  <img
                    src={`asset://${file.filePath}`}
                    alt={file.fileName}
                    className="w-12 h-10 object-cover rounded shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs truncate font-medium">{file.fileName}</p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className={cn(
                        'text-[10px] font-bold',
                        file.scores.overall >= 70 ? 'text-green-600' :
                        file.scores.overall >= 40 ? 'text-yellow-600' : 'text-red-600'
                      )}>{file.scores.overall}</span>
                      {file.assetId === group.bestFileAssetId && (
                        <Badge className="text-[9px] bg-green-500 py-0 px-1">Best</Badge>
                      )}
                      {file.wasReviewedByAI && (
                        <Badge variant="outline" className="text-[9px] py-0 px-1 text-violet-600">AI</Badge>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Zoom controls */}
          <div className="p-3 border-t mt-auto">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Zoom</span>
              <input
                type="range" aria-label="Zoom" min="100" max="400" step="10"
                value={Math.round(zoom * 100)}
                onChange={(e) => setZoom(Number(e.target.value) / 100)}
                className="flex-1 h-1.5 accent-primary"
              />
              <button
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
              >Reset</button>
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
