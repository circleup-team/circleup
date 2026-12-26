import { useEffect, useRef, useState, type RefObject } from 'react';

/** The files of a drop, and whether it also held folders, which cannot be sent. */
export function droppedFiles(data: Pick<DataTransfer, 'files' | 'items'>): { files: File[]; folders: boolean } {
  const items = [...(data.items ?? [])].filter((item) => item.kind === 'file');
  if (items.length === 0) return { files: [...data.files], folders: false };
  const files: File[] = [];
  let folders = false;
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) folders = true;
    else {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return { files, folders };
}

/**
 * Lets files from the computer be dropped on {@code areaRef}. Returns whether some are held over it.
 * A drop anywhere else, or while {@code enabled} is false, does nothing: the browser would open the
 * file in place of the app.
 */
export function useFileDrop(
  areaRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  onDrop: (drop: { files: File[]; folders: boolean }) => void,
): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef({ enabled, onDrop });
  useEffect(() => {
    latest.current = { enabled, onDrop };
  });

  useEffect(() => {
    // A picture dragged out of the page itself also counts as a file.
    let fromPage = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (shown: boolean) => {
      clearTimeout(timer);
      setOver(shown);
      // Held files repeat dragover several times a second; a cancelled drag may end without an event.
      if (shown) timer = setTimeout(() => setOver(false), 1000);
    };
    const onStart = () => {
      fromPage = true;
    };
    const onEnd = () => {
      fromPage = false;
    };
    const holdsFiles = (event: DragEvent) => !fromPage && Boolean(event.dataTransfer?.types.includes('Files'));
    const accepts = (event: DragEvent) => {
      const target = event.target as Element | null;
      return latest.current.enabled && Boolean(areaRef.current?.contains(target)) && !target?.closest?.('[role=dialog]');
    };
    const onOver = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      const accepted = accepts(event);
      event.dataTransfer!.dropEffect = accepted ? 'copy' : 'none';
      show(accepted);
    };
    const onLeave = (event: DragEvent) => {
      if (!event.relatedTarget) show(false);
    };
    const onDropped = (event: DragEvent) => {
      show(false);
      if (!holdsFiles(event)) return;
      event.preventDefault();
      if (accepts(event)) latest.current.onDrop(droppedFiles(event.dataTransfer!));
    };
    window.addEventListener('dragstart', onStart);
    window.addEventListener('dragend', onEnd);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDropped);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('dragstart', onStart);
      window.removeEventListener('dragend', onEnd);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDropped);
    };
  }, [areaRef]);

  return over && enabled;
}
