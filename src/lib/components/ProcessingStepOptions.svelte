<script lang="ts">
	import { _ } from 'svelte-i18n';
	import type {
		ProcessingControls,
		ProcessingOptions,
		ProcessingStep,
		ReconstructionEngine,
		OptionValue,
		ProcessingControl
	} from '$lib/api/processing';
	import { processingSteps } from '$lib/assets/js/processing-options';

	const VIDEO_KEYS = new Set(['videoFrameIntervalSeconds', 'videoStartSeconds', 'videoEndSeconds']);

	let {
		controls,
		values = {},
		source = {},
		fromStep = 'preparing',
		engine,
		detection = true,
		hasVideos = true,
		disabled = false,
		onchange
	}: {
		controls: ProcessingControls;
		values?: ProcessingOptions;
		source?: ProcessingOptions;
		fromStep?: ProcessingStep;
		engine: ReconstructionEngine;
		detection?: boolean;
		hasVideos?: boolean;
		disabled?: boolean;
		onchange: (_values: ProcessingOptions) => void;
	} = $props();

	let form: HTMLDivElement;

	const value = (step: ProcessingStep, key: string, control: ProcessingControl) =>
		values[step]?.[key] ?? source[step]?.[key] ?? control.default;

	// Null is an explicit request to restore the preset, rather than inherit the source override.
	const current = (step: ProcessingStep, key: string, control: ProcessingControl) =>
		values[step]?.[key] !== undefined
			? values[step]![key]
			: source[step]?.[key] !== undefined
				? source[step]![key]
				: control.default;

	function change(step: ProcessingStep, key: string, next: OptionValue) {
		onchange({ ...values, [step]: { ...values[step], [key]: next } });
	}

	function visible(step: ProcessingStep, key: string, control: ProcessingControl) {
		if (!hasVideos && step === 'preparing' && VIDEO_KEYS.has(key)) return false;
		return (
			(!control.engines || control.engines.includes(engine)) &&
			(!control.when ||
				Object.entries(control.when).every(
					([depKey, expected]) => value(step, depKey, controls[step][depKey]) === expected
				))
		);
	}

	function visibleEntries(step: ProcessingStep, advanced: boolean) {
		return Object.entries(controls[step]).filter(
			([key, control]) => Boolean(control.advanced) === advanced && visible(step, key, control)
		);
	}

	function activeOverrideCount(step: ProcessingStep) {
		return visibleEntries(step, true).filter(([key, control]) => {
			const val = current(step, key, control);
			if (Array.isArray(val)) return val.length > 0;
			return val !== null && val !== undefined && val !== control.default;
		}).length;
	}

	export function validate() {
		for (const input of form.querySelectorAll<
			HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
		>('input, textarea, select')) {
			if (!input.checkValidity()) {
				const details = input.closest('details');
				if (details) details.open = true;
				input.reportValidity();
				return false;
			}
		}
		return true;
	}

	function endMinimum() {
		const start = Number(
			current('preparing', 'videoStartSeconds', controls.preparing.videoStartSeconds)
		);
		return start + 0.001;
	}
</script>

{#snippet field(step: ProcessingStep, key: string, control: ProcessingControl)}
	<label class="option-field">
		<span class="option-label">
			{key === 'method' ? $_('processing.placement') : control.label}{control.unit
				? ` (${control.unit})`
				: ''}
		</span>
		{#if control.enum}
			<select
				aria-label={key === 'method' ? $_('processing.placement') : control.label}
				class="reconstruction-input w-full"
				{disabled}
				value={current(step, key, control) ?? ''}
				onchange={(event) =>
					change(
						step,
						key,
						event.currentTarget.value === ''
							? null
							: control.type === 'integer'
								? Number(event.currentTarget.value)
								: event.currentTarget.value
					)}
			>
				{#if control.nullable}<option value="">{$_('processing.use_default')}</option>{/if}
				{#each control.enum as option}
					<option value={option}>
						{key === 'method' ? $_(`processing.placement_${option}`) : option}{control.experimentalValues?.includes(
							option
						) && key !== 'method'
							? ` · ${$_('processing.experimental')}`
							: ''}{control.advancedValues?.includes(option)
							? ` · ${$_('processing.advanced')}`
							: ''}
					</option>
				{/each}
			</select>
		{:else if control.type === 'array'}
			<textarea
				aria-label={control.label}
				class="reconstruction-input w-full"
				rows="3"
				{disabled}
				value={(current(step, key, control) as string[]).join('\n')}
				oninput={(event) => {
					const paths = event.currentTarget.value
						.split('\n')
						.map((path) => path.trim())
						.filter(Boolean);
					const invalid = paths.some(
						(path) =>
							path.startsWith('/') ||
							path.includes('\\') ||
							path.split('/').some((part) => !part || part === '.' || part === '..')
					);
					event.currentTarget.setCustomValidity(invalid ? $_('processing.invalid_paths') : '');
					change(step, key, paths);
				}}
			></textarea>
		{:else}
			<input
				aria-label={control.label}
				class="reconstruction-input w-full"
				type="number"
				{disabled}
				required={!control.nullable}
				min={key === 'videoEndSeconds' ? endMinimum() : control.minimum}
				max={control.maximum}
				step={control.type === 'integer' ? 1 : 'any'}
				placeholder={control.nullable ? $_('processing.use_default') : ''}
				value={current(step, key, control) as number | null}
				oninput={(event) =>
					change(
						step,
						key,
						event.currentTarget.value === '' ? null : event.currentTarget.valueAsNumber
					)}
			/>
		{/if}
		{#if control.description}
			<span class="option-help">{control.description}</span>
		{/if}
	</label>
{/snippet}

<div bind:this={form} class="step-options">
	{#each processingSteps.slice(processingSteps.indexOf(fromStep)) as step}
		{#if detection || !['detecting', 'positioning'].includes(step)}
			{@const primaryFields = visibleEntries(step, false)}
			{@const advancedFields = visibleEntries(step, true)}
			{#if primaryFields.length > 0 || advancedFields.length > 0}
				{@const overrides = activeOverrideCount(step)}
				<fieldset class="step-group" {disabled}>
					<legend class="step-legend">{$_(`processing.stage_${step}`)}</legend>
					{#if primaryFields.length > 0}
						<div class="step-fields">
							{#each primaryFields as [key, control]}
								{@render field(step, key, control)}
							{/each}
						</div>
					{/if}
					{#if advancedFields.length > 0}
						<details class="step-advanced">
							<summary class="step-advanced-summary">
								<span>{$_('processing.advanced')}</span>
								{#if overrides > 0}
									<span class="override-badge">{overrides}</span>
								{/if}
							</summary>
							<div class="step-fields mt-2.5">
								{#each advancedFields as [key, control]}
									{@render field(step, key, control)}
								{/each}
							</div>
						</details>
					{/if}
				</fieldset>
			{/if}
		{/if}
	{/each}
</div>

<style>
	.step-options {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.step-group {
		border: 0;
		border-top: 1px solid rgba(0, 0, 0, 0.08);
		padding: 12px 0 0;
		margin: 0;
	}
	.step-legend {
		padding: 0 6px 0 0;
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #615d59;
	}
	.step-fields {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: 8px;
	}
	.option-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.option-label {
		font-size: 12px;
		font-weight: 600;
		color: rgba(0, 0, 0, 0.9);
	}
	.option-help {
		font-size: 11px;
		line-height: 1.45;
		color: #615d59;
	}
	.step-advanced {
		margin-top: 10px;
		border-radius: 2px;
		border: 1px solid rgba(0, 0, 0, 0.08);
		background: rgba(0, 0, 0, 0.02);
		padding: 8px 10px;
	}
	.step-advanced-summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		cursor: pointer;
		font-size: 11px;
		font-weight: 600;
		color: #615d59;
		user-select: none;
	}
	.step-advanced-summary:hover {
		color: rgba(0, 0, 0, 0.95);
	}
	.override-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: 2px;
		background: #0075de;
		color: white;
		font-size: 10px;
		font-weight: 700;
	}
	.reconstruction-input {
		border: 1px solid rgba(0, 0, 0, 0.1);
		border-radius: 2px;
		background: rgba(0, 0, 0, 0.05);
		padding: 7px 8px;
		color: rgba(0, 0, 0, 0.95);
		font: 400 13px var(--font-sans);
		text-transform: none;
	}
	.reconstruction-input:focus-visible {
		outline: 2px solid #0075de;
		outline-offset: 2px;
	}
	.reconstruction-input:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	textarea {
		resize: vertical;
	}
</style>
