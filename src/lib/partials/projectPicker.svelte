<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import {
		collabConfig,
		collabStatus,
		createCollabProject,
		getProjectPassword,
		setCollabProject,
		validateProjectPassword
	} from '$lib/collab/client';
	import Button from '$lib/ui/button.svelte';

	const dispatch = createEventDispatcher<{ select: { project: string; created: boolean } }>();

	interface ProjectMeta {
		project: string;
		version: number;
		hasPassword: boolean;
	}

	let projects: ProjectMeta[] = [];
	let loading = true;
	let error = '';
	let selectedProject = '';
	let password = '';
	let passwordError = '';
	let authenticating = false;
	let showCreateProject = false;
	let newProjectName = '';
	let newProjectPassword = '';
	let adminPassword = '';
	let creatingProject = false;
	let createError = '';

	async function loadProjects() {
		loading = true;
		error = '';
		try {
			const res = await fetch(`${$collabConfig.base}/api/projects`, { cache: 'no-store' });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			projects = (await res.json()).projects ?? [];
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	function openProject(id: string, credential: string) {
		setCollabProject(id, credential);
		selectedProject = '';
		password = '';
		dispatch('select', { project: id, created: false });
	}

	async function handleAuth(credential: string) {
		if (!selectedProject || !credential || authenticating || creatingProject) return;
		const id = selectedProject;
		const config = $collabConfig;
		authenticating = true;
		passwordError = '';
		try {
			validateProjectPassword(credential);
			const url = `${config.base}/api/project/auth?project=${encodeURIComponent(id)}`;
			const res = await fetch(url, {
				method: 'POST',
				redirect: 'error',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ password: credential })
			});
			if (res.status === 401 || res.status === 403) {
				passwordError = 'Password non valida';
				return;
			}
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			if (config === $collabConfig && selectedProject === id) openProject(id, credential);
		} catch (e) {
			passwordError = e instanceof Error ? e.message : 'Errore';
		} finally {
			authenticating = false;
		}
	}

	function selectProject(id: string, hasPassword = false) {
		if (!hasPassword) {
			openProject(id, '');
			return;
		}
		selectedProject = id;
		password = '';
		passwordError = '';
		const saved = getProjectPassword($collabConfig.base, id);
		if (saved) void handleAuth(saved);
	}

	async function createProject() {
		const project = newProjectName.trim();
		if (!project || !adminPassword || creatingProject || authenticating) return;
		creatingProject = true;
		createError = '';
		try {
			if (!(await createCollabProject(project, newProjectPassword, adminPassword))) return;
			showCreateProject = false;
			newProjectName = '';
			newProjectPassword = '';
			adminPassword = '';
			selectedProject = '';
			password = '';
			dispatch('select', { project, created: true });
			void loadProjects();
		} catch (e) {
			createError = e instanceof Error ? e.message : String(e);
		} finally {
			creatingProject = false;
		}
	}

	onMount(() => {
		void loadProjects();
	});
</script>

{#if $collabStatus.state === 'error'}
	<p class="font-mono text-xs text-red-600" role="alert">{$collabStatus.message}</p>
{/if}

<Button
	disabled={authenticating || creatingProject}
	on:click={() => (showCreateProject = !showCreateProject)}
>
	{showCreateProject ? 'Annulla' : '+ Nuovo progetto'}
</Button>

{#if showCreateProject}
	<div class="space-y-2 rounded bg-slate-50 p-3 font-mono">
		<p class="text-xs text-slate-600">Crea un nuovo progetto (richiede password admin)</p>
		<input
			class="w-full border border-slate-400 px-3 py-2 text-sm"
			aria-label="Nome progetto"
			placeholder="Nome progetto"
			bind:value={newProjectName}
		/>
		<input
			class="w-full border border-slate-400 px-3 py-2 text-sm"
			type="password"
			aria-label="Password admin"
			placeholder="Password admin"
			bind:value={adminPassword}
		/>
		<input
			class="w-full border border-slate-400 px-3 py-2 text-sm"
			type="password"
			aria-label="Password progetto (opzionale)"
			placeholder="Password progetto (opzionale)"
			bind:value={newProjectPassword}
		/>
		{#if createError}
			<p class="font-mono text-xs text-red-600" role="alert">{createError}</p>
		{/if}
		<Button
			disabled={!newProjectName.trim() || !adminPassword || creatingProject || authenticating}
			on:click={createProject}
		>
			{creatingProject ? 'Creazione...' : 'Crea progetto'}
		</Button>
	</div>
{/if}

{#if loading}
	<p class="font-mono text-sm text-slate-500">Caricamento progetti...</p>
{:else if error}
	<p class="font-mono text-sm text-red-600" role="alert">{error}</p>
	<Button on:click={loadProjects}>Riprova</Button>
{:else if selectedProject}
	<div class="space-y-3 font-mono">
		<p class="text-sm text-slate-600">
			Il progetto <span class="font-bold">{selectedProject}</span> è protetto da password.
		</p>
		<input
			type="password"
			class="w-full border border-slate-400 px-3 py-2"
			aria-label="Password progetto"
			autocomplete="current-password"
			placeholder="Password"
			bind:value={password}
			on:keydown={(e) => e.key === 'Enter' && handleAuth(password)}
		/>
		{#if passwordError}
			<p class="text-xs text-red-600" role="alert">{passwordError}</p>
		{/if}
		<div class="flex gap-2">
			<Button disabled={authenticating} on:click={() => (selectedProject = '')}>Indietro</Button>
			<Button
				disabled={!password || authenticating || creatingProject}
				on:click={() => handleAuth(password)}
			>
				{authenticating ? 'Verifica...' : 'Accedi'}
			</Button>
		</div>
	</div>
{:else}
	<div class="space-y-2">
		{#if projects.length === 0}
			<p class="font-mono text-sm text-slate-500">Nessun progetto trovato sul server.</p>
		{:else}
			<p class="font-mono text-xs text-slate-500">Seleziona un progetto dal server:</p>
			<div class="max-h-64 space-y-1 overflow-y-auto">
				{#each projects as p (p.project)}
					<button
						class="flex w-full items-center justify-between rounded px-3 py-2 text-left font-mono text-sm hover:bg-slate-100"
						disabled={creatingProject}
						aria-pressed={$collabStatus.project === p.project}
						on:click={() => selectProject(p.project, p.hasPassword)}
					>
						<span>{p.project}</span>
						<span class="text-xs text-slate-400">
							{#if p.hasPassword}🔒{/if}
							v{p.version}
						</span>
					</button>
				{/each}
			</div>
		{/if}
		<div class="flex gap-2">
			{#if !projects.some((p) => p.project === 'default')}
				<Button disabled={creatingProject} on:click={() => selectProject('default')}>
					Usa progetto "default"
				</Button>
			{/if}
			<Button on:click={loadProjects}>Aggiorna</Button>
		</div>
	</div>
{/if}
