<script lang="ts">
	import { _, locale } from 'svelte-i18n';
	import { modelLoads } from '$lib/state/model-loads';

	const downloads = $derived($modelLoads.flatMap((load) => (load.download ? [load.download] : [])));
	const received = $derived(downloads.reduce((sum, item) => sum + item.received, 0));
	const total = $derived(
		downloads.every((item) => item.total)
			? downloads.reduce((sum, item) => sum + (item.total ?? 0), 0)
			: 0
	);
	const label = $derived(
		downloads.some((item) => item.retrying)
			? $_('modelLoad.retry')
			: downloads.length
				? $_('modelLoad.download')
				: $_('modelLoad.prepare')
	);
	const format = $derived(new Intl.NumberFormat($locale ?? 'de', { maximumFractionDigits: 1 }));
	function size(bytes: number) {
		if (bytes < 1000) return `${bytes} B`;
		if (bytes < 1e6) return `${format.format(bytes / 1000)} KB`;
		return `${format.format(bytes / 1e6)} MB`;
	}
</script>

{#if $modelLoads.length}
	<div
		class="pointer-events-none fixed bottom-6 left-1/2 z-[500] w-80 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-sm border border-black/10 bg-white p-4 text-near-black shadow-panel"
		data-testid="model-progress"
	>
		<div class="flex items-center justify-between gap-2 text-ui-label font-semibold">
			<span role="status">
				<i class="fa-solid fa-cube mr-1.5 text-creator-blue" aria-hidden="true"></i>
				{label}{#if $modelLoads.length > 1}
					({$modelLoads.length}){/if}
			</span>
			{#if total}<span class="tabular-nums">{Math.floor((100 * received) / total)}%</span>{/if}
		</div>
		<progress
			aria-label={label}
			max={total || 1}
			value={total ? received : undefined}
			class="mt-2 block h-1 w-full overflow-hidden rounded-sm"
		></progress>
		{#if received || total}
			<div class="mt-2 text-micro-data tabular-nums text-warm-gray-500">
				{size(received)}{#if total}
					/ {size(total)}{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	progress {
		accent-color: var(--color-creator-blue, #0075de);
	}
</style>
