<script lang="ts">
	let { items = [] }: { items?: Array<{ id: string; title: string }> } = $props();
</script>

<div data-testid="mock-scan-map" data-count={items.length}></div>
