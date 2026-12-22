<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { base } from '$app/paths';
	import { authState } from '$lib/api/auth.svelte';
	import {
		createScanAssignment,
		deleteScanAssignment,
		extractGeometryCenter,
		listAssignableUsers,
		listScanAssignments,
		updateScanAssignment,
		type ScanAssignee,
		type ScanAssignment,
		type ScanAssignmentStatus
	} from '$lib/api/scan-assignments';
	import { fetchCragsFromManifest } from '$lib/assets/js/fetchCrags';
	import { getCragEditorPath } from '$lib/assets/js/editor-entry-paths';
	import SessionInfo from '$lib/components/ui/SessionInfo.svelte';
	import LanguageSwitcher from '$lib/components/ui/LanguageSwitcher.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import ScanAssignmentsMap, {
		type MapScanItem
	} from '$lib/components/scans/ScanAssignmentsMap.svelte';

	type CragOption = Awaited<ReturnType<typeof fetchCragsFromManifest>>[number];
	type ScopeFilter = 'mine' | 'all' | 'unassigned';
	type StatusFilter = 'all' | ScanAssignmentStatus;
	type ViewMode = 'split' | 'list' | 'map';
	type TargetMode = 'crag' | 'custom';

	let assignments = $state<ScanAssignment[]>([]);
	let users = $state<ScanAssignee[]>([]);
	let crags = $state<CragOption[]>([]);

	let loading = $state(false);
	let saving = $state(false);
	let error = $state('');

	let scopeFilter = $state<ScopeFilter>('mine');
	let statusFilter = $state<StatusFilter>('all');
	let searchQuery = $state('');
	let viewMode = $state<ViewMode>('split');

	let selectedId = $state<string | null>(null);
	let editingNotes = $state('');
	let notesDirty = $state(false);
	let pendingDelete = $state<ScanAssignment | null>(null);

	// Create assignment form state
	let showCreateForm = $state(false);
	let targetMode = $state<TargetMode>('crag');
	let cragSearch = $state('');
	let selectedCragPath = $state('');
	let formTitle = $state('');
	let formAssigneeId = $state('');
	let formStatus = $state<ScanAssignmentStatus>('assigned');
	let formNotes = $state('');
	let formCoordinates = $state<[number, number] | null>(null);
	let pickingOnMap = $state(false);

	let loadGeneration = 0;
	let currentUserId = $derived(authState.user?.id || '');

	const cragsByPath = $derived(new Map(crags.map((crag) => [crag.entryPath, crag])));

	const availableUsers = $derived.by(() => {
		const byId = new Map<string, ScanAssignee>();
		if (authState.user) {
			byId.set(authState.user.id, authState.user);
		}
		for (const user of users) {
			byId.set(user.id, user);
		}
		for (const item of assignments) {
			if (item.assignee) byId.set(item.assignee.id, item.assignee);
		}
		return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
	});

	const usersById = $derived(new Map(availableUsers.map((user) => [user.id, user])));

	const myCount = $derived(
		assignments.filter((item) => item.assigneeId === currentUserId).length
	);
	const unassignedCount = $derived(assignments.filter((item) => !item.assigneeId).length);

	const filteredAssignments = $derived.by(() => {
		const query = searchQuery.trim().toLowerCase();
		return assignments.filter((item) => {
			if (scopeFilter === 'mine' && item.assigneeId !== currentUserId) return false;
			if (scopeFilter === 'unassigned' && item.assigneeId) return false;
			if (statusFilter !== 'all' && item.status !== statusFilter) return false;
			if (!query) return true;
			const assigneeName = resolveAssigneeName(item).toLowerCase();
			return (
				item.title.toLowerCase().includes(query) ||
				(item.entryPath || '').toLowerCase().includes(query) ||
				(item.notes || '').toLowerCase().includes(query) ||
				assigneeName.includes(query)
			);
		});
	});

	const selectedAssignment = $derived(
		assignments.find((item) => item.id === selectedId) ?? null
	);

	const filteredCrags = $derived.by(() => {
		const query = cragSearch.trim().toLowerCase();
		const list = query
			? crags.filter(
					(crag) =>
						(crag.properties?.name || '').toLowerCase().includes(query) ||
						crag.entryPath.toLowerCase().includes(query)
				)
			: crags;
		return list.slice(0, 40);
	});

	const mapItems = $derived<MapScanItem[]>(
		filteredAssignments.map((item) => ({
			id: item.id,
			title: item.title,
			status: item.status,
			coordinates: resolveCoordinates(item),
			assigneeName: resolveAssigneeName(item) || null,
			isMine: item.assigneeId === currentUserId
		}))
	);

	function resolveCoordinates(item: ScanAssignment): [number, number] | null {
		if (Array.isArray(item.coordinates) && item.coordinates.length >= 2) {
			return [item.coordinates[0], item.coordinates[1]];
		}
		if (item.entryPath) {
			const crag = cragsByPath.get(item.entryPath);
			if (crag) return extractGeometryCenter(crag.geometry);
		}
		return null;
	}

	function resolveAssigneeName(item: ScanAssignment): string {
		if (!item.assigneeId) return '';
		if (item.assignee?.name) return item.assignee.name;
		const known = usersById.get(item.assigneeId);
		return known?.name || known?.email || item.assigneeId;
	}

	function statusBadgeClasses(status: ScanAssignmentStatus): string {
		if (status === 'done') return 'bg-[#2a9d99]/15 text-[#1d7471]';
		if (status === 'in_progress') return 'bg-amber-500/15 text-amber-800';
		return 'bg-creator-blue/15 text-creator-blue';
	}

	function statusDotClasses(status: ScanAssignmentStatus): string {
		if (status === 'done') return 'bg-[#2a9d99]';
		if (status === 'in_progress') return 'bg-amber-500';
		return 'bg-creator-blue';
	}

	function statusLabel(status: ScanAssignmentStatus): string {
		if (status === 'done') return $_('scans.status_done');
		if (status === 'in_progress') return $_('scans.status_in_progress');
		return $_('scans.status_assigned');
	}

	function capturesHref(entryPath?: string | null): string {
		if (!entryPath) return `${base}/felslager/captures`;
		const encoded = entryPath
			.split('/')
			.filter(Boolean)
			.map((segment) => encodeURIComponent(segment))
			.join('/');
		return `${base}/felslager/captures/${encoded}`;
	}

	onMount(() => {
		void authState.refresh();
	});

	$effect(() => {
		const id = currentUserId;
		const request = ++loadGeneration;
		assignments = [];
		users = [];
		selectedId = null;
		error = '';
		if (id) {
			void loadWorkspace(request);
		}
	});

	$effect(() => {
		if (selectedAssignment) {
			editingNotes = selectedAssignment.notes || '';
			notesDirty = false;
		}
	});

	async function loadWorkspace(request = ++loadGeneration) {
		loading = true;
		error = '';
		try {
			const [loadedAssignments, loadedUsers, loadedCrags] = await Promise.all([
				listScanAssignments(),
				listAssignableUsers().catch(() => [] as ScanAssignee[]),
				fetchCragsFromManifest({ limit: -1 }).catch(() => [] as CragOption[])
			]);
			if (request !== loadGeneration) return;
			assignments = loadedAssignments;
			users = loadedUsers;
			crags = loadedCrags;
		} catch (cause) {
			if (request !== loadGeneration) return;
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			if (request === loadGeneration) loading = false;
		}
	}

	function openCreateForm() {
		showCreateForm = true;
		targetMode = 'crag';
		cragSearch = '';
		selectedCragPath = '';
		formTitle = '';
		formAssigneeId = currentUserId;
		formStatus = 'assigned';
		formNotes = '';
		formCoordinates = null;
		pickingOnMap = false;
		if (viewMode === 'map') viewMode = 'split';
	}

	function closeCreateForm() {
		showCreateForm = false;
		pickingOnMap = false;
		formCoordinates = null;
	}

	function selectCragForForm(crag: CragOption) {
		selectedCragPath = crag.entryPath;
		formTitle = crag.properties?.name || crag.entryPath;
		formCoordinates = extractGeometryCenter(crag.geometry);
		cragSearch = crag.properties?.name || crag.entryPath;
	}

	function handleMapPick(coords: [number, number]) {
		formCoordinates = coords;
		pickingOnMap = false;
	}

	async function handleCreateSubmit(event: SubmitEvent) {
		event.preventDefault();
		const title = formTitle.trim();
		if (!title) return;

		saving = true;
		error = '';
		try {
			const created = await createScanAssignment({
				title,
				entryPath: targetMode === 'crag' ? selectedCragPath || null : null,
				coordinates: formCoordinates,
				assigneeId: formAssigneeId || null,
				status: formStatus,
				notes: formNotes.trim() || undefined
			});
			assignments = [created, ...assignments];
			selectedId = created.id;
			if (scopeFilter === 'mine' && created.assigneeId !== currentUserId) {
				scopeFilter = 'all';
			}
			closeCreateForm();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			saving = false;
		}
	}

	async function handleUpdate(
		id: string,
		patch: Partial<Pick<ScanAssignment, 'status' | 'assigneeId' | 'notes'>>
	) {
		saving = true;
		error = '';
		try {
			const updated = await updateScanAssignment(id, patch);
			assignments = assignments.map((item) => (item.id === id ? updated : item));
			if (patch.notes !== undefined) notesDirty = false;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			saving = false;
		}
	}

	async function confirmDelete() {
		if (!pendingDelete) return;
		const target = pendingDelete;
		pendingDelete = null;
		saving = true;
		error = '';
		try {
			await deleteScanAssignment(target.id);
			assignments = assignments.filter((item) => item.id !== target.id);
			if (selectedId === target.id) selectedId = null;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head><title>{$_('scans.page_title')}</title></svelte:head>

<div class="flex h-screen flex-col overflow-hidden bg-warm-white font-sans text-[13px] text-near-black">
	<header class="shrink-0 border-b border-black/10 bg-white">
		<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
			<div class="flex min-w-0 items-center gap-3">
				<a
					href={`${base}/`}
					class="tool-btn shrink-0"
					title={$_('ui.back_to_launcher')}
					aria-label={$_('ui.back_to_launcher')}
				>
					<i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
				</a>
				<div class="flex min-w-0 flex-col gap-0.5">
					<p class="text-ui-label text-warm-gray-500">Felslager</p>
					<h1 class="text-section-title truncate leading-tight">{$_('scans.title')}</h1>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2.5">
				{#if authState.user}
					<div
						class="flex overflow-hidden rounded-sm border border-black/10 bg-warm-white"
						role="group"
						aria-label={$_('scans.view_mode')}
					>
						<button
							type="button"
							class="px-2.5 py-1.5 text-[11px] font-semibold transition-colors {viewMode === 'split'
								? 'bg-white text-near-black shadow-xs'
								: 'text-warm-gray-500 hover:text-near-black'}"
							onclick={() => (viewMode = 'split')}
						>
							{$_('scans.view_split')}
						</button>
						<button
							type="button"
							class="border-l border-black/10 px-2.5 py-1.5 text-[11px] font-semibold transition-colors {viewMode ===
							'list'
								? 'bg-white text-near-black shadow-xs'
								: 'text-warm-gray-500 hover:text-near-black'}"
							onclick={() => (viewMode = 'list')}
						>
							{$_('scans.view_list')}
						</button>
						<button
							type="button"
							class="border-l border-black/10 px-2.5 py-1.5 text-[11px] font-semibold transition-colors {viewMode ===
							'map'
								? 'bg-white text-near-black shadow-xs'
								: 'text-warm-gray-500 hover:text-near-black'}"
							onclick={() => (viewMode = 'map')}
						>
							{$_('scans.view_map')}
						</button>
					</div>

					<button
						type="button"
						class="inline-flex items-center gap-1.5 rounded-sm bg-creator-blue px-3 py-1.5 text-[12px] font-semibold text-white transition-shadow hover:shadow-sm"
						onclick={() => (showCreateForm ? closeCreateForm() : openCreateForm())}
					>
						<i class="fa-solid {showCreateForm ? 'fa-xmark' : 'fa-plus'}" aria-hidden="true"></i>
						<span>{showCreateForm ? $_('scans.cancel') : $_('scans.assign_scan')}</span>
					</button>
				{/if}
				<SessionInfo />
				<LanguageSwitcher compact />
			</div>
		</div>
	</header>

	{#if !authState.user}
		<div class="flex flex-1 items-center justify-center p-4">
			<section
				class="panel flex w-full max-w-md flex-col items-center gap-3 p-6 text-center"
				aria-label={$_('scans.sign_in_title')}
			>
				<span
					class="flex h-10 w-10 items-center justify-center rounded-sm border border-black/10 bg-warm-white text-lg text-warm-gray-500"
				>
					<i class="fa-solid fa-map-pin" aria-hidden="true"></i>
				</span>
				<h2 class="text-section-title">{$_('scans.sign_in_title')}</h2>
				<p class="text-body-text text-warm-gray-500">{$_('scans.sign_in_desc')}</p>
				<button
					type="button"
					class="mt-1 rounded-sm bg-creator-blue px-4 py-2 text-[13px] font-semibold text-white"
					onclick={() => authState.requireAuth()}
				>
					{$_('auth.login')}
				</button>
			</section>
		</div>
	{:else}
		<div class="flex min-h-0 flex-1 overflow-hidden">
			{#if viewMode !== 'map'}
				<aside
					class="flex min-h-0 flex-col border-r border-black/10 bg-white {viewMode === 'list'
						? 'w-full'
						: 'w-full lg:w-[440px] shrink-0'}"
					aria-label={$_('scans.list_panel')}
				>
					<!-- Scope Tabs -->
					<div class="flex border-b border-black/10 px-3 pt-2.5">
						<button
							type="button"
							class="-mb-px border-b-2 px-3 pb-2 text-[12px] font-semibold transition-colors {scopeFilter ===
							'mine'
								? 'border-creator-blue text-creator-blue'
								: 'border-transparent text-warm-gray-500 hover:text-near-black'}"
							onclick={() => (scopeFilter = 'mine')}
						>
							{$_('scans.scope_mine')} ({myCount})
						</button>
						<button
							type="button"
							class="-mb-px border-b-2 px-3 pb-2 text-[12px] font-semibold transition-colors {scopeFilter ===
							'all'
								? 'border-creator-blue text-creator-blue'
								: 'border-transparent text-warm-gray-500 hover:text-near-black'}"
							onclick={() => (scopeFilter = 'all')}
						>
							{$_('scans.scope_all')} ({assignments.length})
						</button>
						<button
							type="button"
							class="-mb-px border-b-2 px-3 pb-2 text-[12px] font-semibold transition-colors {scopeFilter ===
							'unassigned'
								? 'border-creator-blue text-creator-blue'
								: 'border-transparent text-warm-gray-500 hover:text-near-black'}"
							onclick={() => (scopeFilter = 'unassigned')}
						>
							{$_('scans.scope_unassigned')} ({unassignedCount})
						</button>
					</div>

					<!-- Search + Status Filters -->
					<div class="flex flex-col gap-2 border-b border-black/10 bg-warm-white/60 p-3">
						<div class="relative">
							<i
								class="fa-solid fa-magnifying-glass pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-warm-gray-400"
								aria-hidden="true"
							></i>
							<input
								type="search"
								bind:value={searchQuery}
								placeholder={$_('scans.search_placeholder')}
								class="w-full rounded-sm border border-black/10 bg-white py-1.5 pl-8 pr-3 text-[13px] text-near-black placeholder:text-warm-gray-300 focus:border-creator-blue focus:outline-none"
							/>
						</div>
						<div class="flex flex-wrap items-center gap-1.5">
							{#each ['all', 'assigned', 'in_progress', 'done'] as StatusFilter[] as status}
								<button
									type="button"
									class="rounded-sm border px-2 py-0.5 text-[11px] font-semibold transition-colors {statusFilter ===
									status
										? 'border-creator-blue bg-creator-blue text-white'
										: 'border-black/10 bg-white text-warm-gray-500 hover:border-black/25'}"
									onclick={() => (statusFilter = status)}
								>
									{status === 'all' ? $_('scans.status_all') : statusLabel(status)}
								</button>
							{/each}
							<button
								type="button"
								class="ml-auto text-[11px] font-semibold text-warm-gray-500 hover:text-creator-blue"
								onclick={() => void loadWorkspace()}
								disabled={loading}
								title={$_('scans.refresh')}
							>
								<i
									class="fa-solid fa-rotate-right {loading ? 'fa-spin' : ''}"
									aria-hidden="true"
								></i>
							</button>
						</div>
					</div>

					{#if error}
						<div
							role="alert"
							class="mx-3 mt-3 flex items-center justify-between gap-2 rounded-sm border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700"
						>
							<span class="min-w-0 break-words">{error}</span>
							<button
								type="button"
								class="shrink-0 text-rose-500 hover:text-rose-800"
								onclick={() => (error = '')}
								aria-label={$_('scans.dismiss')}
							>
								<i class="fa-solid fa-xmark" aria-hidden="true"></i>
							</button>
						</div>
					{/if}

					<!-- Create Assignment Form -->
					{#if showCreateForm}
						<form
							class="flex flex-col gap-3 border-b border-black/10 bg-warm-white p-3.5"
							onsubmit={handleCreateSubmit}
						>
							<div class="flex items-center justify-between">
								<h2 class="text-ui-label text-near-black">{$_('scans.new_assignment')}</h2>
								<div class="flex overflow-hidden rounded-sm border border-black/10 bg-white">
									<button
										type="button"
										class="px-2 py-1 text-[11px] font-semibold {targetMode === 'crag'
											? 'bg-creator-blue text-white'
											: 'text-warm-gray-500 hover:bg-black/5'}"
										onclick={() => {
											targetMode = 'crag';
											pickingOnMap = false;
										}}
									>
										{$_('scans.target_crag')}
									</button>
									<button
										type="button"
										class="border-l border-black/10 px-2 py-1 text-[11px] font-semibold {targetMode ===
										'custom'
											? 'bg-creator-blue text-white'
											: 'text-warm-gray-500 hover:bg-black/5'}"
										onclick={() => {
											targetMode = 'custom';
											selectedCragPath = '';
										}}
									>
										{$_('scans.target_custom')}
									</button>
								</div>
							</div>

							{#if targetMode === 'crag'}
								<div class="flex flex-col gap-1.5">
									<label class="text-micro-data text-warm-gray-500" for="scan-crag-search">
										{$_('scans.select_crag')}
									</label>
									<input
										id="scan-crag-search"
										type="search"
										bind:value={cragSearch}
										placeholder={$_('scans.search_crags_placeholder')}
										class="w-full rounded-sm border border-black/10 bg-white px-2.5 py-1.5 text-[13px] focus:border-creator-blue focus:outline-none"
									/>
									<div
										class="max-h-32 overflow-y-auto rounded-sm border border-black/10 bg-white divide-y divide-black/5 custom-scrollbar"
									>
										{#if filteredCrags.length === 0}
											<p class="px-2.5 py-2 text-[12px] text-warm-gray-500">
												{$_('scans.no_crags_found')}
											</p>
										{:else}
											{#each filteredCrags as crag (crag.entryPath)}
												<button
													type="button"
													class="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] hover:bg-black/5 {selectedCragPath ===
													crag.entryPath
														? 'bg-creator-blue/10 font-semibold text-creator-blue'
														: ''}"
													onclick={() => selectCragForForm(crag)}
												>
													<span class="truncate">{crag.properties?.name || crag.entryPath}</span>
													<span class="shrink-0 text-[10px] text-warm-gray-400">
														{crag.entryPath}
													</span>
												</button>
											{/each}
										{/if}
									</div>
								</div>
							{:else}
								<div class="flex items-center justify-between gap-2">
									<button
										type="button"
										class="inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1.5 text-[12px] font-semibold {pickingOnMap
											? 'border-creator-blue bg-creator-blue text-white'
											: 'border-black/15 bg-white text-near-black hover:border-creator-blue'}"
										onclick={() => {
											pickingOnMap = !pickingOnMap;
											if (pickingOnMap && viewMode === 'list') viewMode = 'split';
										}}
									>
										<i class="fa-solid fa-crosshairs" aria-hidden="true"></i>
										<span>
											{pickingOnMap ? $_('scans.picking_location') : $_('scans.pick_on_map')}
										</span>
									</button>
									{#if formCoordinates}
										<span class="text-micro-data font-mono text-warm-gray-500">
											{formCoordinates[1].toFixed(5)}, {formCoordinates[0].toFixed(5)}
										</span>
									{:else}
										<span class="text-micro-data text-warm-gray-400">
											{$_('scans.no_coordinates')}
										</span>
									{/if}
								</div>
							{/if}

							<div class="flex flex-col gap-1">
								<label class="text-micro-data text-warm-gray-500" for="scan-title">
									{$_('scans.field_title')}
								</label>
								<input
									id="scan-title"
									type="text"
									required
									bind:value={formTitle}
									placeholder={$_('scans.title_placeholder')}
									class="w-full rounded-sm border border-black/10 bg-white px-2.5 py-1.5 text-[13px] focus:border-creator-blue focus:outline-none"
								/>
							</div>

							<div class="grid grid-cols-2 gap-2">
								<div class="flex flex-col gap-1">
									<label class="text-micro-data text-warm-gray-500" for="scan-assignee">
										{$_('scans.field_assignee')}
									</label>
									<select
										id="scan-assignee"
										bind:value={formAssigneeId}
										class="w-full rounded-sm border border-black/10 bg-white px-2 py-1.5 text-[13px] focus:border-creator-blue focus:outline-none"
									>
										<option value="">{$_('scans.unassigned')}</option>
										{#each availableUsers as user (user.id)}
											<option value={user.id}>
												{user.name}{user.id === currentUserId ? ` (${$_('scans.you')})` : ''}
											</option>
										{/each}
									</select>
								</div>
								<div class="flex flex-col gap-1">
									<label class="text-micro-data text-warm-gray-500" for="scan-status">
										{$_('scans.field_status')}
									</label>
									<select
										id="scan-status"
										bind:value={formStatus}
										class="w-full rounded-sm border border-black/10 bg-white px-2 py-1.5 text-[13px] focus:border-creator-blue focus:outline-none"
									>
										<option value="assigned">{$_('scans.status_assigned')}</option>
										<option value="in_progress">{$_('scans.status_in_progress')}</option>
										<option value="done">{$_('scans.status_done')}</option>
									</select>
								</div>
							</div>

							<div class="flex flex-col gap-1">
								<label class="text-micro-data text-warm-gray-500" for="scan-notes">
									{$_('scans.field_notes')}
								</label>
								<textarea
									id="scan-notes"
									rows="2"
									bind:value={formNotes}
									placeholder={$_('scans.notes_placeholder')}
									class="w-full rounded-sm border border-black/10 bg-white px-2.5 py-1.5 text-[13px] focus:border-creator-blue focus:outline-none"
								></textarea>
							</div>

							<div class="flex items-center justify-end gap-2">
								<button
									type="button"
									class="rounded-sm border border-black/15 bg-white px-3 py-1.5 text-[12px] font-semibold text-warm-gray-500 hover:text-near-black"
									onclick={closeCreateForm}
								>
									{$_('scans.cancel')}
								</button>
								<button
									type="submit"
									disabled={saving || !formTitle.trim()}
									class="rounded-sm bg-creator-blue px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
								>
									{$_('scans.create_submit')}
								</button>
							</div>
						</form>
					{/if}

					<!-- Assignment List -->
					<div class="min-h-0 flex-1 overflow-y-auto divide-y divide-black/10 custom-scrollbar">
						{#if loading && assignments.length === 0}
							<p role="status" class="p-6 text-center text-warm-gray-500">
								<i class="fa-solid fa-spinner fa-spin mr-1.5 text-creator-blue" aria-hidden="true"></i>
								{$_('scans.loading')}
							</p>
						{:else if filteredAssignments.length === 0}
							<div class="flex flex-col items-center gap-2 p-8 text-center text-warm-gray-500">
								<i class="fa-solid fa-map-pin text-xl text-warm-gray-300" aria-hidden="true"></i>
								<p class="font-medium text-near-black">{$_('scans.empty_title')}</p>
								<p class="text-[12px]">
									{scopeFilter === 'mine' ? $_('scans.empty_mine_desc') : $_('scans.empty_all_desc')}
								</p>
							</div>
						{:else}
							{#each filteredAssignments as item (item.id)}
								{@const isSelected = selectedId === item.id}
								{@const assigneeName = resolveAssigneeName(item)}
								{@const coords = resolveCoordinates(item)}
								<div
									class="transition-colors {isSelected ? 'bg-creator-blue/[0.04]' : 'hover:bg-black/[0.02]'}"
								>
									<button
										type="button"
										class="flex w-full flex-col gap-1.5 px-3.5 py-3 text-left"
										onclick={() => (selectedId = isSelected ? null : item.id)}
									>
										<div class="flex items-start justify-between gap-2">
											<div class="flex min-w-0 items-center gap-2">
												<span
													class="mt-0.5 h-2 w-2 shrink-0 rounded-full {statusDotClasses(item.status)}"
												></span>
												<span class="truncate text-[14px] font-semibold text-near-black">
													{item.title}
												</span>
											</div>
											<span
												class="shrink-0 rounded-sm px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide {statusBadgeClasses(
													item.status
												)}"
											>
												{statusLabel(item.status)}
											</span>
										</div>

										<div class="flex flex-wrap items-center gap-x-3 gap-y-1 pl-4 text-[11px] text-warm-gray-500">
											<span class="inline-flex items-center gap-1">
												<i class="fa-solid fa-user text-[10px]" aria-hidden="true"></i>
												{#if assigneeName}
													<span class={item.assigneeId === currentUserId ? 'font-semibold text-near-black' : ''}>
														{assigneeName}{item.assigneeId === currentUserId ? ` (${$_('scans.you')})` : ''}
													</span>
												{:else}
													<span class="italic text-warm-gray-400">{$_('scans.unassigned')}</span>
												{/if}
											</span>
											{#if item.entryPath}
												<span class="truncate font-mono text-[10px] text-warm-gray-400">
													{item.entryPath}
												</span>
											{:else if coords}
												<span class="font-mono text-[10px] text-warm-gray-400">
													{coords[1].toFixed(4)}, {coords[0].toFixed(4)}
												</span>
											{/if}
										</div>

										{#if item.notes && !isSelected}
											<p class="line-clamp-2 pl-4 text-[12px] text-warm-gray-500">{item.notes}</p>
										{/if}
									</button>

									{#if isSelected}
										<div class="flex flex-col gap-3 border-t border-black/10 bg-warm-white/60 px-3.5 py-3">
											<!-- Status quick actions -->
											<div class="flex flex-col gap-1">
												<span class="text-micro-data text-warm-gray-500">
													{$_('scans.field_status')}
												</span>
												<div class="grid grid-cols-3 gap-1.5">
													{#each ['assigned', 'in_progress', 'done'] as ScanAssignmentStatus[] as nextStatus}
														<button
															type="button"
															disabled={saving}
															class="rounded-sm border px-2 py-1 text-[11px] font-semibold transition-colors {item.status ===
															nextStatus
																? 'border-creator-blue bg-creator-blue text-white'
																: 'border-black/10 bg-white text-warm-gray-500 hover:border-black/25'}"
															onclick={() => void handleUpdate(item.id, { status: nextStatus })}
														>
															{statusLabel(nextStatus)}
														</button>
													{/each}
												</div>
											</div>

											<!-- Assignee picker + Claim button -->
											<div class="flex flex-col gap-1">
												<label class="text-micro-data text-warm-gray-500" for={`assignee-${item.id}`}>
													{$_('scans.field_assignee')}
												</label>
												<div class="flex items-center gap-1.5">
													<select
														id={`assignee-${item.id}`}
														disabled={saving}
														value={item.assigneeId || ''}
														onchange={(event) =>
															void handleUpdate(item.id, {
																assigneeId: event.currentTarget.value || null
															})}
														class="min-w-0 flex-1 rounded-sm border border-black/10 bg-white px-2 py-1.5 text-[12px] focus:border-creator-blue focus:outline-none"
													>
														<option value="">{$_('scans.unassigned')}</option>
														{#each availableUsers as user (user.id)}
															<option value={user.id}>
																{user.name}{user.id === currentUserId ? ` (${$_('scans.you')})` : ''}
															</option>
														{/each}
													</select>
													{#if item.assigneeId !== currentUserId}
														<button
															type="button"
															disabled={saving}
															class="shrink-0 rounded-sm border border-creator-blue/40 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-creator-blue hover:bg-creator-blue/5"
															onclick={() =>
																void handleUpdate(item.id, { assigneeId: currentUserId })}
														>
															{$_('scans.claim')}
														</button>
													{/if}
												</div>
											</div>

											<!-- Notes editor -->
											<div class="flex flex-col gap-1">
												<label class="text-micro-data text-warm-gray-500" for={`notes-${item.id}`}>
													{$_('scans.field_notes')}
												</label>
												<textarea
													id={`notes-${item.id}`}
													rows="2"
													bind:value={editingNotes}
													oninput={() => (notesDirty = true)}
													placeholder={$_('scans.notes_placeholder')}
													class="w-full rounded-sm border border-black/10 bg-white px-2.5 py-1.5 text-[12px] focus:border-creator-blue focus:outline-none"
												></textarea>
												{#if notesDirty}
													<div class="flex justify-end">
														<button
															type="button"
															disabled={saving}
															class="rounded-sm bg-creator-blue px-2.5 py-1 text-[11px] font-semibold text-white"
															onclick={() =>
																void handleUpdate(item.id, { notes: editingNotes.trim() })}
														>
															{$_('scans.save_notes')}
														</button>
													</div>
												{/if}
											</div>

											<!-- Action links -->
											<div class="flex flex-wrap items-center justify-between gap-2 pt-1">
												<div class="flex flex-wrap items-center gap-1.5">
													<a
														href={capturesHref(item.entryPath)}
														class="inline-flex items-center gap-1.5 rounded-sm bg-creator-blue px-2.5 py-1.5 text-[11px] font-semibold text-white hover:shadow-xs"
													>
														<i class="fa-solid fa-camera text-[10px]" aria-hidden="true"></i>
														<span>{$_('scans.open_captures')}</span>
													</a>
													{#if item.entryPath}
														<a
															href={`${base}${getCragEditorPath({ entryPath: item.entryPath })}`}
															class="inline-flex items-center gap-1.5 rounded-sm border border-black/15 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-near-black hover:border-creator-blue hover:text-creator-blue"
														>
															<i class="fa-solid fa-map-location-dot text-[10px]" aria-hidden="true"></i>
															<span>{$_('scans.open_crag')}</span>
														</a>
													{/if}
												</div>
												<button
													type="button"
													disabled={saving}
													class="inline-flex items-center gap-1 rounded-sm px-2 py-1.5 text-[11px] font-semibold text-warm-gray-500 hover:bg-rose-50 hover:text-rose-600"
													onclick={() => (pendingDelete = item)}
												>
													<i class="fa-solid fa-trash text-[10px]" aria-hidden="true"></i>
													<span>{$_('scans.delete')}</span>
												</button>
											</div>
										</div>
									{/if}
								</div>
							{/each}
						{/if}
					</div>
				</aside>
			{/if}

			{#if viewMode !== 'list'}
				<main class="relative min-h-0 flex-1">
					<ScanAssignmentsMap
						items={mapItems}
						{selectedId}
						pickingLocation={showCreateForm && targetMode === 'custom' && pickingOnMap}
						pickedCoordinates={showCreateForm ? formCoordinates : null}
						onSelect={(id) => {
							selectedId = id;
							if (viewMode === 'map') viewMode = 'split';
						}}
						onPickLocation={handleMapPick}
					/>
				</main>
			{/if}
		</div>
	{/if}
</div>

<ConfirmModal
	open={Boolean(pendingDelete)}
	title={$_('scans.delete_title')}
	message={pendingDelete ? $_('scans.delete_confirm', { values: { title: pendingDelete.title } }) : ''}
	confirmLabel={$_('scans.delete')}
	destructive
	onConfirm={confirmDelete}
	onCancel={() => (pendingDelete = null)}
/>
