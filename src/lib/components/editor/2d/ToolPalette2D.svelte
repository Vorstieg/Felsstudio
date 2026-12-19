<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { topoSymbols } from '@vorstieg/topo-renderer';
	import ToolBar from '$lib/components/editor/tools/ToolBar.svelte';

	type Props = {
		activeTool?: string;
		toolOptionsOpen?: boolean;
		selectedSymbol?: string;
		hasPendingChanges?: boolean;
		onFinishRoute?: (() => void) | null;
		onCancelAction?: (() => void) | null;
		onUndo?: (() => void) | null;
		onRedo?: (() => void) | null;
		onExport?: (() => void | Promise<void>) | null;
		status?: 'idle' | 'success' | 'error';
		errorMessage?: string;
	};

	let {
		activeTool = $bindable('route'),
		toolOptionsOpen = $bindable(false),
		selectedSymbol = $bindable('bolt'),
		hasPendingChanges = false,
		onFinishRoute = null,
		onCancelAction = null,
		onUndo = null,
		onRedo = null,
		onExport = null,
		status = 'idle',
		errorMessage = ''
	}: Props = $props();

	const fixpoints = topoSymbols.filter((symbol) => symbol.type === 'fixpoint');
	const features = topoSymbols.filter((symbol) => symbol.type === 'feature');

	function selectSymbolTool(symbols: typeof topoSymbols, { isActive }: { isActive: boolean }) {
		if (isActive) return;
		if (!symbols.some((symbol) => symbol.id === selectedSymbol)) {
			selectedSymbol = symbols[0]?.id ?? selectedSymbol;
		}
	}

	let tools = $derived([
		{ id: 'select', icon: 'fa-arrow-pointer', label: $_('ui.select'), title: `${$_('ui.select')} (V)`, hasOptions: true },
		{ id: 'route', icon: 'fa-route', label: $_('ui.route'), title: `${$_('ui.route')} (R)`, hasOptions: true },
		{ id: 'multipitch', icon: 'fa-timeline', label: $_('ui.multipitch'), title: `${$_('ui.multipitch')} (M)`, hasOptions: true },
		{ id: 'outline', icon: 'fa-draw-polygon', label: $_('ui.outline'), title: `${$_('ui.outline')} (O)`, hasOptions: true, openOptionsOnSelect: true },
		{
			id: 'fixpoint',
			icon: 'fa-circle-dot',
			label: $_('ui.fixpoints'),
			title: `${$_('ui.fixpoints')} (F)`,
			hasOptions: true,
			onSelect: (context: { isActive: boolean }) => selectSymbolTool(fixpoints, context)
		},
		{
			id: 'symbol',
			icon: 'fa-icons',
			label: $_('ui.symbol'),
			title: `${$_('ui.symbol')} (S)`,
			hasOptions: true,
			onSelect: (context: { isActive: boolean }) => selectSymbolTool(features, context)
		},
		{ id: 'text', icon: 'fa-font', label: $_('ui.text'), title: `${$_('ui.text')} (T)`, hasOptions: true },
		{ id: 'photo', icon: 'fa-wand-magic-sparkles', label: $_('photo.title'), title: $_('photo.title'), hasOptions: true, openOptionsOnSelect: true },
		{ id: 'eraser', icon: 'fa-eraser', label: $_('ui.delete'), title: `${$_('ui.delete')} (E)` }
	]);
</script>

<ToolBar
	bind:activeTool
	neutralTool="select"
	{tools}
	bind:toolOptionsOpen
	undo={onUndo ? { label: `${$_('ui.undo_desc')} (Ctrl+Z)`, run: onUndo } : null}
	redo={onRedo ? { label: `${$_('ui.redo_desc')} (Ctrl+Y)`, run: onRedo } : null}
	finish={hasPendingChanges && onFinishRoute
		? {
				label: $_('ui.finish'),
				run: onFinishRoute,
				keepActive: activeTool === 'route' || activeTool === 'multipitch'
			}
		: null}
	cancel={hasPendingChanges && onCancelAction
		? { label: $_('ui.cancel'), run: onCancelAction }
		: null}
	save={onExport ? { status, errorMessage, run: onExport } : null}
	dense
/>
