type SelectionType =
	'route' | 'outline' | 'symbol' | 'text' | 'image' | 'pitch' | 'variant' | 'path';
type Id = string | number;
type SelectionItem = { type: SelectionType; id: Id };
type CanvasSize = { baseWidth: number; baseHeight: number };

const TOOL_SHORTCUTS: Record<string, string> = {
	v: 'select',
	r: 'route',
	m: 'multipitch',
	o: 'outline',
	f: 'fixpoint',
	s: 'symbol',
	t: 'text',
	e: 'eraser'
};

interface TopoKeyboardControllerOptions {
	getCurrentTool?: () => { onKeyDown?: (event: KeyboardEvent) => boolean | void } | null;
	finalize?: () => void;
	cancel?: () => void;
	clipboard?: {
		copy?: () => number;
		paste?: (input?: { canvasSize?: CanvasSize }) => SelectionItem[] | false;
	} | null;
	getCanvasSize?: () => CanvasSize;
	selection?: { selectObject: (type: SelectionType, id: Id, additive?: boolean) => void };
	setActiveTool?: (tool: string) => void;
	setDrawingTarget?: (target: null) => void;
	clearSelection?: () => void;
	deleteSelection?: () => void;
	selectAll?: () => number;
	duplicateSelection?: (canvasSize?: CanvasSize) => SelectionItem[] | false;
	nudgeSelection?: (dx: number, dy: number, canvasSize?: CanvasSize) => boolean | void;
	recordHistory?: () => void;
	undo?: () => void;
	redo?: () => void;
	setShiftPressed?: (pressed: boolean) => void;
	setSpacePanActive?: (active: boolean) => void;
	onResetZoom?: () => void;
	onToggleBackground?: () => void;
	onTogglePreview?: () => void;
	onEditSelectedText?: () => boolean;
}

/**
 * Normalizes editor-wide keyboard commands. Tool-specific keys are forwarded
 * only after editor-level shortcuts and cancellation have been handled.
 */
export function createTopoKeyboardController({
	getCurrentTool,
	finalize,
	cancel,
	clipboard,
	getCanvasSize,
	selection,
	setActiveTool,
	setDrawingTarget,
	clearSelection,
	deleteSelection,
	selectAll,
	duplicateSelection,
	nudgeSelection,
	recordHistory,
	undo,
	redo,
	setShiftPressed,
	setSpacePanActive,
	onResetZoom,
	onToggleBackground,
	onTogglePreview,
	onEditSelectedText
}: TopoKeyboardControllerOptions) {
	function handleKeyDown(event: KeyboardEvent) {
		const isShortcut = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		const target = event.target;
		const isTextInput =
			target instanceof Element &&
			target.closest('input, textarea, select, [contenteditable="true"]');

		if (isTextInput) return;

		if (event.code === 'Space' || event.key === ' ') {
			event.preventDefault();
			setSpacePanActive?.(true);
			return;
		}

		if (isShortcut && key === 'c') {
			if (clipboard?.copy?.()) event.preventDefault();
			return;
		}

		if (isShortcut && key === 'v') {
			const pasted = clipboard?.paste?.({ canvasSize: getCanvasSize?.() });
			if (Array.isArray(pasted) && pasted.length > 0) {
				event.preventDefault();
				clearSelection?.();
				pasted.forEach(({ type, id }) => selection?.selectObject(type, id, true));
				setActiveTool?.('select');
				setDrawingTarget?.(null);
				recordHistory?.();
			}
			return;
		}

		if (isShortcut && key === 'd') {
			const duplicated = duplicateSelection?.(getCanvasSize?.());
			if (Array.isArray(duplicated) && duplicated.length > 0) {
				event.preventDefault();
				setActiveTool?.('select');
				setDrawingTarget?.(null);
			}
			return;
		}

		if (isShortcut && key === 'a') {
			if (selectAll) {
				event.preventDefault();
				selectAll();
				setActiveTool?.('select');
				setDrawingTarget?.(null);
			}
			return;
		}

		if (isShortcut && key === '0') {
			if (onResetZoom) {
				event.preventDefault();
				onResetZoom();
			}
			return;
		}

		if (event.key === 'Shift') setShiftPressed?.(true);

		if (event.key === 'Escape') {
			event.preventDefault();
			cancel?.();
			return;
		}

		if (event.key === 'Enter') {
			if (onEditSelectedText?.()) {
				event.preventDefault();
				return;
			}
			if (getCurrentTool?.()?.onKeyDown?.(event) === true) return;
			event.preventDefault();
			finalize?.();
			return;
		}

		if (event.key === 'Delete' || event.key === 'Backspace') {
			deleteSelection?.();
			return;
		}

		if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) && nudgeSelection) {
			const canvasSize = getCanvasSize?.() ?? { baseWidth: 1000, baseHeight: 667 };
			const stepPx = event.shiftKey ? 10 : 1;
			const dx =
				event.key === 'ArrowLeft'
					? -stepPx / (canvasSize.baseWidth || 1000)
					: event.key === 'ArrowRight'
						? stepPx / (canvasSize.baseWidth || 1000)
						: 0;
			const dy =
				event.key === 'ArrowUp'
					? -stepPx / (canvasSize.baseHeight || 667)
					: event.key === 'ArrowDown'
						? stepPx / (canvasSize.baseHeight || 667)
						: 0;
			if (nudgeSelection(dx, dy, canvasSize)) {
				event.preventDefault();
				return;
			}
		}

		if (isShortcut && key === 'z') {
			event.preventDefault();
			if (event.shiftKey) redo?.();
			else undo?.();
			return;
		} else if (isShortcut && key === 'y') {
			event.preventDefault();
			redo?.();
			return;
		}

		if (!isShortcut && !event.altKey && !event.shiftKey) {
			if (key === 'h' && onToggleBackground) {
				event.preventDefault();
				onToggleBackground();
				return;
			}
			if (key === 'p' && onTogglePreview) {
				event.preventDefault();
				onTogglePreview();
				return;
			}
			const mappedTool = TOOL_SHORTCUTS[key];
			if (mappedTool && setActiveTool) {
				event.preventDefault();
				setActiveTool(mappedTool);
				return;
			}
		}

		getCurrentTool?.()?.onKeyDown?.(event);
	}

	return { handleKeyDown };
}
