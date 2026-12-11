import { get, writable } from 'svelte/store';
import { env } from '$env/dynamic/public';
import {
	glyphs,
	metrics,
	selectedGlyph,
	syntaxes,
	activeFontId,
	fontDefinitions,
	metricsPresets,
	metadataPresets,
	fontMetadata
} from '$lib/stores';
import type { FontMetadata, FontMetrics } from '$lib/GTL/metrics';
import { normalizeFontMetrics } from '$lib/GTL/metrics';
import type { FontDefinition, GlyphInput, MetadataPreset, MetricsPreset, Syntax } from '$lib/types';

declare global {
	interface Window {
		__CHIRONE_PUBLIC_ENV__?: Record<string, string>;
	}
}

type CollabState = 'disabled' | 'connecting' | 'connected' | 'offline' | 'error';

type FontProjectSnapshot = {
	glyphs: Array<GlyphInput>;
	syntaxes: Array<Syntax>;
	metrics: FontMetrics;
	metadata?: FontMetadata;
	metricsPresets?: Array<MetricsPreset>;
	metadataPresets?: Array<MetadataPreset>;
	fonts?: Array<FontDefinition>;
};

type ProjectDocument = FontProjectSnapshot & {
	project: string;
	version: number;
	updatedAt: string;
};

type ProjectResponse = ProjectDocument & {
	glyphVersions?: Record<string, number>;
	syntaxVersions?: Record<string, number>;
	metricsVersion?: number;
	metadataVersion?: number;
	metricsPresetsVersions?: Record<string, number>;
	metadataPresetsVersions?: Record<string, number>;
	fontsVersions?: Record<string, number>;
};

type ProjectVersionResponse = {
	project: string;
	version: number;
	updatedAt: string;
};

type EntitySyncResponse = {
	project: string;
	entity: 'glyph' | 'syntax' | 'metrics';
	entityId?: string;
	version: number;
	projectVersion?: number;
	deleted?: boolean;
	updatedAt: string;
	payload?: unknown;
};

type EntityEvent = {
	clientId?: string;
	entity: 'glyph' | 'syntax' | 'metrics' | 'metadata' | 'font';
	entityId?: string;
	entityVersion: number;
	entityDeleted: boolean;
	payload?: unknown;
	version: number;
};

type CollabStatus = {
	enabled: boolean;
	state: CollabState;
	project: string;
	version: number;
	message: string;
};

type CollabConfig = {
	server: string;
	base: string;
	enabled: boolean;
};

type AppSHAResponse = {
	version: string;
	sha: string;
};

const collabServerDefault = normalizeCollabServer(
	(publicEnv('PUBLIC_CHIRONE_SYNC_API_BASE') ?? '').trim()
);
const collabServerOverrideAllowed =
	(publicEnv('PUBLIC_CHIRONE_ALLOW_SYNC_API_BASE_OVERRIDE') ?? '').trim() === 'true';
const collabProjectDefault = sanitizeProjectID(
	(publicEnv('PUBLIC_CHIRONE_SYNC_PROJECT') ?? '').trim() || 'default'
);
const syncAPIBaseStorageKey = 'chirone-sync-api-base';
const syncProjectStorageKey = 'chirone-sync-project';
const legacyCollabServerStorageKey = 'chirone-collab-server';
const legacyCollabProjectStorageKey = 'chirone-collab-project';
const projectPasswordHeader = 'X-Chirone-Password';
const sessionProjectPasswords = new Map<string, string>();
let activeCollabServer = loadCollabServer(collabServerDefault);
let activeCollabProject = loadCollabProject(collabProjectDefault);
let runtimeStop: (() => void) | null = null;
let activeSyncFullSnapshot: (() => Promise<void>) | null = null;

const initialStatus = buildInitialStatus(activeCollabProject);

export const collabStatus = writable<CollabStatus>(initialStatus);
export const collabConfig = writable<CollabConfig>(currentCollabConfig());
export const appVersion = writable<string>('loading');
export const collabServerSHA = writable<string>(currentCollabConfig().enabled ? 'loading' : 'n/a');
export const canOverrideCollabServer = collabServerOverrideAllowed;

export function syncProjectNow(): Promise<void> {
	if (activeSyncFullSnapshot) return activeSyncFullSnapshot();
	return Promise.resolve();
}

let singletonStop: (() => void) | null = null;

function collabVersionURL(serverBase?: string): string {
	const trimmed = (serverBase ?? '').trim().replace(/\/+$/g, '');
	return trimmed ? `${trimmed}/api/version` : '/api/version';
}

function sanitizeProjectID(raw: string): string {
	return /^[a-zA-Z0-9_-]+$/.test(raw) ? raw : 'default';
}

function normalizeCollabServer(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return '';
	if (trimmed === '/') return '/';
	return trimmed.replace(/\/+$/g, '');
}

function buildCollabConfig(server: string): CollabConfig {
	const normalized = normalizeCollabServer(server);
	if (!normalized) {
		return {
			server: '',
			base: '',
			enabled: false
		};
	}
	if (normalized === '/') {
		return {
			server: '/',
			base: '',
			enabled: true
		};
	}
	return {
		server: normalized,
		base: normalized,
		enabled: true
	};
}

function currentCollabConfig(): CollabConfig {
	return buildCollabConfig(activeCollabServer);
}

function publicEnv(name: string): string | undefined {
	if (typeof window !== 'undefined') {
		const runtimeValue = window.__CHIRONE_PUBLIC_ENV__?.[name];
		if (typeof runtimeValue === 'string') return runtimeValue;
	}
	return env[name];
}

function isObjectRecord(input: unknown): input is Record<string, unknown> {
	return typeof input === 'object' && input !== null;
}

function loadCollabServer(defaultServer: string): string {
	if (!collabServerOverrideAllowed) return defaultServer;
	if (typeof window === 'undefined') return defaultServer;
	try {
		const raw =
			window.localStorage.getItem(syncAPIBaseStorageKey) ??
			window.localStorage.getItem(legacyCollabServerStorageKey);
		if (raw === null) return defaultServer;
		return normalizeCollabServer(raw);
	} catch {
		return defaultServer;
	}
}

function loadCollabProject(defaultProject: string): string {
	if (typeof window === 'undefined') return defaultProject;
	try {
		const raw =
			window.localStorage.getItem(syncProjectStorageKey) ??
			window.localStorage.getItem(legacyCollabProjectStorageKey);
		if (!raw) return defaultProject;
		return sanitizeProjectID(raw.trim() || defaultProject);
	} catch {
		return defaultProject;
	}
}

function persistCollabServer(server: string) {
	if (!collabServerOverrideAllowed) return;
	if (typeof window === 'undefined') return;
	try {
		if (server) {
			window.localStorage.setItem(syncAPIBaseStorageKey, server);
		} else {
			window.localStorage.removeItem(syncAPIBaseStorageKey);
		}
		window.localStorage.removeItem(legacyCollabServerStorageKey);
	} catch {
		// Ignore storage failures; runtime server still changes in-memory.
	}
}

function persistCollabProject(project: string) {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(syncProjectStorageKey, project);
		window.localStorage.removeItem(legacyCollabProjectStorageKey);
	} catch {
		// Ignore storage failures; runtime project still changes in-memory.
	}
}

function buildInitialStatus(project: string): CollabStatus {
	const config = currentCollabConfig();
	return {
		enabled: config.enabled,
		state: config.enabled ? 'connecting' : 'disabled',
		project,
		version: 0,
		message: config.enabled
			? 'Connecting to collaboration server...'
			: collabServerOverrideAllowed
				? 'Collaboration disabled (set sync backend in Settings or PUBLIC_CHIRONE_SYNC_API_BASE)'
				: 'Collaboration disabled (set PUBLIC_CHIRONE_SYNC_API_BASE)'
	};
}

function coerceVersionResponse(input: unknown): AppSHAResponse | null {
	if (!isObjectRecord(input)) return null;
	if (typeof input.sha !== 'string') return null;
	if (typeof input.version !== 'string') return null;
	const sha = input.sha.trim();
	const version = input.version.trim();
	if (!sha || !version) return null;
	return { sha, version };
}

async function loadVersionInfo(versionURL: string) {
	try {
		const response = await fetch(versionURL, { cache: 'no-store' });
		if (!response.ok) {
			appVersion.set('unknown');
			collabServerSHA.set('unknown');
			return;
		}
		const payload = (await response.json()) as unknown;
		const parsed = coerceVersionResponse(payload);
		appVersion.set(parsed?.version ?? 'unknown');
		collabServerSHA.set(parsed?.sha ?? 'unknown');
	} catch {
		appVersion.set('unknown');
		collabServerSHA.set('unknown');
	}
}

export function initAppVersionInfo() {
	void loadVersionInfo(collabVersionURL(currentCollabConfig().base));
}

function stableStringify(input: unknown): string {
	try {
		return JSON.stringify(input) ?? '';
	} catch {
		return '';
	}
}

function coerceMetrics(input: unknown): FontMetrics | null {
	if (!isObjectRecord(input)) return null;

	try {
		return normalizeFontMetrics(input as any);
	} catch {
		return null;
	}
	}

function coerceFontMetadata(input: unknown): FontMetadata | null {
	if (!isObjectRecord(input)) return null;
	return input as FontMetadata;
}

function coerceMetadataPresets(input: unknown): Array<MetadataPreset> | undefined {
	if (!Array.isArray(input)) return undefined;
	const out: Array<MetadataPreset> = [];
	for (const item of input) {
		if (!isObjectRecord(item)) return undefined;
		out.push(item as MetadataPreset);
	}
	return out;
}

function coerceMetricsPresets(input: unknown): Array<MetricsPreset> | undefined {
	if (!Array.isArray(input)) return undefined;
	const out: Array<MetricsPreset> = [];
	for (const item of input) {
		if (!isObjectRecord(item)) return undefined;
		out.push(item as MetricsPreset);
	}
	return out;
}

function coerceFontDefinitions(input: unknown): Array<FontDefinition> | undefined {
	if (!Array.isArray(input)) return undefined;
	const out: Array<FontDefinition> = [];
	for (const item of input) {
		if (!isObjectRecord(item) || typeof item.id !== 'string') return undefined;
		out.push(item as FontDefinition);
	}
	return out;
}

function coerceGlyph(input: unknown): GlyphInput | null {
	if (!isObjectRecord(input)) return null;
	if (typeof input.id !== 'string' || !input.id.trim()) return null;
	if (typeof input.name !== 'string') return null;
	if (typeof input.structure !== 'string') return null;
	return input as unknown as GlyphInput;
}

function coerceSyntax(input: unknown): Syntax | null {
	if (!isObjectRecord(input)) return null;
	if (typeof input.id !== 'string' || !input.id.trim()) return null;
	return input as unknown as Syntax;
}

function coerceSnapshot(input: unknown): FontProjectSnapshot | null {
	if (!isObjectRecord(input)) return null;

	const glyphList = input.glyphs;
	const syntaxList = input.syntaxes;
	const metricMap = coerceMetrics(input.metrics);

	if (!Array.isArray(glyphList)) return null;
	if (!Array.isArray(syntaxList)) return null;
	if (!metricMap) return null;

	const parsedGlyphs: Array<GlyphInput> = [];
	for (const item of glyphList) {
		const glyph = coerceGlyph(item);
		if (!glyph) return null;
		parsedGlyphs.push(glyph);
	}

	const parsedSyntaxes: Array<Syntax> = [];
	for (const item of syntaxList) {
		const syntax = coerceSyntax(item);
		if (!syntax) return null;
		parsedSyntaxes.push(syntax);
	}

	const metadata = coerceFontMetadata(input.metadata);
	const parsedMetadataPresets = coerceMetadataPresets(input.metadataPresets);
	const parsedMetricsPresets = coerceMetricsPresets(input.metricsPresets);
	const parsedFonts = coerceFontDefinitions(input.fonts);

	return {
		glyphs: parsedGlyphs,
		syntaxes: parsedSyntaxes,
		metrics: metricMap,
		metadata: metadata ?? undefined,
		metadataPresets: parsedMetadataPresets,
		metricsPresets: parsedMetricsPresets,
		fonts: parsedFonts
	};
}

function coerceVersionMap(input: unknown): Record<string, number> {
	if (!isObjectRecord(input)) return {};
	const out: Record<string, number> = {};
	for (const [key, value] of Object.entries(input)) {
		if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
			out[key] = Math.trunc(value);
		}
	}
	return out;
}

function coerceProjectResponse(input: unknown): ProjectResponse | null {
	if (!isObjectRecord(input)) return null;

	const snapshot = coerceSnapshot(input);
	if (!snapshot) return null;

	const version = typeof input.version === 'number' ? input.version : 0;
	const updatedAt = typeof input.updatedAt === 'string' ? input.updatedAt : '';
	const project =
		typeof input.project === 'string' ? sanitizeProjectID(input.project) : activeCollabProject;

	return {
		...snapshot,
		project,
		version,
		updatedAt,
		glyphVersions: coerceVersionMap(input.glyphVersions),
		syntaxVersions: coerceVersionMap(input.syntaxVersions),
		metricsVersion:
			typeof input.metricsVersion === 'number' && Number.isFinite(input.metricsVersion)
				? Math.max(0, Math.trunc(input.metricsVersion))
				: 0,
		metadataVersion:
			typeof input.metadataVersion === 'number' && Number.isFinite(input.metadataVersion)
				? Math.max(0, Math.trunc(input.metadataVersion))
				: 0,
		fontsVersions: coerceVersionMap(input.fontsVersions)
	};
}

function coerceProjectVersionResponse(input: unknown): ProjectVersionResponse | null {
	if (!isObjectRecord(input)) return null;
	if (typeof input.version !== 'number' || !Number.isFinite(input.version)) return null;
	if (typeof input.updatedAt !== 'string') return null;
	const project =
		typeof input.project === 'string' ? sanitizeProjectID(input.project) : activeCollabProject;
	return {
		project,
		version: Math.max(0, Math.trunc(input.version)),
		updatedAt: input.updatedAt
	};
}

function coerceEntitySyncResponse(input: unknown): EntitySyncResponse | null {
	if (!isObjectRecord(input)) return null;
	const entity = input.entity;
	if (entity !== 'glyph' && entity !== 'syntax' && entity !== 'metrics') return null;
	if (typeof input.project !== 'string') return null;
	if (typeof input.version !== 'number' || !Number.isFinite(input.version)) return null;
	if (typeof input.updatedAt !== 'string') return null;

	const entityId = typeof input.entityId === 'string' ? input.entityId : undefined;
	const deleted = Boolean(input.deleted);
	const projectVersion =
		typeof input.projectVersion === 'number' && Number.isFinite(input.projectVersion)
			? Math.max(0, Math.trunc(input.projectVersion))
			: undefined;

	return {
		project: sanitizeProjectID(input.project),
		entity,
		entityId,
		version: Math.max(0, Math.trunc(input.version)),
		projectVersion,
		deleted,
		updatedAt: input.updatedAt,
		payload: input.payload
	};
}

function coerceEntityEvent(input: unknown): EntityEvent | null {
	if (!isObjectRecord(input)) return null;
	const entity = input.entity;
	if (
		entity !== 'glyph' &&
		entity !== 'syntax' &&
		entity !== 'metrics' &&
		entity !== 'metadata' &&
		entity !== 'font'
	)
		return null;
	if (typeof input.entityVersion !== 'number' || !Number.isFinite(input.entityVersion)) return null;

	const entityId = typeof input.entityId === 'string' ? input.entityId : undefined;
	const clientId = typeof input.clientId === 'string' ? input.clientId : undefined;
	const version =
		typeof input.version === 'number' && Number.isFinite(input.version) ? input.version : 0;

	return {
		clientId,
		entity,
		entityId,
		entityVersion: Math.max(0, Math.trunc(input.entityVersion)),
		entityDeleted: Boolean(input.entityDeleted),
		payload: input.payload,
		version: Math.max(0, Math.trunc(version))
	};
}

function buildClientID(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
		return crypto.randomUUID();
	}
	return `client-${Math.random().toString(36).slice(2)}`;
}

function cloneGlyph(input: GlyphInput): GlyphInput {
	return JSON.parse(JSON.stringify(input)) as GlyphInput;
}

function cloneSyntax(input: Syntax): Syntax {
	return JSON.parse(JSON.stringify(input)) as Syntax;
}

function cloneMetrics(input: FontMetrics): FontMetrics {
	return normalizeFontMetrics(JSON.parse(JSON.stringify(input)) as any);
}

export function initCollabSync(): () => void {
	if (!singletonStop) {
		singletonStop = () => {
			stopRuntime();
			singletonStop = null;
		};
	}

	if (!runtimeStop) {
		const config = currentCollabConfig();
		if (!config.enabled) {
			collabStatus.set(buildInitialStatus(activeCollabProject));
			collabServerSHA.set('n/a');
		} else {
			runtimeStop = startCollabRuntime(config.base, activeCollabProject);
		}
	}

	return singletonStop;
}

export function setCollabServer(nextServerRaw: string): string {
	if (!collabServerOverrideAllowed) return activeCollabServer;
	const nextServer = normalizeCollabServer(nextServerRaw);
	if (nextServer === activeCollabServer) return nextServer;

	activeCollabServer = nextServer;
	persistCollabServer(activeCollabServer);
	const config = currentCollabConfig();
	collabConfig.set(config);

	if (singletonStop) {
		stopRuntime();
		if (config.enabled) {
			runtimeStop = startCollabRuntime(config.base, activeCollabProject);
		} else {
			collabStatus.set(buildInitialStatus(activeCollabProject));
			collabServerSHA.set('n/a');
		}
	} else {
		collabStatus.set(buildInitialStatus(activeCollabProject));
		if (!config.enabled) {
			collabServerSHA.set('n/a');
		}
	}

	initAppVersionInfo();

	return nextServer;
}

export function setCollabProject(nextProjectRaw: string, password?: string): string {
	const nextProject = sanitizeProjectID(nextProjectRaw.trim() || 'default');
	if (password !== undefined) {
		storeProjectPassword(currentCollabConfig().base, nextProject, password);
	} else if (nextProject === activeCollabProject) {
		return nextProject;
	}

	activeCollabProject = nextProject;
	persistCollabProject(activeCollabProject);

	if (singletonStop) {
		stopRuntime();
		const config = currentCollabConfig();
		if (config.enabled) {
			runtimeStop = startCollabRuntime(config.base, activeCollabProject);
		} else {
			collabStatus.set(buildInitialStatus(activeCollabProject));
		}
	} else {
		collabStatus.update((status) => ({
			...status,
			project: activeCollabProject
		}));
	}

	return nextProject;
}

function stopRuntime() {
	if (!runtimeStop) return;
	const stop = runtimeStop;
	runtimeStop = null;
	stop();
}

function projectPasswordKey(serverBase: string, projectID: string): string {
	const server = new URL(serverBase || '/', window.location.origin).href;
	return `chirone-project-password:${JSON.stringify([server, projectID])}`;
}

export function getProjectPassword(serverBase: string, projectID: string): string {
	if (typeof window === 'undefined') return '';
	try {
		const key = projectPasswordKey(serverBase, projectID);
		return sessionProjectPasswords.get(key) ?? window.localStorage.getItem(key) ?? '';
	} catch {
		return '';
	}
}

function storeProjectPassword(serverBase: string, projectID: string, password: string) {
	if (typeof window === 'undefined') return;
	const key = projectPasswordKey(serverBase, projectID);
	try {
		if (password) {
			window.localStorage.setItem(key, password);
		} else {
			window.localStorage.removeItem(key);
		}
		sessionProjectPasswords.delete(key);
	} catch {
		sessionProjectPasswords.set(key, password);
	}
}

export function validateProjectPassword(password: string) {
	if (/[^\x20-\x7e]/.test(password) || password !== password.trim()) {
		throw new Error('Usa solo caratteri ASCII stampabili, senza spazi iniziali o finali.');
	}
}

export async function createCollabProject(
	projectID: string,
	password: string,
	adminPassword: string
): Promise<boolean> {
	validateProjectPassword(password);
	validateProjectPassword(adminPassword);
	const config = get(collabConfig);
	const response = await fetch(`${config.base}/api/project/create`, {
		method: 'POST',
		redirect: 'error',
		headers: {
			'Content-Type': 'application/json',
			'X-Chirone-Admin-Password': adminPassword
		},
		body: JSON.stringify({ project: projectID, password })
	});
	if (!response.ok) throw new Error((await response.text()) || `HTTP ${response.status}`);
	if (config !== get(collabConfig)) return false;
	setCollabProject(projectID, password);
	return true;
}

export function fetchCollabProject(
	serverBase: string,
	path: string,
	projectID: string,
	init?: RequestInit
): Promise<Response> {
	const url = `${serverBase}/api/${path}?project=${encodeURIComponent(projectID)}`;
	const password = getProjectPassword(serverBase, projectID);
	if (!password) return fetch(url, init);
	const headers = new Headers(init?.headers);
	headers.set(projectPasswordHeader, password);
	return fetch(url, { ...init, headers, redirect: 'error' });
}

function projectPasswordRejected(response: Response): boolean {
	return response.status === 401 || response.status === 403;
}

function startCollabRuntime(serverBase: string, projectID: string): () => void {
	const clientID = buildClientID();
	const runtime = new AbortController();
	const request = (path: string, init?: RequestInit) =>
		fetchCollabProject(serverBase, path, projectID, { ...init, signal: runtime.signal });
	const shaURL = `${serverBase}/api/version`;

	let stopped = false;
	let lastVersion = 0;
	let isApplyingRemote = false;
	let localSyncReady = false;
	let reconnectAttempts = 0;
	let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
	let pushTimer: ReturnType<typeof setTimeout> | undefined;
	let fullPushTimer: ReturnType<typeof setTimeout> | undefined;
	let versionPollTimer: ReturnType<typeof setInterval> | undefined;
	let nextVersionPollAt = 0;
	let inFlightReload: Promise<boolean> | null = null;
	let inFlightPush = false;
	let pendingPush = false;
	let streamController: AbortController | null = null;

	let glyphVersions = new Map<string, number>();
	let syntaxVersions = new Map<string, number>();
	let metricsVersion = 0;
	let metadataVersion = 0;
	let fontVersions = new Map<string, number>();

	let knownGlyphHashes = new Map<string, string>();
	let knownSyntaxHashes = new Map<string, string>();
	let knownMetricsHash = '';
	let knownMetadataHash = '';
	let knownFontHashes = new Map<string, string>();

	const pendingGlyphUpserts = new Map<string, GlyphInput>();
	const pendingGlyphDeletes = new Set<string>();
	const pendingSyntaxUpserts = new Map<string, Syntax>();
	const pendingSyntaxDeletes = new Set<string>();
	let pendingMetrics: FontMetrics | null = null;

	const unsubs: Array<() => void> = [];

	const setStatus = (state: CollabState, message: string) => {
		if (stopped && state !== 'disabled') return;
		collabStatus.set({
			enabled: true,
			state,
			project: projectID,
			version: lastVersion,
			message
		});
	};

	const showPasswordRequired = () => {
		setStatus('error', 'Password del progetto richiesta. Seleziona il progetto in Progetto.');
	};

	const ensureSelectedGlyph = (nextGlyphs: Array<GlyphInput>) => {
		const currentSelectedGlyph = get(selectedGlyph);
		if (currentSelectedGlyph && !nextGlyphs.some((glyph) => glyph.id === currentSelectedGlyph)) {
			selectedGlyph.set(nextGlyphs[0]?.id ?? '');
		}
	};

	const clearPendingOps = () => {
		pendingGlyphUpserts.clear();
		pendingGlyphDeletes.clear();
		pendingSyntaxUpserts.clear();
		pendingSyntaxDeletes.clear();
		pendingMetrics = null;
	};

	const refreshLocalHashes = () => {
		knownGlyphHashes = new Map(get(glyphs).map((glyph) => [glyph.id, stableStringify(glyph)]));
		knownSyntaxHashes = new Map(
			get(syntaxes).map((syntax) => [syntax.id, stableStringify(syntax)])
		);
		knownMetricsHash = stableStringify(get(metrics));
		knownMetadataHash = stableStringify(get(fontMetadata));
		knownFontHashes = new Map(
			get(fontDefinitions).map((font) => [font.id, stableStringify(font)])
		);
	};

	const applyVersionMapsFromSnapshot = (response: ProjectResponse) => {
		glyphVersions = new Map(Object.entries(response.glyphVersions ?? {}));
		syntaxVersions = new Map(Object.entries(response.syntaxVersions ?? {}));
		metricsVersion = response.metricsVersion ?? 0;
		metadataVersion = response.metadataVersion ?? 0;
		fontVersions = new Map(Object.entries(response.fontsVersions ?? {}));
	};

	const applyRemoteSnapshot = (snapshot: ProjectResponse) => {
		isApplyingRemote = true;
		glyphs.set(snapshot.glyphs);
		syntaxes.set(snapshot.syntaxes);
		metrics.set(snapshot.metrics);
		if (snapshot.metadata) fontMetadata.set(snapshot.metadata);
		if (snapshot.metadataPresets) metadataPresets.set(snapshot.metadataPresets);
		if (snapshot.metricsPresets) metricsPresets.set(snapshot.metricsPresets);
		if (snapshot.fonts) {
			fontDefinitions.set(snapshot.fonts);
			const currentFontID = get(activeFontId);
			if (!snapshot.fonts.some((font) => font.id === currentFontID)) {
				activeFontId.set(snapshot.fonts[0]?.id ?? '');
			}
		}
		ensureSelectedGlyph(snapshot.glyphs);
		isApplyingRemote = false;

		lastVersion = Math.max(lastVersion, snapshot.version);
		applyVersionMapsFromSnapshot(snapshot);
		refreshLocalHashes();
		clearPendingOps();
	};

	const applyRemoteGlyphUpsert = (
		glyph: GlyphInput,
		entityVersion: number,
		globalVersion: number
	) => {
		const current = get(glyphs);
		const index = current.findIndex((item) => item.id === glyph.id);
		const next = [...current];
		if (index >= 0) {
			next[index] = glyph;
		} else {
			next.push(glyph);
		}

		isApplyingRemote = true;
		glyphs.set(next);
		ensureSelectedGlyph(next);
		isApplyingRemote = false;

		glyphVersions.set(glyph.id, entityVersion);
		pendingGlyphUpserts.delete(glyph.id);
		pendingGlyphDeletes.delete(glyph.id);
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteGlyphDelete = (
		glyphID: string,
		_entityVersion: number,
		globalVersion: number
	) => {
		const next = get(glyphs).filter((item) => item.id !== glyphID);
		isApplyingRemote = true;
		glyphs.set(next);
		ensureSelectedGlyph(next);
		isApplyingRemote = false;

		glyphVersions.delete(glyphID);
		pendingGlyphUpserts.delete(glyphID);
		pendingGlyphDeletes.delete(glyphID);
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteSyntaxUpsert = (
		syntax: Syntax,
		entityVersion: number,
		globalVersion: number
	) => {
		const current = get(syntaxes);
		const index = current.findIndex((item) => item.id === syntax.id);
		const next = [...current];
		if (index >= 0) {
			next[index] = syntax;
		} else {
			next.push(syntax);
		}

		isApplyingRemote = true;
		syntaxes.set(next);
		isApplyingRemote = false;

		syntaxVersions.set(syntax.id, entityVersion);
		pendingSyntaxUpserts.delete(syntax.id);
		pendingSyntaxDeletes.delete(syntax.id);
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteSyntaxDelete = (
		syntaxID: string,
		_entityVersion: number,
		globalVersion: number
	) => {
		const next = get(syntaxes).filter((item) => item.id !== syntaxID);
		isApplyingRemote = true;
		syntaxes.set(next);
		isApplyingRemote = false;

		syntaxVersions.delete(syntaxID);
		pendingSyntaxUpserts.delete(syntaxID);
		pendingSyntaxDeletes.delete(syntaxID);
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteMetricsUpdate = (
		nextMetrics: FontMetrics,
		entityVersion: number,
		globalVersion: number
	) => {
		isApplyingRemote = true;
		metrics.set(nextMetrics);
		isApplyingRemote = false;

		metricsVersion = entityVersion;
		pendingMetrics = null;
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteMetadataUpdate = (
		nextMeta: FontMetadata,
		entityVersion: number,
		globalVersion: number
	) => {
		isApplyingRemote = true;
		fontMetadata.set(nextMeta);
		isApplyingRemote = false;

		metadataVersion = entityVersion;
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteFontUpsert = (
		font: FontDefinition,
		entityVersion: number,
		globalVersion: number
	) => {
		const current = get(fontDefinitions);
		const index = current.findIndex((item) => item.id === font.id);
		const next = [...current];
		if (index >= 0) {
			next[index] = font;
		} else {
			next.push(font);
		}
		isApplyingRemote = true;
		fontDefinitions.set(next);
		if (!get(activeFontId) && next.length > 0) {
			activeFontId.set(next[0].id);
		}
		isApplyingRemote = false;

		fontVersions.set(font.id, entityVersion);
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	const applyRemoteFontDelete = (
		fontID: string,
		entityVersion: number,
		globalVersion: number
	) => {
		isApplyingRemote = true;
		fontDefinitions.set(get(fontDefinitions).filter((item) => item.id !== fontID));
		isApplyingRemote = false;

		fontVersions.delete(fontID);
		lastVersion = Math.max(lastVersion, globalVersion);
		refreshLocalHashes();
	};

	function coerceSingleFont(input: unknown): FontDefinition | null {
		if (!isObjectRecord(input)) return null;
		if (typeof input.id !== 'string' || !input.id.trim()) return null;
		return input as FontDefinition;
	}

	const scheduleReconnect = () => {
		if (stopped || reconnectTimer) return;
		const delay = Math.min(10000, 500 * 2 ** reconnectAttempts);
		reconnectAttempts += 1;
		reconnectTimer = setTimeout(() => {
			reconnectTimer = undefined;
			void connectSSE();
		}, delay);
	};

	const schedulePush = (delay = 500) => {
		if (stopped || !localSyncReady || isApplyingRemote) return;
		if (pushTimer) clearTimeout(pushTimer);
		pushTimer = setTimeout(() => {
			pushTimer = undefined;
			void flushPendingOps();
		}, delay);
	};

	const syncLocalGlyphQueue = (currentGlyphs: Array<GlyphInput>) => {
		const nextHashes = new Map<string, string>();
		for (const glyph of currentGlyphs) {
			const hash = stableStringify(glyph);
			nextHashes.set(glyph.id, hash);
			if (knownGlyphHashes.get(glyph.id) !== hash && !isApplyingRemote) {
				pendingGlyphUpserts.set(glyph.id, cloneGlyph(glyph));
				pendingGlyphDeletes.delete(glyph.id);
			}
		}
		for (const glyphID of knownGlyphHashes.keys()) {
			if (!nextHashes.has(glyphID) && !isApplyingRemote) {
				pendingGlyphDeletes.add(glyphID);
				pendingGlyphUpserts.delete(glyphID);
			}
		}
		knownGlyphHashes = nextHashes;
		if (!isApplyingRemote) {
			schedulePush(400);
		}
	};

	const syncLocalSyntaxQueue = (currentSyntaxes: Array<Syntax>) => {
		const nextHashes = new Map<string, string>();
		for (const syntax of currentSyntaxes) {
			const hash = stableStringify(syntax);
			nextHashes.set(syntax.id, hash);
			if (knownSyntaxHashes.get(syntax.id) !== hash && !isApplyingRemote) {
				pendingSyntaxUpserts.set(syntax.id, cloneSyntax(syntax));
				pendingSyntaxDeletes.delete(syntax.id);
			}
		}
		for (const syntaxID of knownSyntaxHashes.keys()) {
			if (!nextHashes.has(syntaxID) && !isApplyingRemote) {
				pendingSyntaxDeletes.add(syntaxID);
				pendingSyntaxUpserts.delete(syntaxID);
			}
		}
		knownSyntaxHashes = nextHashes;
		if (!isApplyingRemote) {
			schedulePush(400);
		}
	};

	const syncLocalMetricsQueue = (currentMetrics: FontMetrics) => {
		const hash = stableStringify(currentMetrics);
		if (knownMetricsHash !== hash && !isApplyingRemote) {
			pendingMetrics = cloneMetrics(currentMetrics);
			schedulePush(400);
		}
		knownMetricsHash = hash;
	};

	const syncLocalMetadata = (currentMeta: FontMetadata) => {
		const hash = stableStringify(currentMeta);
		if (knownMetadataHash !== hash && !isApplyingRemote) {
			void pushMetadataUpdate(currentMeta);
		}
		knownMetadataHash = hash;
	};

	const syncLocalFonts = (currentFonts: Array<FontDefinition>) => {
		const nextHashes = new Map<string, string>();
		for (const font of currentFonts) {
			const hash = stableStringify(font);
			nextHashes.set(font.id, hash);
			if (knownFontHashes.get(font.id) !== hash && !isApplyingRemote) {
				void pushFontUpsert(font);
			}
		}
		for (const fontID of knownFontHashes.keys()) {
			if (!nextHashes.has(fontID) && !isApplyingRemote) {
				void pushFontDelete(fontID);
			}
		}
		knownFontHashes = nextHashes;
	};

	const pushMetadataUpdate = async (meta: FontMetadata) => {
		try {
			const body = JSON.stringify({
				clientId: clientID,
				baseVersion: metadataVersion,
				metadata: meta
			});
			const response = await request('metadata', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body
			});
			if (response.ok) {
				const p = (await response.json()) as unknown;
				if (isObjectRecord(p) && typeof p.version === 'number') {
					metadataVersion = Math.max(metadataVersion, p.version);
				}
			} else if (response.status === 409) {
				void reloadProjectSnapshot('metadata conflict');
			}
		} catch {
			/* retry on next change */
		}
	};

	const pushFontUpsert = async (font: FontDefinition) => {
		try {
			const currentVersion = fontVersions.get(font.id) ?? 0;
			const body = JSON.stringify({
				clientId: clientID,
				baseVersion: currentVersion,
				font: font
			});
			const response = await request('font', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body
			});
			if (response.ok) {
				const p = (await response.json()) as unknown;
				if (isObjectRecord(p) && typeof p.version === 'number') {
					fontVersions.set(font.id, Math.max(currentVersion, p.version));
				}
			} else if (response.status === 409) {
				void reloadProjectSnapshot('font upsert conflict');
			}
		} catch {
			/* retry on next change */
		}
	};

	const pushFontDelete = async (fontID: string) => {
		try {
			const currentVersion = fontVersions.get(fontID) ?? 0;
			const body = JSON.stringify({
				clientId: clientID,
				baseVersion: currentVersion,
				id: fontID
			});
			const response = await request('font', {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body
			});
			if (response.ok) {
				fontVersions.delete(fontID);
			} else if (response.status === 409) {
				void reloadProjectSnapshot('font delete conflict');
			}
		} catch {
			/* retry on next change */
		}
	};

	const queueFullLocalState = () => {
		pendingGlyphUpserts.clear();
		pendingGlyphDeletes.clear();
		for (const glyph of get(glyphs)) {
			pendingGlyphUpserts.set(glyph.id, cloneGlyph(glyph));
		}

		pendingSyntaxUpserts.clear();
		pendingSyntaxDeletes.clear();
		for (const syntax of get(syntaxes)) {
			pendingSyntaxUpserts.set(syntax.id, cloneSyntax(syntax));
		}

		pendingMetrics = cloneMetrics(get(metrics));
		schedulePush(0);
	};

	const pushFullSnapshot = async () => {
		if (stopped || !localSyncReady) return;
		// Clear pending individual pushes — the full snapshot covers everything
		pendingGlyphUpserts.clear();
		pendingGlyphDeletes.clear();
		pendingSyntaxUpserts.clear();
		pendingSyntaxDeletes.clear();
		pendingMetrics = null;
		try {
			const body = JSON.stringify({
				clientId: clientID,
				baseVersion: lastVersion,
				glyphs: JSON.parse(JSON.stringify(get(glyphs))),
				syntaxes: JSON.parse(JSON.stringify(get(syntaxes))),
				metrics: JSON.parse(JSON.stringify(get(metrics))),
				metadata: JSON.parse(JSON.stringify(get(fontMetadata))),
				metricsPresets: JSON.parse(JSON.stringify(get(metricsPresets))),
				metadataPresets: JSON.parse(JSON.stringify(get(metadataPresets))),
				fonts: JSON.parse(JSON.stringify(get(fontDefinitions)))
			});
			const response = await request('project', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body
			});
			if (response.status === 409) {
				const ok = await reloadProjectSnapshot('full push conflict');
				if (ok) {
					// Retry with updated version from reload
					const retryBody = JSON.stringify({
						clientId: clientID,
						baseVersion: lastVersion,
						glyphs: JSON.parse(JSON.stringify(get(glyphs))),
						syntaxes: JSON.parse(JSON.stringify(get(syntaxes))),
						metrics: JSON.parse(JSON.stringify(get(metrics))),
						metadata: JSON.parse(JSON.stringify(get(fontMetadata))),
						metricsPresets: JSON.parse(JSON.stringify(get(metricsPresets))),
						metadataPresets: JSON.parse(JSON.stringify(get(metadataPresets))),
						fonts: JSON.parse(JSON.stringify(get(fontDefinitions)))
					});
					const retryResp = await request('project', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: retryBody
					});
					if (retryResp.ok) {
						const p = (await retryResp.json()) as unknown;
						const d = coerceProjectResponse(p);
						if (d && d.version >= lastVersion) {
							lastVersion = d.version;
							applyVersionMapsFromSnapshot(d);
						}
					}
				}
				return;
			}
			if (!response.ok) return;
			const payload = (await response.json()) as unknown;
			const doc = coerceProjectResponse(payload);
			if (doc && doc.version >= lastVersion) {
				lastVersion = doc.version;
				applyVersionMapsFromSnapshot(doc);
			}
		} catch {
			// ignore push errors
		}
	};

	// Exposed via syncProjectNow() so callers can deterministically
	// push a full snapshot and await server acknowledgement.
	activeSyncFullSnapshot = async () => {
		await pushFullSnapshot();
	};

	type PendingOperation =
		| { type: 'glyph_delete'; id: string }
		| { type: 'glyph_upsert'; id: string; glyph: GlyphInput }
		| { type: 'syntax_delete'; id: string }
		| { type: 'syntax_upsert'; id: string; syntax: Syntax }
		| { type: 'metrics_update'; metrics: FontMetrics };

	const takeNextOperation = (): PendingOperation | null => {
		const glyphDelete = pendingGlyphDeletes.values().next().value as string | undefined;
		if (glyphDelete) {
			pendingGlyphDeletes.delete(glyphDelete);
			return { type: 'glyph_delete', id: glyphDelete };
		}

		const glyphUpsert = pendingGlyphUpserts.entries().next().value as
			| [string, GlyphInput]
			| undefined;
		if (glyphUpsert) {
			pendingGlyphUpserts.delete(glyphUpsert[0]);
			return { type: 'glyph_upsert', id: glyphUpsert[0], glyph: cloneGlyph(glyphUpsert[1]) };
		}

		const syntaxDelete = pendingSyntaxDeletes.values().next().value as string | undefined;
		if (syntaxDelete) {
			pendingSyntaxDeletes.delete(syntaxDelete);
			return { type: 'syntax_delete', id: syntaxDelete };
		}

		const syntaxUpsert = pendingSyntaxUpserts.entries().next().value as
			| [string, Syntax]
			| undefined;
		if (syntaxUpsert) {
			pendingSyntaxUpserts.delete(syntaxUpsert[0]);
			return { type: 'syntax_upsert', id: syntaxUpsert[0], syntax: cloneSyntax(syntaxUpsert[1]) };
		}

		if (pendingMetrics) {
			const next = pendingMetrics;
			pendingMetrics = null;
			return { type: 'metrics_update', metrics: cloneMetrics(next) };
		}

		return null;
	};

	const restoreOperation = (op: PendingOperation) => {
		switch (op.type) {
			case 'glyph_delete':
				pendingGlyphDeletes.add(op.id);
				break;
			case 'glyph_upsert':
				pendingGlyphUpserts.set(op.id, op.glyph);
				break;
			case 'syntax_delete':
				pendingSyntaxDeletes.add(op.id);
				break;
			case 'syntax_upsert':
				pendingSyntaxUpserts.set(op.id, op.syntax);
				break;
			case 'metrics_update':
				pendingMetrics = op.metrics;
				break;
		}
	};

	const handleEntityConflictResponse = (response: EntitySyncResponse) => {
		const globalVersion = response.projectVersion ?? lastVersion;
		lastVersion = Math.max(lastVersion, globalVersion);

		if (response.entity === 'glyph') {
			const glyphID = response.entityId;
			if (!glyphID) return;
			if (response.deleted) {
				applyRemoteGlyphDelete(glyphID, response.version, globalVersion);
				glyphVersions.delete(glyphID);
			} else {
				const glyph = coerceGlyph(response.payload);
				if (glyph) {
					applyRemoteGlyphUpsert(glyph, response.version, globalVersion);
				}
			}
			return;
		}

		if (response.entity === 'syntax') {
			const syntaxID = response.entityId;
			if (!syntaxID) return;
			if (response.deleted) {
				applyRemoteSyntaxDelete(syntaxID, response.version, globalVersion);
				syntaxVersions.delete(syntaxID);
			} else {
				const syntax = coerceSyntax(response.payload);
				if (syntax) {
					applyRemoteSyntaxUpsert(syntax, response.version, globalVersion);
				}
			}
			return;
		}

		const nextMetrics = coerceMetrics(response.payload);
		if (nextMetrics) {
			applyRemoteMetricsUpdate(nextMetrics, response.version, globalVersion);
		}
	};

	const executeOperation = async (op: PendingOperation): Promise<boolean> => {
		try {
			let response: Response;
			switch (op.type) {
				case 'glyph_upsert': {
					const baseVersion = glyphVersions.get(op.id) ?? 0;
					response = await request('glyph', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							clientId: clientID,
							baseVersion,
							fontId: get(activeFontId),
							glyph: op.glyph
						})
					});
					break;
				}
				case 'glyph_delete': {
					const baseVersion = glyphVersions.get(op.id) ?? 0;
					response = await request('glyph', {
						method: 'DELETE',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							clientId: clientID,
							baseVersion,
							fontId: get(activeFontId),
							id: op.id
						})
					});
					break;
				}
				case 'syntax_upsert': {
					const baseVersion = syntaxVersions.get(op.id) ?? 0;
					response = await request('syntax', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							clientId: clientID,
							baseVersion,
							syntax: op.syntax
						})
					});
					break;
				}
				case 'syntax_delete': {
					const baseVersion = syntaxVersions.get(op.id) ?? 0;
					response = await request('syntax', {
						method: 'DELETE',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							clientId: clientID,
							baseVersion,
							fontId: get(activeFontId),
							id: op.id
						})
					});
					break;
				}
				case 'metrics_update': {
					response = await request('metrics', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							clientId: clientID,
							baseVersion: metricsVersion,
							metrics: op.metrics
						})
					});
					break;
				}
			}
			if (stopped) return false;

			if (response.status === 409) {
				const payload = (await response.json().catch(() => null)) as unknown;
				if (stopped) return false;
				const conflict = coerceEntitySyncResponse(payload);
				if (conflict) {
					handleEntityConflictResponse(conflict);
				}
				setStatus('error', 'Version conflict detected; reloaded conflicting entity');
				return true;
			}

			if (!response.ok) {
				throw new Error(`sync push failed: ${response.status}`);
			}

			const payload = (await response.json()) as unknown;
			if (stopped) return false;
			const ok = coerceEntitySyncResponse(payload);
			if (!ok) {
				throw new Error('sync push failed: invalid response payload');
			}
			if (typeof ok.projectVersion === 'number') {
				lastVersion = Math.max(lastVersion, ok.projectVersion);
			}

			if (ok.entity === 'glyph' && ok.entityId) {
				if (ok.deleted) {
					glyphVersions.delete(ok.entityId);
				} else {
					glyphVersions.set(ok.entityId, ok.version);
				}
			} else if (ok.entity === 'syntax' && ok.entityId) {
				if (ok.deleted) {
					syntaxVersions.delete(ok.entityId);
				} else {
					syntaxVersions.set(ok.entityId, ok.version);
				}
			} else if (ok.entity === 'metrics') {
				metricsVersion = ok.version;
			}

			setStatus('connected', 'Synced');
			return true;
		} catch (error) {
			setStatus('offline', error instanceof Error ? error.message : 'sync push failed');
			scheduleReconnect();
			return false;
		}
	};

	const reloadProjectSnapshot = async (reason: string): Promise<boolean> => {
		if (stopped) return false;
		if (inFlightReload) {
			return inFlightReload;
		}

		inFlightReload = (async () => {
			setStatus('connecting', `Reloading snapshot (${reason})...`);
			try {
				const response = await request('project', { cache: 'no-store' });
				if (projectPasswordRejected(response)) {
					showPasswordRequired();
					return false;
				}
				if (!response.ok) {
					throw new Error(`reload failed: ${response.status}`);
				}
				const payload = (await response.json()) as unknown;
				if (stopped) return false;
				const document = coerceProjectResponse(payload);
				if (!document) {
					throw new Error('reload failed: invalid response payload');
				}
				applyRemoteSnapshot(document);
				setStatus('connected', `Reloaded snapshot (v${lastVersion})`);
				return true;
			} catch (error) {
				setStatus('offline', error instanceof Error ? error.message : 'reload failed');
				scheduleReconnect();
				return false;
			} finally {
				inFlightReload = null;
			}
		})();

		return inFlightReload;
	};

	const pollProjectVersion = async () => {
		if (stopped || !localSyncReady) return;
		const now = Date.now();
		const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
		const minInterval = hidden ? 4000 : 1200;
		if (now < nextVersionPollAt) return;
		nextVersionPollAt = now + minInterval;

		try {
			const response = await request('project-version', { cache: 'no-store' });
			if (response.status === 404 || !response.ok) return;
			const payload = (await response.json()) as unknown;
			const versionState = coerceProjectVersionResponse(payload);
			if (!versionState) return;
			if (versionState.version > lastVersion) {
				void reloadProjectSnapshot(`version poll: v${lastVersion} -> v${versionState.version}`);
			}
		} catch {
			// SSE path remains active; poll errors are intentionally ignored.
		}
	};

	const flushPendingOps = async () => {
		if (stopped || !localSyncReady) return;
		if (inFlightPush) {
			pendingPush = true;
			return;
		}
		inFlightPush = true;

		try {
			while (!stopped) {
				const op = takeNextOperation();
				if (!op) break;
				const ok = await executeOperation(op);
				if (!ok) {
					restoreOperation(op);
					break;
				}
			}
		} finally {
			inFlightPush = false;
			if (pendingPush) {
				pendingPush = false;
				schedulePush(80);
			}
		}
	};

	const handleStreamEvent = (event: string, data: string) => {
		let payload: unknown;
		try {
			payload = JSON.parse(data);
		} catch {
			return;
		}
		if (event === 'snapshot') {
			if (!isObjectRecord(payload)) return;
			const response = coerceProjectResponse(payload);
			if (!response) return;
			if (payload.clientId === clientID) {
				lastVersion = Math.max(lastVersion, response.version);
				return;
			}
			if (response.version <= lastVersion) return;
			applyRemoteSnapshot(response);
			setStatus('connected', `Received snapshot (v${lastVersion})`);
			return;
		}

		const update = coerceEntityEvent(payload);
		if (!update) return;
		if (update.clientId === clientID) {
			lastVersion = Math.max(lastVersion, update.version);
			return;
		}
		if (update.version > 0 && update.version <= lastVersion) return;
		if (update.version > 0 && update.version > lastVersion + 1) {
			void reloadProjectSnapshot(`stream gap: v${lastVersion} -> v${update.version}`);
			return;
		}

		if (update.entity === 'glyph') {
			if (!update.entityId) return;
			if (update.entityDeleted) {
				applyRemoteGlyphDelete(update.entityId, update.entityVersion, update.version);
			} else {
				const glyph = coerceGlyph(update.payload);
				if (!glyph) return;
				applyRemoteGlyphUpsert(glyph, update.entityVersion, update.version);
			}
		} else if (update.entity === 'syntax') {
			if (!update.entityId) return;
			if (update.entityDeleted) {
				applyRemoteSyntaxDelete(update.entityId, update.entityVersion, update.version);
			} else {
				const syntax = coerceSyntax(update.payload);
				if (!syntax) return;
				applyRemoteSyntaxUpsert(syntax, update.entityVersion, update.version);
			}
		} else if (update.entity === 'metrics') {
			const nextMetrics = coerceMetrics(update.payload);
			if (!nextMetrics) return;
			applyRemoteMetricsUpdate(nextMetrics, update.entityVersion, update.version);
		} else if (update.entity === 'metadata') {
			const nextMeta = coerceFontMetadata(update.payload);
			if (!nextMeta) return;
			applyRemoteMetadataUpdate(nextMeta, update.entityVersion, update.version);
		} else if (update.entity === 'font') {
			if (!update.entityId) return;
			if (update.entityDeleted) {
				applyRemoteFontDelete(update.entityId, update.entityVersion, update.version);
			} else {
				const font = coerceSingleFont(update.payload);
				if (!font) return;
				applyRemoteFontUpsert(font, update.entityVersion, update.version);
			}
		}
		setStatus('connected', `Received update (v${lastVersion})`);
	};

	const connectSSE = async () => {
		if (stopped) return;
		streamController?.abort();
		const controller = new AbortController();
		streamController = controller;
		let passwordRejected = false;
		setStatus('connecting', `Connecting stream for "${projectID}"...`);

		try {
			const response = await fetchCollabProject(serverBase, 'events', projectID, {
				headers: { Accept: 'text/event-stream' },
				cache: 'no-store',
				signal: controller.signal
			});
			if (controller.signal.aborted) return;
			passwordRejected = projectPasswordRejected(response);
			if (passwordRejected) {
				showPasswordRequired();
				return;
			}
			if (!response.ok || !response.body) return;

			reconnectAttempts = 0;
			setStatus('connected', `Realtime sync active (v${lastVersion})`);
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = '';
			try {
				while (!controller.signal.aborted) {
					const { done, value } = await reader.read();
					if (done || controller.signal.aborted) break;
					buffer += decoder.decode(value, { stream: true });

					let start = 0;
					let end: number;
					while ((end = buffer.indexOf('\n\n', start)) !== -1) {
						const newline = buffer.indexOf('\n', start);
						const dataStart = newline + 1;
						if (
							newline < end &&
							buffer.startsWith('event: ', start) &&
							buffer.startsWith('data: ', dataStart)
						) {
							handleStreamEvent(buffer.slice(start + 7, newline), buffer.slice(dataStart + 6, end));
						}
						start = end + 2;
					}
					buffer = buffer.slice(start);
				}
			} finally {
				reader.releaseLock();
			}
		} catch {
			// Network failure follows the same reconnect path as a closed stream.
		} finally {
			if (streamController === controller) streamController = null;
			if (!controller.signal.aborted && !passwordRejected) {
				setStatus('offline', 'Realtime stream disconnected, retrying...');
				scheduleReconnect();
			}
			controller.abort();
		}
	};

	const bootstrap = async () => {
		let loadedRemote = false;
		setStatus('connecting', `Loading project "${projectID}"...`);
		void loadVersionInfo(shaURL);

		try {
			const response = await request('project', { cache: 'no-store' });
			if (stopped) return;
			if (projectPasswordRejected(response)) {
				showPasswordRequired();
				return;
			}
			if (response.status === 404) {
				// Project deleted on server — clear client state
				glyphs.set([]);
				syntaxes.set([]);
				if (typeof window !== 'undefined') {
					try {
						const keys = Object.keys(window.localStorage).filter((k) =>
							k.startsWith('chirone-glyphs-')
						);
						for (const key of keys) window.localStorage.removeItem(key);
					} catch {
						/* ignore */
					}
				}
				loadedRemote = false;
			} else if (!response.ok) {
				throw new Error(`load failed: ${response.status}`);
			} else {
				const payload = (await response.json()) as unknown;
				if (stopped) return;
				const document = coerceProjectResponse(payload);
				if (!document) {
					throw new Error('load failed: invalid response payload');
				}
				applyRemoteSnapshot(document);
				loadedRemote = true;
				setStatus('connected', `Loaded snapshot (v${lastVersion})`);
			}
		} catch (error) {
			setStatus('offline', error instanceof Error ? error.message : 'load failed');
		}
		if (stopped) return;

		refreshLocalHashes();
		unsubs.push(glyphs.subscribe(syncLocalGlyphQueue));
		unsubs.push(syntaxes.subscribe(syncLocalSyntaxQueue));
		unsubs.push(metrics.subscribe(syncLocalMetricsQueue));
		unsubs.push(fontMetadata.subscribe(syncLocalMetadata));
		unsubs.push(fontDefinitions.subscribe(syncLocalFonts));

		// Push full snapshot only for presets (metadata and fonts use per-entity API)
		const debouncedFullPush = () => {
			if (!localSyncReady || isApplyingRemote) return;
			if (fullPushTimer) clearTimeout(fullPushTimer);
			fullPushTimer = setTimeout(() => {
				void pushFullSnapshot();
			}, 300);
		};
		unsubs.push(metricsPresets.subscribe(debouncedFullPush));
		unsubs.push(metadataPresets.subscribe(debouncedFullPush));

		localSyncReady = true;

		if (!loadedRemote) {
			queueFullLocalState();
			debouncedFullPush();
		}

		void connectSSE();
		versionPollTimer = setInterval(() => {
			void pollProjectVersion();
		}, 1000);
		void pollProjectVersion();
	};

	void bootstrap();

	return () => {
		stopped = true;
		localSyncReady = false;
		activeSyncFullSnapshot = null;
		runtime.abort();
		streamController?.abort();
		for (const unsub of unsubs) {
			unsub();
		}
		if (pushTimer) clearTimeout(pushTimer);
		if (reconnectTimer) clearTimeout(reconnectTimer);
		if (versionPollTimer) clearInterval(versionPollTimer);
		if (fullPushTimer) clearTimeout(fullPushTimer);
		setStatus('disabled', 'Collaboration stopped');
	};
}
