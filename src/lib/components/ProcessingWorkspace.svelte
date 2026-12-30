<script lang="ts">
	import ProcessingStepOptions from './ProcessingStepOptions.svelte';
	import LanguageSwitcher from '$lib/components/ui/LanguageSwitcher.svelte';
	import SessionInfo from '$lib/components/ui/SessionInfo.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import { processingOptionsForRun } from '$lib/assets/js/processing-options';
	import { fetchCragsFromManifest } from '$lib/assets/js/fetchCrags';
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { EditorSession } from '$lib/state/editor-session.svelte';
	import { importProcessingResult, type ImportStage } from '$lib/assets/js/import-processing-result';
	import { page } from '$app/state';
	import { base } from '$app/paths';
	import { _ } from 'svelte-i18n';
	import { authState } from '$lib/api/auth.svelte';
	import {
		listCaptures,
		getCapture,
		createCapture,
		uploadCaptureFile,
		downloadCaptureFile,
		deleteCapture,
		listProcessing,
		getProcessingControls,
		type ProcessingControls,
		type ProcessingOptions,
		startProcessing,
		restartProcessing,
		type ProcessingStep,
		cancelProcessing,
		deleteProcessing,
		type Capture,
		type ProcessingRun,
		type ReconstructionEngine
	} from '$lib/api/processing';

	let {
		mode,
		scopedEntryPath = ''
	}: { mode: 'captures' | 'processing'; scopedEntryPath?: string } = $props();

	let restoredSelection = false;
	let draftId = $derived(page.url.searchParams.get('draft') || '');

	function workspaceHref(path: string, captureId = selected) {
		const query = new URLSearchParams(page.url.search);
		if (captureId) query.set('capture', captureId);
		else query.delete('capture');
		const entry = scopedEntryPath
			? `/${scopedEntryPath.split('/').map(encodeURIComponent).join('/')}`
			: '';
		return `${base}/felslager/${path}${entry}${query.size ? `?${query}` : ''}`;
	}

	let entryPath = $state('');
	let name = $state('');
	let selected = $state('');
	let search = $state('');
	let knownEntryPaths = $state<string[]>([]);

	function size(bytes: number) {
		if (!bytes || bytes < 0) return '0 B';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
		if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
		return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
	}

	type MediaKind = 'image' | 'video' | 'telemetry' | 'other';
	function mediaKind(path: string): MediaKind {
		if (/\.(jpe?g|png|webp|tif|tiff|heic|dng)$/i.test(path)) return 'image';
		if (/\.(mp4|mov|m4v|avi|mkv|webm|mts|m2ts)$/i.test(path)) return 'video';
		if (/\.(srt|gpx|kml|csv)$/i.test(path)) return 'telemetry';
		return 'other';
	}

	function mediaIcon(kind: MediaKind) {
		if (kind === 'image') return 'fa-regular fa-image';
		if (kind === 'video') return 'fa-solid fa-film';
		if (kind === 'telemetry') return 'fa-solid fa-location-dot';
		return 'fa-regular fa-file';
	}

	function formatFileCount(count: number) {
		return count === 1 ? `1 ${$_('processing.file_singular')}` : `${count} ${$_('processing.files')}`;
	}

	function formatTimestamp(iso?: string) {
		if (!iso) return '';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
	}

	function formatDuration(ms: number) {
		if (!Number.isFinite(ms) || ms < 0) return '0s';
		const totalSeconds = Math.floor(ms / 1000);
		const hours = Math.floor(totalSeconds / 3600);
		const minutes = Math.floor((totalSeconds % 3600) / 60);
		const seconds = totalSeconds % 60;
		if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
		if (minutes > 0) return `${minutes}m ${seconds}s`;
		return `${seconds}s`;
	}

	let now = $state(Date.now());

	function runTiming(job: ProcessingRun, currentNow: number) {
		const startedAt = job.startedAt || (job.status !== 'queued' ? job.createdAt : undefined);
		const finishedAt = job.finishedAt;
		let runtime: string | null = null;
		const startMs = startedAt ? Date.parse(startedAt) : Number.NaN;
		if (!Number.isNaN(startMs)) {
			if (finishedAt) {
				const endMs = Date.parse(finishedAt);
				if (!Number.isNaN(endMs)) runtime = formatDuration(Math.max(0, endMs - startMs));
			} else if (job.status === 'processing') {
				runtime = formatDuration(Math.max(0, currentNow - startMs));
			}
		}
		return {
			queuedAt: job.createdAt,
			startedAt,
			finishedAt,
			runtime
		};
	}

	let captures = $state<Capture[]>([]);
	let detail = $state<Capture | null>(null);
	let jobs = $state<ProcessingRun[]>([]);
	let visibleCaptures = $derived(
		captures.filter((capture) =>
			`${capture.name} ${capture.entryPath}`.toLowerCase().includes(search.toLowerCase())
		)
	);
	let visibleJobs = $derived(selected ? jobs.filter((job) => job.captureId === selected) : jobs);

	let files = $state<File[]>([]);
	let uploaded = $state(0);
	let uploading = $state(false);
	let uploadingFile = $state('');
	let uploadFailed = $state(false);
	let uploadAborted = false;
	let dragging = $state(false);
	let dragDepth = 0;

	let busy = $state(false);
	let importingId = $state<string | null>(null);
	let importStage = $state<ImportStage>('manifest');
	let importController = $state<AbortController | null>(null);
	let importFailure = $state<{ id: string; message: string } | null>(null);
	let savedEditorHref = $state('');
	let error = $state('');
	let pendingConfirm = $state<
		{ kind: 'delete-capture' } | { kind: 'delete-run'; jobId: string } | null
	>(null);

	let engine = $state<ReconstructionEngine>('odm');
	let detection = $state(false);
	let controls = $state<ProcessingControls | null>(null);
	let options = $state<ProcessingOptions>({});
	let restartOptions = $state<Record<string, ProcessingOptions>>({});
	let optionsForm = $state<{ validate: () => boolean }>();
	let restartForms = $state<Record<string, { validate: () => boolean } | undefined>>({});
	let restartSteps = $state<Record<string, ProcessingStep>>({});
	let restartEngines = $state<Record<string, ReconstructionEngine>>({});
	let restartDetection = $state<Record<string, boolean>>({});

	let excludedPaths = $derived<string[]>(
		Array.isArray(options.preparing?.excludedPaths)
			? (options.preparing?.excludedPaths as string[])
			: []
	);
	let excludedSet = $derived(new Set(excludedPaths));

	let mediaSummary = $derived.by(() => {
		const list = detail?.files || [];
		let photos = 0;
		let videos = 0;
		let telemetry = 0;
		let other = 0;
		let usablePhotos = 0;
		let usableVideos = 0;
		for (const file of list) {
			const kind = mediaKind(file.path);
			const excluded = excludedSet.has(file.path);
			if (kind === 'image') {
				photos++;
				if (!excluded) usablePhotos++;
			} else if (kind === 'video') {
				videos++;
				if (!excluded) usableVideos++;
			} else if (kind === 'telemetry') {
				telemetry++;
			} else {
				other++;
			}
		}
		return {
			photos,
			videos,
			telemetry,
			other,
			total: list.length,
			ready: usablePhotos >= 2 || usableVideos >= 1
		};
	});

	let hasVideos = $derived.by(() => {
		if (detail?.files?.length) {
			return detail.files.some((f) => mediaKind(f.path) === 'video');
		}
		if (files.length) {
			return files.some((f) => mediaKind(f.webkitRelativePath || f.name) === 'video');
		}
		return false;
	});

	let hasCompletedRun = $derived(visibleJobs.some((job) => job.status === 'completed'));
	let hasActiveRun = $derived(
		visibleJobs.some((job) => job.status === 'queued' || job.status === 'processing')
	);

	$effect(() => {
		if (!hasActiveRun) return;
		now = Date.now();
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	let workflowStep = $derived.by<1 | 2 | 3>(() => {
		if (!selected || !detail?.files?.length) return 1;
		if (hasCompletedRun) return 3;
		return 2;
	});

	let startDisabledReason = $derived.by(() => {
		if (!controls) return $_('processing.loading_controls');
		if (!selected) return $_('processing.reason_select_capture');
		if (files.length) return $_('processing.reason_finish_uploads');
		return '';
	});

	let uploadDisabledReason = $derived.by(() => {
		if (!files.length) return '';
		if (!selected && !scopedEntryPath && !entryPath.trim()) {
			return $_('processing.reason_enter_entry_path');
		}
		if (!selected && !name.trim()) {
			return $_('processing.reason_enter_name');
		}
		return '';
	});

	let totalStagedBytes = $derived(files.reduce((total, file) => total + file.size, 0));

	function reconstructionStep(job: ProcessingRun) {
		return ['preparing', 'reconstructing'].includes(
			restartSteps[job.id] || job.availableStartSteps?.[0] || ''
		);
	}

	const stages = new Set([
		'queued',
		'starting',
		'preparing',
		'uploading_to_odm',
		'reconstructing',
		'downloading',
		'detecting',
		'positioning',
		'finalizing',
		'completed',
		'failed',
		'cancelled',
		'cancelling'
	]);

	function pipelineStepStatus(
		job: ProcessingRun,
		step: ProcessingStep
	): 'done' | 'active' | 'failed' | 'pending' {
		const order: ProcessingStep[] = ['preparing', 'reconstructing', 'detecting', 'positioning'];
		const stepIdx = order.indexOf(step);
		if (job.status === 'completed') return 'done';

		const stageToIdx: Record<string, number> = {
			queued: -1,
			starting: 0,
			preparing: 0,
			uploading_to_odm: 1,
			reconstructing: 1,
			downloading: 1,
			detecting: 2,
			positioning: 3,
			finalizing: 4,
			completed: 4
		};
		const currentIdx = stageToIdx[job.stage] ?? 0;

		if (job.status === 'failed' || job.status === 'cancelled') {
			if (stepIdx < currentIdx) return 'done';
			if (stepIdx === currentIdx) return 'failed';
			return 'pending';
		}
		if (stepIdx < currentIdx) return 'done';
		if (stepIdx === currentIdx) return 'active';
		return 'pending';
	}

	let skipExisting = $state(true);
	let timer: ReturnType<typeof setTimeout>;
	let disposed = false;
	let generation = 0;
	let user = $derived(authState.user?.id);

	$effect(() => {
		const identity = user;
		const scope = scopedEntryPath;
		untrack(() => {
			generation++;
			entryPath = scope;
			files = [];
			name = '';
			uploaded = 0;
			uploadFailed = false;
			clearTimeout(timer);
			captures = [];
			jobs = [];
			detail = null;
			selected = '';
			restoredSelection = false;
			if (identity) void refresh();
		});
	});

	async function refresh() {
		clearTimeout(timer);
		const current = generation;
		const filterPath = scopedEntryPath.trim();
		try {
			const [library, runs, metadata] = await Promise.all([
				listCaptures(filterPath),
				listProcessing(filterPath),
				controls || getProcessingControls()
			]);
			if (disposed || current !== generation) return;
			controls = metadata;
			captures = library;
			jobs = runs;
			for (const job of runs) {
				if (!job.availableStartSteps?.includes(restartSteps[job.id])) delete restartSteps[job.id];
			}
			if (!restoredSelection) {
				restoredSelection = true;
				const id = page.url.searchParams.get('capture');
				if (id && library.some((capture) => capture.id === id)) {
					const capture = await getCapture(id);
					if (disposed || current !== generation) return;
					selected = id;
					detail = capture;
				}
			}
		} catch (cause) {
			if (current === generation) error = String(cause instanceof Error ? cause.message : cause);
		}
		if (!disposed && current === generation) timer = setTimeout(() => void refresh(), 4000);
	}

	async function act(action: () => Promise<void>) {
		if (!authState.requireAuth()) return;
		busy = true;
		error = '';
		try {
			await action();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			busy = false;
			if (!disposed && authState.user) await refresh();
		}
	}

	async function choose(id: string) {
		selected = id;
		detail = null;
		files = [];
		name = '';
		uploaded = 0;
		uploadFailed = false;
		options = { ...options, preparing: { ...options.preparing, excludedPaths: [] } };
		if (id)
			await act(async () => {
				detail = await getCapture(id);
			});
	}

	function fileKey(file: File) {
		return file.webkitRelativePath || file.name;
	}

	function addFiles(incoming: File[]) {
		if (!incoming.length) return;
		const existingKeys = new Set(files.map(fileKey));
		const merged = [...files];
		for (const file of incoming) {
			const key = fileKey(file);
			if (!existingKeys.has(key)) {
				existingKeys.add(key);
				merged.push(file);
			}
		}
		files = merged;
		uploadFailed = false;

		if (!selected && !name.trim()) {
			const firstRel = incoming.find((f) => f.webkitRelativePath?.includes('/'))?.webkitRelativePath;
			if (firstRel) {
				const folderName = firstRel.split('/')[0]?.trim();
				if (folderName) name = folderName;
			}
		}
	}

	function selectFiles(event: Event & { currentTarget: HTMLInputElement }) {
		addFiles(Array.from(event.currentTarget.files || []));
		event.currentTarget.value = '';
	}

	function removeStagedFile(key: string) {
		files = files.filter((file) => fileKey(file) !== key);
		if (uploaded > files.length) uploaded = files.length;
		if (!files.length) {
			uploaded = 0;
			uploadFailed = false;
		}
	}

	function clearStagedFiles() {
		files = [];
		uploaded = 0;
		uploadFailed = false;
	}

	async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
		const items = Array.from(dataTransfer.items || []);
		const entries = items
			.map((item) =>
				typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null
			)
			.filter((entry): entry is FileSystemEntry => Boolean(entry));

		if (!entries.length) {
			return Array.from(dataTransfer.files || []);
		}

		const collected: File[] = [];
		async function walk(entry: FileSystemEntry, prefix = '') {
			if (entry.isFile) {
				const file = await new Promise<File>((resolve, reject) =>
					(entry as FileSystemFileEntry).file(resolve, reject)
				);
				const relPath = prefix ? `${prefix}/${file.name}` : file.name;
				if (prefix && !file.webkitRelativePath) {
					Object.defineProperty(file, 'webkitRelativePath', { value: relPath });
				}
				collected.push(file);
			} else if (entry.isDirectory) {
				const reader = (entry as FileSystemDirectoryEntry).createReader();
				const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
				for (;;) {
					const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
						reader.readEntries(resolve, reject)
					);
					if (!batch.length) break;
					for (const child of batch) {
						await walk(child, nextPrefix);
					}
				}
			}
		}

		for (const entry of entries) {
			await walk(entry);
		}
		return collected;
	}

	function handleDragEnter(event: DragEvent) {
		event.preventDefault();
		dragDepth++;
		dragging = true;
	}

	function handleDragOver(event: DragEvent) {
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
	}

	function handleDragLeave(event: DragEvent) {
		event.preventDefault();
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0) dragging = false;
	}

	async function handleDrop(event: DragEvent) {
		event.preventDefault();
		dragDepth = 0;
		dragging = false;
		if (busy || !event.dataTransfer) return;
		const dropped = await collectDroppedFiles(event.dataTransfer);
		addFiles(dropped);
	}

	function toggleExclude(path: string) {
		const next = excludedSet.has(path)
			? excludedPaths.filter((item) => item !== path)
			: [...excludedPaths, path];
		options = {
			...options,
			preparing: {
				...options.preparing,
				excludedPaths: next
			}
		};
	}

	async function upload() {
		uploadAborted = false;
		uploading = true;
		uploadingFile = '';
		try {
			await act(async () => {
				try {
					if (!selected) {
						const targetEntry = (scopedEntryPath || entryPath).trim();
						const capture = await createCapture(targetEntry, name.trim());
						selected = capture.id;
						detail = capture;
					}
					const capture = await getCapture(selected);
					const existing = new Set(capture.files?.map((file) => file.path));
					for (let index = uploaded; index < files.length; index++) {
						if (disposed || uploadAborted) return;
						const file = files[index];
						const path = fileKey(file);
						uploadingFile = path;
						if (!skipExisting || !existing.has(path)) await uploadCaptureFile(selected, path, file);
						uploaded = index + 1;
					}
					detail = await getCapture(selected);
					files = [];
					uploaded = 0;
					uploadFailed = false;
				} catch (cause) {
					uploadFailed = true;
					throw cause;
				}
			});
		} finally {
			uploading = false;
			uploadingFile = '';
		}
	}

	async function run(captureId = selected) {
		if (!controls || !optionsForm?.validate()) return;
		let started = false;
		await act(async () => {
			await startProcessing(
				captureId,
				engine,
				detection,
				undefined,
				undefined,
				processingOptionsForRun(controls!, options, {}, 'preparing', engine)
			);
			started = true;
		});
		if (started && mode === 'captures') {
			await goto(workspaceHref('reconstruct', captureId));
		}
	}

	async function importRun(id: string) {
		await act(async () => {
			const controller = new AbortController();
			const { signal } = controller;
			const session = new EditorSession();
			let finishHandoff: (() => void) | undefined;
			importController = controller;
			importingId = id;
			importFailure = null;
			savedEditorHref = '';
			let timer: ReturnType<typeof setTimeout> | undefined;
			// Each GLB progress update renews the deadline, even on a slow connection.
			function progress(stage: ImportStage) {
				signal.throwIfAborted();
				importStage = stage;
				clearTimeout(timer);
				timer = setTimeout(() => controller.abort(new DOMException('Import stalled', 'TimeoutError')), 60_000);
			}
			const stopped = new Promise<never>((_, reject) => {
				signal.addEventListener('abort', () => reject(signal.reason), { once: true });
			});
			try {
				const result = await Promise.race([
					importProcessingResult(
						id,
						page.url.searchParams.get('draft'),
						progress,
						signal,
						session.resources
					),
					stopped
				]);
				savedEditorHref = `${base}/topos/3d/editor?draft=${encodeURIComponent(result.id)}`;
				progress('open');
				finishHandoff = session.offer(result.draft);
				await Promise.race([goto(savedEditorHref), stopped]);
			} catch (cause) {
				if (signal.aborted && signal.reason.name === 'AbortError') return;
				const reason = signal.aborted ? $_('modelLoad.timeout') : cause instanceof Error ? cause.message : String(cause);
				importFailure = { id, message: `${$_(`modelLoad.${importStage}`)} ${reason}` };
			} finally {
				clearTimeout(timer);
				controller.abort();
				finishHandoff?.();
				session.release();
				importController = null;
				importingId = null;
			}
		});
	}

	async function download(path: string) {
		await act(async () => {
			const blob = await downloadCaptureFile(selected, path);
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = path.split('/').pop()!;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		});
	}

	onMount(() => {
		void authState.refresh();
		if (!scopedEntryPath) {
			void fetchCragsFromManifest()
				.then((crags) => {
					if (!disposed) {
						knownEntryPaths = crags.map((c) => c.entryPath).filter(Boolean);
					}
				})
				.catch(() => {});
		}
		return () => {
			disposed = true;
			importController?.abort();
			generation++;
			clearTimeout(timer);
		};
	});
</script>

<div class="processing-studio reconstruction">
	<header class="studio-header">
		<div class="studio-header-title">
			<a
				href={`${base}/`}
				class="tool-btn shrink-0"
				title={$_('ui.back_to_launcher')}
				aria-label={$_('ui.back_to_launcher')}
			>
				<i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
			</a>
			<h1>{$_('processing.captures_title')}</h1>
		</div>
		{#if scopedEntryPath}
			<dl class="crag-context">
				<dt>{$_('processing.entry_path')}</dt>
				<dd>{scopedEntryPath}</dd>
			</dl>
		{/if}
		{#if draftId}
			<a
				href={`${base}/topos/3d/editor?draft=${encodeURIComponent(draftId)}`}
				class="draft-context-link"
			>
				<i class="fa-solid fa-cube" aria-hidden="true"></i>
				<span>{$_('processing.back_to_draft')}</span>
			</a>
		{/if}
		<div class="studio-header-utils">
			<SessionInfo />
			<LanguageSwitcher compact />
		</div>
	</header>

	{#if !authState.user}
		<div class="signed-out">
			<h2>{$_('processing.captures_title')}</h2>
			<p>{$_('processing.captures_description')}</p>
			<button class="reconstruction-primary" onclick={() => authState.requireAuth()}>
				{$_('bolt_reconstruction.sign_in')}
			</button>
		</div>
	{:else}
		<div class="studio-layout">
			<aside class="capture-library" aria-label={$_('processing.library')}>
				<div class="library-heading">
					<h2>{$_('processing.library')}</h2>
					<span>{captures.length}</span>
				</div>
				<button
					class="new-capture"
					class:active={!selected && mode === 'captures'}
					aria-pressed={!selected && mode === 'captures'}
					disabled={busy}
					onclick={() => {
						void choose('');
						if (mode === 'processing') void goto(workspaceHref('captures', ''));
					}}
				>
					<i class="fa-solid fa-plus" aria-hidden="true"></i>{$_('processing.new_capture')}
				</button>
				<label class="library-search">
					<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
					<input
						bind:value={search}
						placeholder={$_('processing.search')}
						aria-label={$_('processing.search')}
					/>
					{#if search}
						<button
							type="button"
							class="search-clear"
							aria-label={$_('processing.clear_search')}
							onclick={() => (search = '')}
						>
							<i class="fa-solid fa-xmark" aria-hidden="true"></i>
						</button>
					{/if}
				</label>
				<div class="capture-list">
					{#each visibleCaptures as capture}
						{@const latest = jobs.find((job) => job.captureId === capture.id)}
						<button
							class="capture-item"
							class:active={selected === capture.id}
							aria-pressed={selected === capture.id}
							disabled={busy}
							onclick={() => void choose(capture.id)}
						>
							<span class="capture-icon">
								<i class="fa-regular fa-images" aria-hidden="true"></i>
							</span>
							<span class="capture-copy">
								<strong>{capture.name}</strong>
								<span>
									{formatFileCount(capture.uploadedCount || 0)} · {size(capture.totalBytes)}
								</span>
								{#if !scopedEntryPath && capture.entryPath}
									<span class="capture-path">{capture.entryPath}</span>
								{/if}
								{#if latest}
									<span class="capture-status" data-status={latest.status}>
										<span class="status-dot" aria-hidden="true"></span>
										{$_(
											`bolt_reconstruction.status_${latest.cancelRequested ? 'cancelling' : latest.status}`
										)}{latest.status === 'processing' ? ` · ${latest.progress}%` : ''}
									</span>
								{/if}
							</span>
						</button>
					{:else}
						<p class="library-empty">{$_('processing.no_captures')}</p>
					{/each}
				</div>
			</aside>

			<main class="capture-workspace">
				<ol class="workflow-stepper" aria-label={$_('processing.workflow_steps')}>
					<li class:done={workflowStep > 1} class:current={workflowStep === 1}>
						<span class="step-num">
							{#if workflowStep > 1}<i class="fa-solid fa-check" aria-hidden="true"></i>{:else}1{/if}
						</span>
						<span>{$_('processing.step_upload')}</span>
					</li>
					<li class="step-sep" aria-hidden="true"></li>
					<li class:done={workflowStep > 2} class:current={workflowStep === 2}>
						<span class="step-num">
							{#if workflowStep > 2}<i class="fa-solid fa-check" aria-hidden="true"></i>{:else}2{/if}
						</span>
						<span>{$_('processing.step_reconstruct')}</span>
					</li>
					<li class="step-sep" aria-hidden="true"></li>
					<li class:current={workflowStep === 3}>
						<span class="step-num">3</span>
						<span>{$_('processing.step_import')}</span>
					</li>
				</ol>

				<div class="workspace-heading">
					<span class="eyebrow">
						{detail ? $_('processing.capture') : $_('processing.new_capture')}
					</span>
					<h2>
						{detail?.name || $_(mode === 'captures' ? 'processing.new_capture' : 'processing.runs')}
					</h2>
					<p>
						{$_(mode === 'captures' ? 'processing.captures_description' : 'processing.description')}
					</p>
				</div>

				<nav class="workspace-tabs" aria-label={$_('processing.title')}>
					<a
						aria-current={mode === 'captures' ? 'page' : undefined}
						aria-label={$_('processing.originals')}
						data-sveltekit-noscroll
						href={workspaceHref('captures')}
					>
						{$_('processing.originals')}
						{#if detail?.files?.length}
							<span>{detail.files.length}</span>
						{/if}
					</a>
					<a
						aria-current={mode === 'processing' ? 'page' : undefined}
						aria-label={$_('processing.title')}
						data-sveltekit-noscroll
						href={workspaceHref('reconstruct')}
					>
						{$_('processing.title')}
						<span class:has-active={hasActiveRun}>{visibleJobs.length}</span>
					</a>
				</nav>

				{#if error}
					<p role="alert" class="workspace-error">{error}</p>
				{/if}

				{#if mode === 'captures'}
					<section class="reconstruction-panel space-y-5 bg-white">
						{#if !selected}
							<div class="create-fields">
								{#if !scopedEntryPath}
									<label class="block text-ui-label">
										{$_('processing.entry_path')}
										<input
											class="reconstruction-input mt-1.5 w-full"
											list="capture-entry-paths"
											placeholder={$_('processing.entry_path_placeholder')}
											bind:value={entryPath}
											disabled={busy}
										/>
										{#if knownEntryPaths.length}
											<datalist id="capture-entry-paths">
												{#each knownEntryPaths as path}
													<option value={path}></option>
												{/each}
											</datalist>
										{/if}
									</label>
								{/if}
								<label class="block text-ui-label">
									{$_('bolt_reconstruction.name')}
									<input
										class="reconstruction-input mt-1.5 w-full"
										placeholder={$_('processing.name_placeholder')}
										bind:value={name}
										disabled={busy}
									/>
								</label>
							</div>
						{/if}

						{#if detail}
							<div class="media-summary-bar">
								<div class="media-counts">
									{#if mediaSummary.photos > 0}
										<span class="media-pill">
											<i class="fa-regular fa-image" aria-hidden="true"></i>
											{mediaSummary.photos}
											{mediaSummary.photos === 1
												? $_('processing.photo_singular')
												: $_('processing.photos')}
										</span>
									{/if}
									{#if mediaSummary.videos > 0}
										<span class="media-pill">
											<i class="fa-solid fa-film" aria-hidden="true"></i>
											{mediaSummary.videos}
											{mediaSummary.videos === 1
												? $_('processing.video_singular')
												: $_('processing.videos')}
										</span>
									{/if}
									{#if mediaSummary.telemetry > 0}
										<span class="media-pill">
											<i class="fa-solid fa-location-dot" aria-hidden="true"></i>
											{mediaSummary.telemetry} SRT
										</span>
									{/if}
									<span class="media-size">{size(detail.totalBytes)}</span>
								</div>
								<span class="readiness-pill" class:ready={mediaSummary.ready}>
									<i
										class={mediaSummary.ready
											? 'fa-solid fa-circle-check'
											: 'fa-solid fa-circle-info'}
										aria-hidden="true"
									></i>
									{mediaSummary.ready
										? $_('processing.ready_to_reconstruct')
										: $_('processing.needs_more_media')}
								</span>
							</div>
						{/if}

						<div
							class="upload-zone"
							class:compact-upload={!!detail?.files?.length}
							class:dragging
							role="region"
							aria-label={$_('processing.add_media')}
							ondragenter={handleDragEnter}
							ondragover={handleDragOver}
							ondragleave={handleDragLeave}
							ondrop={handleDrop}
						>
							<i class="fa-solid fa-arrow-up-from-bracket" aria-hidden="true"></i>
							<h3>{dragging ? $_('processing.drop_here') : $_('processing.add_media')}</h3>
							<p>{$_('processing.drop_hint')}</p>
							<div class="upload-choices">
								<label class="file-choice">
									{$_('processing.browse_files')}
									<input
										type="file"
										multiple
										onchange={selectFiles}
										disabled={busy}
										aria-label={$_('processing.media')}
									/>
								</label>
								<label class="file-choice secondary-choice">
									{$_('bolt_reconstruction.folder')}
									<input
										type="file"
										multiple
										webkitdirectory
										onchange={selectFiles}
										disabled={busy}
										aria-label={$_('bolt_reconstruction.folder')}
									/>
								</label>
							</div>
						</div>

						{#if files.length}
							<div class="staged-box">
								<div class="staged-header">
									<div>
										<strong>{$_('processing.staged_files')}</strong>
										<span class="staged-meta">
											{formatFileCount(files.length)} · {size(totalStagedBytes)}
										</span>
									</div>
									{#if !uploading}
										<button
											type="button"
											class="text-link-muted"
											disabled={busy}
											onclick={clearStagedFiles}
										>
											{$_('processing.clear_staged')}
										</button>
									{/if}
								</div>

								<ul class="staged-list">
									{#each files as file, i (fileKey(file))}
										{@const key = fileKey(file)}
										{@const kind = mediaKind(key)}
										<li class:uploaded={i < uploaded}>
											<i class={mediaIcon(kind)} aria-hidden="true"></i>
											<span class="staged-name">{key}</span>
											<span class="file-size">{size(file.size)}</span>
											{#if i < uploaded}
												<i class="fa-solid fa-check text-emerald-700" aria-hidden="true"></i>
											{:else if !uploading}
												<button
													type="button"
													class="row-icon-btn"
													aria-label={`${$_('ui.delete')} ${key}`}
													onclick={() => removeStagedFile(key)}
												>
													<i class="fa-solid fa-xmark" aria-hidden="true"></i>
												</button>
											{/if}
										</li>
									{/each}
								</ul>

								{#if selected || uploadFailed}
									<label class="skip-existing-label">
										<input type="checkbox" bind:checked={skipExisting} disabled={busy} />
										<span>{$_('processing.skip_existing')}</span>
									</label>
								{/if}

								{#if uploading || uploaded > 0}
									<div class="upload-progress" aria-live="polite">
										<div class="upload-progress-row">
											<span>
												{uploadingFile ? uploadingFile : `${uploaded}/${files.length} ${$_('processing.files')}`}
											</span>
											<span>{uploaded}/{files.length}</span>
										</div>
										<progress
											class="upload-bar"
											value={uploaded}
											max={files.length}
											aria-label={$_('bolt_reconstruction.uploading')}
										></progress>
									</div>
								{/if}

								<div class="staged-actions">
									<button
										class="reconstruction-primary"
										disabled={busy ||
											!files.length ||
											(!selected && (!(scopedEntryPath || entryPath).trim() || !name.trim()))}
										onclick={upload}
									>
										<i class="fa-solid fa-cloud-arrow-up mr-1.5" aria-hidden="true"></i>
										{uploadFailed ? $_('processing.retry_upload') : $_('processing.upload')}
									</button>
									{#if uploading}
										<button
											type="button"
											class="reconstruction-secondary"
											onclick={() => (uploadAborted = true)}
										>
											{$_('ui.cancel')}
										</button>
									{/if}
									{#if uploadDisabledReason && !busy}
										<span class="disabled-hint">{uploadDisabledReason}</span>
									{/if}
								</div>
							</div>
						{/if}

						{#if detail}
							<div class="section-heading">
								<div class="section-heading-left">
									<h3 class="text-section-sub">{$_('processing.uploaded_files')}</h3>
									<span>
										{formatFileCount(detail.uploadedCount || 0)} · {size(detail.totalBytes)}
									</span>
								</div>
								{#if excludedPaths.length > 0}
									<span class="excluded-chip">
										{excludedPaths.length} {$_('processing.excluded_short')}
									</span>
								{/if}
							</div>
							<ul class="file-list text-body-text">
								{#each detail.files || [] as file}
									{@const kind = mediaKind(file.path)}
									{@const isExcluded = excludedSet.has(file.path)}
									<li class:is-excluded={isExcluded}>
										<button
											type="button"
											class="file-download-btn"
											disabled={busy}
											title={$_('processing.download_file')}
											onclick={() => download(file.path)}
										>
											<i class={mediaIcon(kind)} aria-hidden="true"></i>
											<span class="file-path-text">{file.path}</span>
											{#if isExcluded}
												<span class="excluded-tag">{$_('processing.excluded_badge')}</span>
											{/if}
											<span class="file-size">{size(file.bytes)}</span>
											<i class="fa-solid fa-arrow-down download-arrow" aria-hidden="true"></i>
										</button>
										<button
											type="button"
											class="exclude-toggle-btn"
											class:active={isExcluded}
											disabled={busy}
											aria-pressed={isExcluded}
											title={isExcluded
												? $_('processing.include_in_run')
												: $_('processing.exclude_from_run')}
											aria-label={isExcluded
												? $_('processing.include_in_run')
												: $_('processing.exclude_from_run')}
											onclick={() => toggleExclude(file.path)}
										>
											<i
												class={isExcluded ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye'}
												aria-hidden="true"
											></i>
										</button>
									</li>
								{/each}
							</ul>
							<div class="danger-row">
								<button
									type="button"
									class="danger-btn"
									disabled={busy || !!detail.activeJobIds?.length}
									onclick={() => (pendingConfirm = { kind: 'delete-capture' })}
								>
									<i class="fa-regular fa-trash-can" aria-hidden="true"></i>
									{$_('processing.delete_capture')}
								</button>
								{#if detail.activeJobIds?.length}
									<span class="disabled-hint">{$_('processing.delete_blocked_active')}</span>
								{/if}
							</div>
						{/if}
					</section>
				{/if}

				{#if mode === 'processing'}
					<section class="reconstruction-panel bg-white">
						<div class="runs-header">
							<h3 class="text-section-sub">{$_('processing.runs')}</h3>
							{#if !selected && visibleJobs.length > 0}
								<span class="runs-scope-note">{$_('processing.showing_all_runs')}</span>
							{/if}
						</div>

						{#if !visibleJobs.length}
							<div class="empty-runs">
								<i class="fa-solid fa-cubes" aria-hidden="true"></i>
								<p>{$_('bolt_reconstruction.no_jobs')}</p>
								{#if detail?.files?.length}
									<span>{$_('processing.empty_runs_hint')}</span>
								{/if}
							</div>
						{/if}

						{#each visibleJobs as job (job.id)}
							{@const runSteps = (
								job.runBoltDetection
									? ['preparing', 'reconstructing', 'detecting', 'positioning']
									: ['preparing', 'reconstructing']
							) as ProcessingStep[]}
							{@const timing = runTiming(job, now)}
							<article class="run-card" data-status={job.status}>
								<div class="run-card-top">
									<div class="run-card-title">
										<h3>{job.name}</h3>
									</div>
									<span
										class="run-status-pill"
										data-status={job.cancelRequested ? 'cancelling' : job.status}
									>
										{$_(
											`bolt_reconstruction.status_${job.cancelRequested ? 'cancelling' : job.status}`
										)}
									</span>
								</div>

								<dl class="run-timing">
									<div>
										<dt>
											{timing.startedAt ? $_('processing.started_at') : $_('processing.queued_at')}
										</dt>
										<dd>{formatTimestamp(timing.startedAt || timing.queuedAt) || '—'}</dd>
									</div>
									<div>
										<dt>{$_('processing.finished_at')}</dt>
										<dd>
											{#if timing.finishedAt}
												{formatTimestamp(timing.finishedAt)}
											{:else if ['queued', 'processing'].includes(job.status)}
												{$_('processing.in_progress')}
											{:else}
												—
											{/if}
										</dd>
									</div>
									<div>
										<dt>{$_('processing.runtime')}</dt>
										<dd class="runtime-val">{timing.runtime ?? '—'}</dd>
									</div>
								</dl>

								<div class="run-meta-pills">
									<span class="meta-pill">{job.engine.toUpperCase()}</span>
									{#if job.options?.reconstructing?.quality}
										<span class="meta-pill">{job.options.reconstructing.quality}</span>
									{/if}
									{#if job.runBoltDetection}
										<span class="meta-pill">
											{$_('processing.detection')} · {$_(
												`processing.placement_${job.boltPlacementMethod || 'triangle'}`
											)}
										</span>
									{/if}
									{#if !scopedEntryPath && job.entryPath}
										<span class="meta-pill subtle">{job.entryPath}</span>
									{/if}
									{#if job.sourceProcessingId}
										<span class="meta-pill subtle">
											{$_('processing.restart_origin')} · {$_(
												`processing.stage_${job.startStep || 'preparing'}`
											)}
										</span>
									{/if}
								</div>

								<ol class="pipeline-steps" aria-label={$_('processing.progress')}>
									{#each runSteps as step}
										{@const st = pipelineStepStatus(job, step)}
										<li data-state={st}>
											<span class="pip-dot" aria-hidden="true">
												{#if st === 'done'}
													<i class="fa-solid fa-check"></i>
												{:else if st === 'failed'}
													<i class="fa-solid fa-xmark"></i>
												{/if}
											</span>
											<span>{$_(`processing.pip_${step}`)}</span>
										</li>
									{/each}
								</ol>

								<p class="run-stage-line" aria-live="polite">
									{stages.has(job.stage) ? $_(`processing.stage_${job.stage}`) : job.stage} · {job.progress}%{#if job.status === 'processing' && !job.cancelRequested && job.stageCurrent !== undefined && job.stageTotal !== undefined}
										{' '}· {job.stageCurrent} / {job.stageTotal}
									{/if}
								</p>

								{#if job.status === 'processing'}
									<progress
										aria-label={$_('processing.progress')}
										class="h-2 w-full accent-creator-blue"
										value={job.progress}
										max="100"
									></progress>
								{/if}

								{#if job.error}
									<p class="run-error">{job.error}</p>
								{/if}

								{#if ['completed', 'failed', 'cancelled'].includes(job.status)}
									<details class="advanced space-y-3">
										<summary>
											<i class="fa-solid fa-rotate-right mr-1.5" aria-hidden="true"></i>
											{$_('processing.rerun_from_step')}
										</summary>
										<label class="block text-ui-label">
											{$_('processing.restart_step')}
											<select
												class="reconstruction-input mt-1.5 w-full"
												value={restartSteps[job.id] || job.availableStartSteps?.[0] || ''}
												disabled={busy || !job.availableStartSteps?.length}
												onchange={(event) =>
													(restartSteps[job.id] = event.currentTarget.value as ProcessingStep)}
											>
												{#each job.availableStartSteps || [] as step}
													<option value={step}>{$_(`processing.stage_${step}`)}</option>
												{/each}
											</select>
										</label>
										{#if reconstructionStep(job)}
											<label class="block text-ui-label">
												{$_('bolt_reconstruction.engine')}
												<select
													class="reconstruction-input mt-1.5 w-full"
													value={restartEngines[job.id] || job.engine}
													disabled={busy || !job.availableStartSteps?.length}
													onchange={(event) =>
														(restartEngines[job.id] = event.currentTarget
															.value as ReconstructionEngine)}
												>
													<option value="odm">ODM</option>
													<option value="meshroom">Meshroom</option>
													<option value="realityscan">RealityScan</option>
												</select>
											</label>
											<label class="checkbox-row">
												<input
													type="checkbox"
													checked={restartDetection[job.id] ?? job.runBoltDetection}
													disabled={busy || !job.availableStartSteps?.length}
													onchange={(event) =>
														(restartDetection[job.id] = event.currentTarget.checked)}
												/>
												<span>{$_('processing.detection')}</span>
											</label>
										{:else if job.availableStartSteps?.length}
											<p class="text-micro-data text-warm-gray-500">
												{$_('processing.restart_detection_required')}
											</p>
										{/if}

										{#if controls}
											<ProcessingStepOptions
												{controls}
												bind:this={restartForms[job.id]}
												values={restartOptions[job.id] || {}}
												source={job.options || {
													positioning: { method: job.boltPlacementMethod || 'triangle' }
												}}
												fromStep={restartSteps[job.id] ||
													job.availableStartSteps?.[0] ||
													'preparing'}
												engine={reconstructionStep(job)
													? restartEngines[job.id] || job.engine
													: job.engine}
												detection={reconstructionStep(job)
													? (restartDetection[job.id] ?? job.runBoltDetection)
													: true}
												disabled={busy || !job.availableStartSteps?.length}
												onchange={(values) => (restartOptions[job.id] = values)}
											/>
										{/if}

										<p class="text-micro-data text-warm-gray-500">
											{$_(
												job.availableStartSteps?.length
													? 'processing.restart_hint'
													: 'processing.restart_unavailable'
											)}
										</p>
										<button
											class="reconstruction-primary"
											disabled={busy || !job.availableStartSteps?.length}
											onclick={() => {
												if (!controls || !restartForms[job.id]?.validate()) return;
												void act(async () => {
													await restartProcessing(job.id, {
														fromStep: restartSteps[job.id] || job.availableStartSteps![0],
														...(reconstructionStep(job)
															? {
																	engine: restartEngines[job.id] || job.engine,
																	runBoltDetection: restartDetection[job.id] ?? job.runBoltDetection
																}
															: {}),
														options: processingOptionsForRun(
															controls!,
															restartOptions[job.id] || {},
															job.options,
															restartSteps[job.id] || job.availableStartSteps![0],
															reconstructionStep(job)
																? restartEngines[job.id] || job.engine
																: job.engine
														)
													});
												});
											}}
										>
											{$_('processing.restart')}
										</button>
									</details>
								{/if}

								<div class="run-actions">
									{#if job.status === 'completed'}
										<button
											class="reconstruction-primary"
											disabled={busy}
											aria-live="polite"
											onclick={() => importRun(job.id)}
										>
											{#if importingId === job.id}
												<i class="fa-solid fa-spinner fa-spin mr-1.5" aria-hidden="true"></i>
												{$_(`modelLoad.${importStage}`)}
											{:else}
												<i class="fa-solid fa-file-import mr-1.5" aria-hidden="true"></i>
												{$_('processing.import')}
											{/if}
										</button>
										{#if importingId === job.id && importStage !== 'save' && importStage !== 'open'}
											<button class="reconstruction-secondary" onclick={() => importController?.abort()}>
												{$_('modelLoad.cancel')}
											</button>
										{/if}
									{/if}
									{#if ['queued', 'processing'].includes(job.status)}
										<button
											class="reconstruction-secondary"
											disabled={busy || job.cancelRequested}
											onclick={() =>
												act(async () => {
													await cancelProcessing(job.id);
												})}
										>
											{$_('bolt_reconstruction.cancel')}
										</button>
									{:else}
										<button
											type="button"
											class="reconstruction-secondary"
											disabled={busy}
											onclick={() => (pendingConfirm = { kind: 'delete-run', jobId: job.id })}
										>
											{$_('processing.delete_run')}
										</button>
									{/if}
								</div>
								{#if importFailure?.id === job.id}
									<p role="alert" class="run-error">
										{importFailure.message}
										{#if savedEditorHref}
											<a href={savedEditorHref} data-sveltekit-reload class="underline">{$_('processing.back_to_draft')}</a>
										{/if}
									</p>
								{/if}
							</article>
						{/each}
					</section>
				{/if}
			</main>

			<aside class="processing-inspector" aria-label={$_('processing.start')}>
				<div class="inspector-scroll">
					<div class="inspector-header">
						<h2 class="text-section-title">{$_('processing.reconstruct')}</h2>
						<div class="source-summary" class:empty={!detail}>
							<i class="fa-solid fa-layer-group" aria-hidden="true"></i>
							<div>
								<span class="text-ui-label">{$_('processing.capture')}</span>
								<p>{detail?.name || $_('processing.select_capture')}</p>
							</div>
						</div>
					</div>

					<div class="inspector-body">
						<div class="inspector-field">
							<label class="block">
								<span class="text-ui-label">{$_('bolt_reconstruction.engine')}</span>
								<select
									class="reconstruction-input mt-1.5 w-full"
									bind:value={engine}
									disabled={busy}
								>
									<option value="odm">ODM</option>
									<option value="meshroom">Meshroom</option>
									<option value="realityscan">RealityScan</option>
								</select>
							</label>
							<span class="field-help">{$_(`processing.engine_hint_${engine}`)}</span>
						</div>

						<div class="checkbox-card">
							<label class="checkbox-card-label">
								<input type="checkbox" bind:checked={detection} disabled={busy} />
								<strong>{$_('processing.detection')}</strong>
							</label>
							<small>{$_('processing.detection_hint')}</small>
						</div>

						{#if excludedPaths.length > 0}
							<div class="excluded-summary">
								<span>
									<i class="fa-regular fa-eye-slash" aria-hidden="true"></i>
									{excludedPaths.length} {$_('processing.excluded_short')}
								</span>
								<button
									type="button"
									class="text-link-muted"
									onclick={() =>
										(options = {
											...options,
											preparing: { ...options.preparing, excludedPaths: [] }
										})}
								>
									{$_('processing.reset_excluded')}
								</button>
							</div>
						{/if}

						{#if controls}
							<ProcessingStepOptions
								{controls}
								bind:this={optionsForm}
								values={options}
								{engine}
								{detection}
								{hasVideos}
								disabled={busy}
								onchange={(values) => (options = values)}
							/>
						{/if}
					</div>
				</div>

				<div class="inspector-footer">
					{#if startDisabledReason}
						<p class="footer-hint">{startDisabledReason}</p>
					{:else}
						<p class="footer-hint">{$_('processing.run_hint')}</p>
					{/if}
					<button
						class="reconstruction-primary w-full"
						disabled={busy || !controls || !selected || !!files.length}
						onclick={() => run()}
					>
						<i class="fa-solid fa-play mr-1.5" aria-hidden="true"></i>
						{$_('processing.start')}
					</button>
				</div>
			</aside>
		</div>
	{/if}
</div>

<ConfirmModal
	open={Boolean(pendingConfirm)}
	title={pendingConfirm?.kind === 'delete-capture'
		? $_('processing.delete_capture')
		: $_('processing.delete_run')}
	message={pendingConfirm?.kind === 'delete-capture'
		? $_('processing.delete_capture_confirm')
		: $_('processing.delete_run_confirm')}
	confirmLabel={$_('ui.delete')}
	destructive
	onConfirm={async () => {
		const target = pendingConfirm;
		pendingConfirm = null;
		if (!target) return;
		if (target.kind === 'delete-capture') {
			await act(async () => {
				await deleteCapture(selected);
				selected = '';
				detail = null;
			});
		} else {
			await act(async () => {
				const { preserveProcessingImports } = await import('$lib/assets/js/processing-assets');
				await preserveProcessingImports(target.jobId);
				await deleteProcessing(target.jobId);
			});
		}
	}}
	onCancel={() => (pendingConfirm = null)}
/>

<style>
	.processing-studio {
		height: 100%;
		overflow: auto;
		background: #f6f5f4;
		color: #191817;
		font-family: var(--font-sans);
	}
	.studio-header {
		min-height: 60px;
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 16px;
		padding: 12px 20px;
		border-bottom: 1px solid rgba(0, 0, 0, 0.1);
		background: white;
		position: sticky;
		top: 0;
		z-index: 20;
	}
	.studio-header-title {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.studio-header h1 {
		font-size: 17px;
		font-weight: 700;
		letter-spacing: -0.25px;
	}
	.studio-header-utils {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-left: auto;
		flex-wrap: wrap;
	}
	.crag-context {
		border-left: 1px solid rgba(0, 0, 0, 0.1);
		padding-left: 16px;
		text-align: left;
		font-size: 12px;
		min-width: 0;
	}
	.crag-context dt {
		color: #615d59;
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.crag-context dd {
		overflow-wrap: anywhere;
		font-weight: 500;
	}
	.draft-context-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		border-radius: 2px;
		border: 1px solid rgba(0, 117, 222, 0.25);
		background: rgba(0, 117, 222, 0.06);
		color: #0075de;
		font-size: 12px;
		font-weight: 600;
	}
	.draft-context-link:hover {
		background: rgba(0, 117, 222, 0.12);
	}

	.studio-layout {
		display: grid;
		grid-template-columns: 260px minmax(0, 1fr) 320px;
		min-height: calc(100% - 61px);
	}
	.capture-library {
		padding: 20px 14px;
		border-right: 1px solid rgba(0, 0, 0, 0.1);
		background: #f6f5f4;
	}
	.library-heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 14px;
		font-size: 12px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: #615d59;
	}
	.library-heading > span {
		color: #615d59;
		font-size: 11px;
		background: rgba(0, 0, 0, 0.06);
		padding: 1px 6px;
		border-radius: 2px;
	}
	.new-capture {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
		min-height: 38px;
		border-radius: 2px;
		background: white;
		border: 1px solid rgba(0, 0, 0, 0.14);
		font-size: 12px;
		font-weight: 600;
		transition: border-color 120ms ease, color 120ms ease, background 120ms ease;
	}
	.new-capture:hover:not(:disabled) {
		border-color: #0075de;
		color: #0075de;
	}
	.new-capture.active {
		border-color: #0075de;
		background: rgba(0, 117, 222, 0.06);
		color: #0075de;
	}
	.library-search {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 10px;
		margin: 12px 0 10px;
		border-radius: 2px;
		border: 1px solid rgba(0, 0, 0, 0.08);
		background: white;
		color: #a39e98;
		font-size: 12px;
	}
	.library-search:focus-within {
		border-color: #0075de;
	}
	.library-search input {
		width: 100%;
		min-width: 0;
		background: transparent;
		color: #191817;
		outline: none;
	}
	.search-clear {
		color: #615d59;
		padding: 2px 4px;
	}
	.search-clear:hover {
		color: #191817;
	}
	.capture-list {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.capture-item {
		width: 100%;
		display: flex;
		gap: 10px;
		padding: 12px 10px;
		text-align: left;
		border-radius: 2px;
		border: 1px solid transparent;
		border-left: 2px solid transparent;
		transition: background 120ms ease, border-color 120ms ease;
	}
	.capture-item:hover:not(:disabled) {
		background: rgba(0, 0, 0, 0.04);
	}
	.capture-item.active {
		background: white;
		border-color: rgba(0, 0, 0, 0.1);
		border-left-color: #0075de;
	}
	.capture-icon {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		flex-shrink: 0;
		border-radius: 2px;
		background: #eeece9;
		color: #615d59;
		font-size: 13px;
	}
	.capture-item.active .capture-icon {
		background: rgba(0, 117, 222, 0.1);
		color: #0075de;
	}
	.capture-copy {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 3px;
	}
	.capture-copy strong {
		overflow-wrap: anywhere;
		font-size: 13px;
		font-weight: 600;
		color: rgba(0, 0, 0, 0.95);
	}
	.capture-copy > span {
		font-size: 11px;
		color: #615d59;
	}
	.capture-path {
		font-size: 10px;
		color: #8a847e;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.capture-copy .capture-status {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-weight: 600;
		color: #0075de;
		margin-top: 2px;
	}
	.status-dot {
		width: 6px;
		height: 6px;
		border-radius: 999px;
		background: currentColor;
	}
	.capture-copy .capture-status[data-status='completed'] {
		color: #2a7a56;
	}
	.capture-copy .capture-status[data-status='failed'] {
		color: #be123c;
	}
	.capture-copy .capture-status[data-status='cancelled'] {
		color: #615d59;
	}
	.library-empty {
		margin-top: 20px;
		padding: 12px;
		color: #615d59;
		font-size: 12px;
		line-height: 1.6;
	}

	.capture-workspace {
		min-width: 0;
		padding: 24px clamp(20px, 3vw, 44px) 40px;
		background: white;
	}
	.workflow-stepper {
		display: flex;
		align-items: center;
		gap: 8px;
		list-style: none;
		padding: 0 0 18px;
		margin: 0 0 20px;
		border-bottom: 1px solid rgba(0, 0, 0, 0.08);
		font-size: 11px;
		font-weight: 600;
		color: #a39e98;
	}
	.workflow-stepper li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
	}
	.workflow-stepper li.current {
		color: rgba(0, 0, 0, 0.95);
	}
	.workflow-stepper li.done {
		color: #2a7a56;
	}
	.step-num {
		display: inline-grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 999px;
		font-size: 10px;
		background: #eeece9;
		color: #615d59;
	}
	.workflow-stepper li.current .step-num {
		background: #0075de;
		color: white;
	}
	.workflow-stepper li.done .step-num {
		background: #2a7a56;
		color: white;
	}
	.step-sep {
		flex: 1;
		max-width: 36px;
		height: 1px;
		background: rgba(0, 0, 0, 0.12);
	}

	.eyebrow {
		font-size: 10px;
		font-weight: 600;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: #615d59;
	}
	.workspace-heading h2 {
		margin: 4px 0 6px;
		font-size: 26px;
		font-weight: 700;
		letter-spacing: -0.6px;
		overflow-wrap: anywhere;
	}
	.workspace-heading p {
		color: #615d59;
		font-size: 13px;
		line-height: 1.5;
	}
	.workspace-tabs {
		display: flex;
		gap: 24px;
		margin-top: 20px;
		border-bottom: 1px solid rgba(0, 0, 0, 0.1);
	}
	.workspace-tabs a {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 0;
		margin-bottom: -1px;
		border-bottom: 2px solid transparent;
		color: #615d59;
		font-size: 13px;
		font-weight: 600;
	}
	.workspace-tabs a:hover {
		color: #191817;
	}
	.workspace-tabs a[aria-current='page'] {
		color: #191817;
		border-color: #0075de;
	}
	.workspace-tabs span {
		font-size: 10px;
		background: #eeece9;
		color: #615d59;
		padding: 2px 6px;
		border-radius: 2px;
	}
	.workspace-tabs span.has-active {
		background: rgba(0, 117, 222, 0.12);
		color: #0075de;
	}

	.reconstruction-panel {
		border: 0;
		padding: 20px 0 0;
		margin-top: 0;
	}
	.create-fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 14px;
	}

	.media-summary-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
		padding: 10px 12px;
		border-radius: 2px;
		border: 1px solid rgba(0, 0, 0, 0.08);
		background: #f6f5f4;
	}
	.media-counts {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
		font-size: 12px;
		color: rgba(0, 0, 0, 0.85);
	}
	.media-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-weight: 600;
	}
	.media-pill i {
		color: #615d59;
		font-size: 11px;
	}
	.media-size {
		color: #615d59;
		font-size: 11px;
	}
	.readiness-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 8px;
		border-radius: 2px;
		font-size: 11px;
		font-weight: 600;
		background: rgba(180, 83, 9, 0.1);
		color: #92400e;
	}
	.readiness-pill.ready {
		background: rgba(42, 122, 86, 0.1);
		color: #2a7a56;
	}

	.upload-zone {
		padding: 28px 16px;
		text-align: center;
		border: 1px dashed #c9c5c0;
		border-radius: 2px;
		background: #faf9f8;
		transition: border-color 120ms ease, background 120ms ease;
	}
	.upload-zone.dragging {
		border-color: #0075de;
		background: rgba(0, 117, 222, 0.05);
	}
	.compact-upload {
		padding: 18px 16px;
	}
	.compact-upload > i {
		display: none;
	}
	.upload-zone > i {
		font-size: 22px;
		color: #a39e98;
		margin-bottom: 12px;
	}
	.upload-zone.dragging > i {
		color: #0075de;
	}
	.upload-zone h3 {
		font-size: 14px;
		font-weight: 600;
	}
	.upload-zone p {
		color: #615d59;
		margin-top: 4px;
		font-size: 12px;
	}
	.upload-choices {
		display: flex;
		justify-content: center;
		gap: 8px;
		margin-top: 16px;
		flex-wrap: wrap;
	}
	.file-choice {
		position: relative;
		overflow: hidden;
		padding: 9px 14px;
		border-radius: 2px;
		background: var(--color-creator-blue);
		color: white;
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}
	.file-choice:hover {
		background: var(--color-creator-blue-active);
	}
	.file-choice input {
		position: absolute;
		inset: 0;
		opacity: 0;
		width: 100%;
		height: 100%;
		cursor: pointer;
	}
	.file-choice:focus-within {
		outline: 2px solid #0075de;
		outline-offset: 2px;
	}
	.secondary-choice {
		background: white;
		color: #191817;
		border: 1px solid rgba(0, 0, 0, 0.18);
	}
	.secondary-choice:hover {
		background: rgba(0, 0, 0, 0.05);
	}

	.staged-box {
		border: 1px solid rgba(0, 0, 0, 0.1);
		border-radius: 2px;
		padding: 14px;
		background: #faf9f8;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.staged-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 12px;
	}
	.staged-meta {
		margin-left: 8px;
		color: #615d59;
		font-size: 11px;
	}
	.staged-list {
		list-style: none;
		padding: 0;
		margin: 0;
		max-height: 180px;
		overflow-y: auto;
		background: white;
		border: 1px solid rgba(0, 0, 0, 0.08);
		border-radius: 2px;
	}
	.staged-list li {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 10px;
		font-size: 12px;
		border-bottom: 1px solid #eeece9;
	}
	.staged-list li:last-child {
		border-bottom: 0;
	}
	.staged-list li.uploaded {
		opacity: 0.65;
	}
	.staged-list i {
		color: #a39e98;
		font-size: 11px;
	}
	.staged-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row-icon-btn {
		padding: 2px 5px;
		color: #615d59;
		border-radius: 2px;
	}
	.row-icon-btn:hover {
		background: rgba(0, 0, 0, 0.06);
		color: #191817;
	}
	.skip-existing-label {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 12px;
		color: #615d59;
	}
	.upload-progress {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.upload-progress-row {
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		color: #615d59;
		gap: 8px;
	}
	.upload-progress-row span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.upload-bar {
		display: block;
		width: 100%;
		height: 5px;
		border: 0;
		appearance: none;
		background: #eeece9;
	}
	.upload-bar::-webkit-progress-bar {
		background: #eeece9;
	}
	.upload-bar::-webkit-progress-value {
		background: #0075de;
	}
	.staged-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
	}
	.disabled-hint {
		font-size: 12px;
		color: #615d59;
	}
	.text-link-muted {
		font-size: 11px;
		font-weight: 600;
		color: #615d59;
	}
	.text-link-muted:hover {
		color: #0075de;
		text-decoration: underline;
	}

	.section-heading {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
		padding-top: 18px;
		border-top: 1px solid rgba(0, 0, 0, 0.08);
	}
	.section-heading-left {
		display: flex;
		align-items: baseline;
		gap: 10px;
		font-size: 11px;
		color: #615d59;
	}
	.text-section-sub {
		font-size: 14px;
		font-weight: 700;
		color: rgba(0, 0, 0, 0.95);
	}
	.excluded-chip {
		font-size: 11px;
		font-weight: 600;
		padding: 2px 7px;
		border-radius: 2px;
		background: rgba(180, 83, 9, 0.1);
		color: #92400e;
	}

	.file-list {
		list-style: none;
		padding: 0;
		margin: 0;
		max-height: 320px;
		overflow-y: auto;
		border: 1px solid rgba(0, 0, 0, 0.08);
		border-radius: 2px;
	}
	.file-list li {
		display: flex;
		align-items: center;
		border-bottom: 1px solid #eeece9;
	}
	.file-list li:last-child {
		border-bottom: 0;
	}
	.file-list li.is-excluded {
		background: #faf9f8;
	}
	.file-list li.is-excluded .file-path-text {
		text-decoration: line-through;
		color: #a39e98;
	}
	.file-download-btn {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		gap: 10px;
		padding: 10px 10px;
		text-decoration: none;
		text-align: left;
		font-size: 12px;
	}
	.file-download-btn:hover:not(:disabled) {
		color: #0075de;
		background: rgba(0, 0, 0, 0.02);
	}
	.file-download-btn > i:first-child {
		color: #8a847e;
		font-size: 12px;
		width: 14px;
		text-align: center;
		flex-shrink: 0;
	}
	.file-path-text {
		overflow-wrap: anywhere;
		min-width: 0;
	}
	.excluded-tag {
		font-size: 10px;
		font-weight: 600;
		padding: 1px 5px;
		border-radius: 2px;
		background: rgba(0, 0, 0, 0.07);
		color: #615d59;
		flex-shrink: 0;
	}
	.download-arrow {
		color: #a39e98;
		font-size: 10px;
		flex-shrink: 0;
	}
	.file-size {
		margin-left: auto;
		color: #615d59;
		font-size: 11px;
		white-space: nowrap;
	}
	.exclude-toggle-btn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		flex-shrink: 0;
		border-left: 1px solid #eeece9;
		color: #8a847e;
		font-size: 12px;
	}
	.exclude-toggle-btn:hover:not(:disabled) {
		color: #191817;
		background: rgba(0, 0, 0, 0.04);
	}
	.exclude-toggle-btn.active {
		color: #92400e;
		background: rgba(180, 83, 9, 0.08);
	}

	.danger-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 12px;
		padding-top: 12px;
		border-top: 1px solid rgba(0, 0, 0, 0.06);
	}
	.danger-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 2px;
		border: 1px solid rgba(190, 18, 60, 0.25);
		background: white;
		color: #be123c;
		font-size: 12px;
		font-weight: 600;
	}
	.danger-btn:hover:not(:disabled) {
		background: #fff1f2;
		border-color: #be123c;
	}

	/* Processing runs */
	.runs-header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}
	.runs-scope-note {
		font-size: 11px;
		color: #615d59;
	}
	.empty-runs {
		margin-top: 16px;
		padding: 36px 20px;
		text-align: center;
		border: 1px dashed rgba(0, 0, 0, 0.14);
		border-radius: 2px;
		background: #faf9f8;
		color: #615d59;
	}
	.empty-runs i {
		font-size: 22px;
		color: #a39e98;
		margin-bottom: 10px;
	}
	.empty-runs p {
		font-size: 13px;
		font-weight: 600;
		color: rgba(0, 0, 0, 0.85);
	}
	.empty-runs span {
		display: block;
		margin-top: 4px;
		font-size: 12px;
	}

	.run-card {
		margin-top: 14px;
		padding: 18px;
		border: 1px solid rgba(0, 0, 0, 0.1);
		border-left: 3px solid #a39e98;
		border-radius: 2px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.run-card[data-status='processing'],
	.run-card[data-status='queued'] {
		border-left-color: #0075de;
	}
	.run-card[data-status='completed'] {
		border-left-color: #2a7a56;
	}
	.run-card[data-status='failed'] {
		border-left-color: #be123c;
	}
	.run-card-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.run-card-title h3 {
		font-size: 15px;
		font-weight: 700;
		color: rgba(0, 0, 0, 0.95);
	}
	.run-timing {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 20px;
		margin: 0;
		padding: 8px 10px;
		border-radius: 2px;
		background: #faf9f8;
		border: 1px solid rgba(0, 0, 0, 0.06);
	}
	.run-timing > div {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 96px;
	}
	.run-timing dt {
		font-size: 10px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: #615d59;
	}
	.run-timing dd {
		margin: 0;
		font-size: 12px;
		font-weight: 500;
		color: rgba(0, 0, 0, 0.9);
		font-variant-numeric: tabular-nums;
	}
	.run-timing dd.runtime-val {
		font-weight: 600;
	}
	.run-status-pill {
		font-size: 11px;
		font-weight: 600;
		padding: 3px 8px;
		border-radius: 2px;
		background: #eeece9;
		color: #615d59;
		white-space: nowrap;
	}
	.run-status-pill[data-status='processing'],
	.run-status-pill[data-status='queued'],
	.run-status-pill[data-status='cancelling'] {
		background: rgba(0, 117, 222, 0.1);
		color: #0075de;
	}
	.run-status-pill[data-status='completed'] {
		background: rgba(42, 122, 86, 0.1);
		color: #2a7a56;
	}
	.run-status-pill[data-status='failed'] {
		background: #fff1f2;
		color: #be123c;
	}
	.run-meta-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.meta-pill {
		font-size: 11px;
		font-weight: 600;
		padding: 2px 7px;
		border-radius: 2px;
		background: #f6f5f4;
		border: 1px solid rgba(0, 0, 0, 0.08);
		color: rgba(0, 0, 0, 0.8);
	}
	.meta-pill.subtle {
		font-weight: 500;
		color: #615d59;
	}

	.pipeline-steps {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		list-style: none;
		padding: 8px 10px;
		margin: 0;
		border-radius: 2px;
		background: #faf9f8;
		border: 1px solid rgba(0, 0, 0, 0.06);
		font-size: 11px;
		font-weight: 600;
		color: #a39e98;
	}
	.pipeline-steps li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.pipeline-steps li[data-state='done'] {
		color: #2a7a56;
	}
	.pipeline-steps li[data-state='active'] {
		color: #0075de;
	}
	.pipeline-steps li[data-state='failed'] {
		color: #be123c;
	}
	.pip-dot {
		display: inline-grid;
		place-items: center;
		width: 15px;
		height: 15px;
		border-radius: 999px;
		font-size: 8px;
		background: #e5e2dd;
		color: white;
	}
	.pipeline-steps li[data-state='done'] .pip-dot {
		background: #2a7a56;
	}
	.pipeline-steps li[data-state='active'] .pip-dot {
		background: #0075de;
	}
	.pipeline-steps li[data-state='failed'] .pip-dot {
		background: #be123c;
	}
	.run-stage-line {
		font-size: 13px;
		color: rgba(0, 0, 0, 0.85);
	}
	.run-error {
		font-size: 13px;
		color: #be123c;
		background: #fff1f2;
		padding: 8px 10px;
		border-radius: 2px;
	}
	.run-card progress {
		display: block;
		width: 100%;
		height: 5px;
		border: 0;
		appearance: none;
		background: #eeece9;
	}
	.run-card progress::-webkit-progress-bar {
		background: #eeece9;
	}
	.run-card progress::-webkit-progress-value {
		background: #0075de;
	}
	.run-card progress::-moz-progress-bar {
		background: #0075de;
	}
	.run-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.advanced {
		padding: 10px 12px;
		border: 1px solid rgba(0, 0, 0, 0.1);
		border-radius: 2px;
		background: #f6f5f4;
	}
	.advanced summary {
		cursor: pointer;
		font-size: 12px;
		font-weight: 600;
		color: rgba(0, 0, 0, 0.85);
	}
	.advanced[open] summary {
		margin-bottom: 12px;
	}

	/* Right Reconstruction Inspector (sticky CTA footer) */
	.processing-inspector {
		display: flex;
		flex-direction: column;
		border-left: 1px solid rgba(0, 0, 0, 0.1);
		background: #f6f5f4;
		position: sticky;
		top: 61px;
		max-height: calc(100vh - 61px);
	}
	.inspector-scroll {
		flex: 1;
		overflow-y: auto;
		padding: 20px 20px 16px;
	}
	.inspector-header h2 {
		font-size: 18px;
		font-weight: 700;
		letter-spacing: -0.25px;
	}
	.source-summary {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 12px;
		margin-top: 12px;
		border-radius: 2px;
		border: 1px solid rgba(0, 0, 0, 0.08);
		background: white;
	}
	.source-summary.empty {
		border-style: dashed;
		background: rgba(255, 255, 255, 0.5);
	}
	.source-summary > i {
		color: #0075de;
		font-size: 13px;
	}
	.source-summary.empty > i {
		color: #a39e98;
	}
	.source-summary .text-ui-label {
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #615d59;
	}
	.source-summary p {
		font-size: 13px;
		font-weight: 600;
		overflow-wrap: anywhere;
		margin-top: 2px;
	}
	.inspector-body {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-top: 16px;
	}
	.inspector-field {
		display: flex;
		flex-direction: column;
	}
	.field-help {
		margin-top: 4px;
		font-size: 11px;
		line-height: 1.45;
		color: #615d59;
	}
	.checkbox-card {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px 12px;
		border-radius: 2px;
		border: 1px solid rgba(0, 0, 0, 0.08);
		background: white;
	}
	.checkbox-card-label {
		display: flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
	}
	.checkbox-card strong {
		font-size: 13px;
		font-weight: 600;
	}
	.checkbox-card small {
		display: block;
		padding-left: 22px;
		font-size: 11px;
		line-height: 1.4;
		color: #615d59;
	}
	.checkbox-row {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
	}
	.excluded-summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 2px;
		border: 1px solid rgba(180, 83, 9, 0.2);
		background: rgba(180, 83, 9, 0.06);
		font-size: 12px;
		color: #92400e;
	}
	.inspector-footer {
		padding: 14px 20px 18px;
		border-top: 1px solid rgba(0, 0, 0, 0.1);
		background: white;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.footer-hint {
		font-size: 11px;
		line-height: 1.45;
		color: #615d59;
	}

	.workspace-error {
		margin-top: 16px;
		border-left: 3px solid #be123c;
		background: #fff1f2;
		padding: 10px 12px;
		font-size: 13px;
		color: #9f1239;
	}
	.signed-out {
		max-width: 480px;
		margin: 80px auto;
		padding: 24px;
	}
	.signed-out h2 {
		font-size: 28px;
		font-weight: 700;
	}
	.signed-out p {
		margin: 16px 0 24px;
		color: #615d59;
	}

	@media (min-width: 1500px) {
		.studio-layout {
			grid-template-columns: 280px minmax(0, 1fr) 340px;
		}
	}
	@media (max-width: 1100px) {
		.studio-layout {
			grid-template-columns: 220px minmax(0, 1fr);
		}
		.processing-inspector {
			grid-column: 2;
			position: static;
			max-height: none;
			border-left: 0;
			border-top: 1px solid rgba(0, 0, 0, 0.1);
		}
		.capture-library {
			grid-row: 1 / 3;
		}
	}
	@media (max-width: 640px) {
		.studio-header {
			gap: 10px;
			padding: 12px 16px;
		}
		.crag-context {
			order: 3;
			width: 100%;
			border-left: 0;
			border-top: 1px solid rgba(0, 0, 0, 0.08);
			padding-left: 0;
			padding-top: 8px;
		}
		.studio-layout {
			display: flex;
			flex-direction: column;
		}
		.capture-library {
			border-right: 0;
			border-bottom: 1px solid rgba(0, 0, 0, 0.1);
			padding: 14px 16px;
		}
		.capture-list {
			max-height: 200px;
			overflow-y: auto;
		}
		.capture-workspace {
			padding: 20px 16px;
		}
		.workflow-stepper {
			font-size: 10px;
			gap: 6px;
			overflow-x: auto;
		}
		.inspector-scroll,
		.inspector-footer {
			padding-left: 16px;
			padding-right: 16px;
		}
	}

	.reconstruction .text-section-title {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.25px;
	}
	.reconstruction .text-ui-label {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.125px;
	}
	.reconstruction .text-body-text {
		font-size: 14px;
		font-weight: 400;
	}
	.reconstruction .text-micro-data {
		font-size: 11px;
		font-weight: 500;
	}
	.reconstruction-input {
		border: 1px solid rgba(0, 0, 0, 0.1);
		border-radius: 2px;
		background: rgba(0, 0, 0, 0.05);
		padding: 8px;
		color: rgba(0, 0, 0, 0.95);
		font: 400 13px var(--font-sans);
		letter-spacing: normal;
		text-transform: none;
	}
	.reconstruction-primary,
	.reconstruction-secondary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 38px;
		padding: 8px 16px;
		border-radius: 2px;
		font-size: 13px;
		font-weight: 600;
	}
	.reconstruction-primary {
		background: var(--color-creator-blue);
		color: white;
	}
	.reconstruction-primary:hover:not(:disabled) {
		background: var(--color-creator-blue-active);
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.04);
	}
	.reconstruction-secondary {
		border: 1px solid rgba(0, 0, 0, 0.14);
		background: white;
		color: rgba(0, 0, 0, 0.9);
	}
	.reconstruction-secondary:hover:not(:disabled) {
		background: rgba(0, 0, 0, 0.04);
	}
	.reconstruction-input:focus-visible,
	.reconstruction button:focus-visible,
	.reconstruction a:focus-visible {
		outline: 2px solid var(--color-creator-blue);
		outline-offset: 2px;
	}
	.reconstruction :disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}
</style>
