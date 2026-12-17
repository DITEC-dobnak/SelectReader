import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cache, identity, isDiagram, readyToCompare, search, validateId, validateSelection } from './reader.mjs';
import { compareCopies } from './model-compare.mjs';
import { listDatastores } from './direct-broker.mjs';
import { AuthenticationError, prepareAuthentication, verifyCredentials, publicAuthenticationError } from './native-auth.mjs';
import { authenticateWindowsShare, WindowsShareError } from './windows-smb.mjs';
import { listModels, ModelReadError, isTransientRead, isPermanentReadError } from './direct-models.mjs';
import { loadNativeCatalog, loadNativeDetail, withNativeDetails } from './native-content.mjs';
import { ExportJob, maxConcurrentReads } from './model-export.mjs';
import { chooseExportFolder, openExportFolder } from './export-folder.mjs';
import { diagnosticLog } from './diagnostic-log.mjs';
import { sequenceOwners, sequenceProbes } from './web/relationships.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const maxAutomaticRetries = 3;

export function dataDirectory({
  appRoot = root, installed = existsSync(path.join(appRoot, 'SelectReader.install.ini')),
  localAppData = process.env.LOCALAPPDATA,
} = {}) {
  if (!installed) return appRoot;
  if (!localAppData || !path.isAbsolute(localAppData))
    throw new Error('LOCALAPPDATA must contain an absolute path for the installed Reader.');
  return path.join(localAppData, 'SelectReader', 'Data');
}

function cachedDetailForDisplay(detail) {
  const oldAttachmentWarning = ': príloha nie je textový dokument; jej bajty sa nevykresľujú ako text.';
  const attachmentWarning = ': the attachment is not a text document; its bytes are not rendered as text.';
  const warnings = detail.warnings ?? [];
  const attributes = (values, prefix = '') => Object.fromEntries(Object.entries(values).map(([name, value]) => [
    name, typeof value === 'string' && warnings.includes(`${prefix}${name}${oldAttachmentWarning}`)
      ? value.replace(/^Binárna príloha \((\d+) B\)$/, 'Binary attachment ($1 B)') : value,
  ]));
  return {
    ...detail,
    ...(detail.attributes && { attributes: attributes(detail.attributes) }),
    ...(detail.diagram?.symbols && { diagram: { ...detail.diagram, symbols: detail.diagram.symbols.map(symbol => ({
      ...symbol, ...(symbol.fields && { fields: attributes(symbol.fields, `${symbol.fields.Name}: `) }),
    })) } }),
    ...(detail.warnings && { warnings: warnings.map(warning => warning.endsWith(oldAttachmentWarning)
      ? warning.slice(0, -oldAttachmentWarning.length) + attachmentWarning
      : warning.replace(/: nepodporovaný typ ([\s\S]); zobrazené pôvodné bajty\.$/,
        ': unsupported type $1; showing the original bytes.')) }),
  };
}

export function currentWindowsIdentity({
  platform = process.platform, username = os.userInfo().username, domain = process.env.USERDOMAIN, computer = process.env.COMPUTERNAME,
} = {}) {
  if (platform !== 'win32') throw Object.assign(new Error('Prefilling the Windows account is not available on this system.'), { status: 501 });
  if (![username, domain].every(value => typeof value === 'string' && value && !/[\u0000-\u001f\u007f\\]/.test(value)))
    throw Object.assign(new Error('The Windows process account could not be determined reliably. Enter it manually using whoami.'), { status: 503 });
  return {
    username, domain, qualifiedUsername: `${domain}\\${username}`, source: 'windows-process',
    isLocalAccount: typeof computer === 'string' && computer ? domain.toLowerCase() === computer.toLowerCase() : null,
  };
}

export class Reader {
  constructor(cache, { retryDelay = 5000, detailSession = withNativeDetails } = {}) {
    this.cache = cache;
    this.retryDelay = retryDelay;
    this.detailSession = detailSession;
    this.entries = new Map();
    this.details = new Map();
    this.selection = null;
    this.catalogComplete = false;
    this.detailsComplete = false;
    this.updatedAt = null;
    this.offline = true;
    this.status = { phase: 'idle', current: '', error: null };
    this.generation = 0;
    this.controller = null;
    this.pendingDetails = new Map();
    this.diagramDownloads = null;
    this.usingCachedIndex = false;
  }
  state() {
    const types = {};
    for (const entry of this.entries.values()) types[entry.type] = (types[entry.type] ?? 0) + 1;
    return {
      selection: this.selection, transport: 'direct-tcp', modelListingSupported: true,
      modelReadingSupported: true,
      defaultAuthentication: 'windows-smb',
      credentialVerificationSupported: true, credentialsRequireTLS: false, plaintextRequiresExplicitConsent: true,
      status: this.status, count: this.entries.size, detailCount: this.details.size,
      diagramDownloads: this.diagramDownloads,
      catalogComplete: this.catalogComplete, detailsComplete: this.detailsComplete, updatedAt: this.updatedAt,
      missingTypeCount: this.status.phase === 'partial' ? this.retryCatalog?.classes.size ?? 0 : 0,
      types, offline: this.selection !== null && this.offline,
      searchScope: this.offline ? 'Searching only the saved local copy.' :
        `${this.usingCachedIndex ? 'Names from the saved copy are also included. ' : ''}Searching loaded names and opened details.${this.catalogComplete ? '' : ` The index is not yet complete. ${this.status.current}`}`,
    };
  }
  async openOffline(selection, detailLoader = loadNativeDetail, logger = console) {
    const cached = await this.cache.load(selection);
    if (!cached) throw Object.assign(new Error('There is no local copy of this model yet.'), { status: 404 });
    const entries = new Map(cached.entries.map(entry => [entry.id, entry]));
    const details = new Map(cached.details);
    this.cancelRetry();
    this.controller?.abort();
    this.controller = new AbortController();
    this.diagramDownloads = null;
    this.generation++;
    this.selection = cached.selection;
    this.entries = entries;
    this.details = details;
    this.updatedAt = cached.updatedAt;
    this.catalogComplete = cached.complete;
    this.detailsComplete = cached.detailsComplete;
    this.offline = true;
    this.detailLoader = detailLoader;
    this.nativeContext = null;
    this.status = { phase: 'idle', current: '', error: null };
    this.pendingDetails = new Map();
    this.retryCatalog = null;
    this.diagramJob = this.downloadDiagrams(this.controller.signal, logger);
  }
  async openNative(selection, catalogLoader, detailLoader, logger, missingOnly = false, newCopy = false, retryCount = 0) {
    if (newCopy) selection = { ...selection, copyId: randomUUID() };
    if (!newCopy && selection.copyId && !selection.localName) {
      if (this.offline || !this.selection || identity(selection) !== identity(this.selection))
        throw Object.assign(new Error('Saved copies are read-only. Open the source model online instead.'), { status: 409 });
      selection = this.selection;
    }
    const retry = missingOnly ? this.retryCatalog : null;
    if (missingOnly && (!retry || this.offline || this.status.phase !== 'partial' ||
        ['server','repository','model','modelId'].some(key => selection[key] !== this.selection?.[key])))
      throw Object.assign(new Error('The list of missing types is unavailable for this model.'), { status: 409 });
    this.cancelRetry();
    this.retryCatalog = null;
    this.controller?.abort();
    const controller = new AbortController(), generation = ++this.generation;
    this.controller = controller;
    this.diagramDownloads = null;
    this.status = { phase: 'connecting', current: 'Windows connection and model context…', error: null };
    let cached, copyVersions;
    try {
      if (newCopy) copyVersions = await this.cache.loadCopyVersions();
      else if (!retry && selection.modelId) cached = await this.cache.load(selection);
    }
    catch {
      const error = new ModelReadError('MODEL_CACHE', 'The saved index cannot be loaded. No data was overwritten.', 500);
      if (generation === this.generation) this.status = { phase: 'error', current: '', error: error.message };
      logger.error({ event: 'native-model-cache', code: error.code });
      throw error;
    }
    if (generation !== this.generation) throw Object.assign(new Error('The model selection has changed.'), { status: 409 });
    const indexed = retry?.indexed ?? new Map();
    let ready = false, persisting = false, accept, decline;
    const opened = new Promise((resolve, reject) => { accept = resolve; decline = reject; });
    const current = () => {
      if (generation !== this.generation || controller.signal.aborted) throw Object.assign(new Error('The model selection has changed.'), { status: 409 });
    };
    this.job = catalogLoader(selection, {
      signal: controller.signal,
      retryClasses: retry?.classes, previousSchema: retry?.schemaClasses,
      onReady: metadata => {
        current();
        if (retry && (metadata.modelId !== selection.modelId || metadata.contextId !== this.nativeContext))
          throw new ModelReadError('MODEL_CHANGED', 'The model context has changed. Reload the entire catalog.');
        this.selection = { ...selection, modelId: metadata.modelId };
        if (newCopy) {
          const now = new Date();
          const date = [now.getFullYear() % 100, now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('');
          const key = `${identity({ ...this.selection, copyId: undefined })}:${date}`;
          const version = (copyVersions.get(key) ?? 0) + 1;
          copyVersions.set(key, version);
          this.selection.downloadName = this.selection.localName =
            `${selection.repository} / ${selection.model} _${date}${version > 1 ? `_v${version}` : ''}`;
        }
        this.nativeContext = metadata.contextId;
        this.detailLoader = detailLoader;
        const previous = cached?.selection.modelId === metadata.modelId ? cached : null;
        if (!retry) {
          this.entries = new Map((previous?.entries ?? []).map(entry => [entry.id, entry]));
          this.details = new Map(previous?.details ?? []);
          this.usingCachedIndex = !!previous;
        }
        this.pendingDetails = new Map();
        this.catalogComplete = this.detailsComplete = false;
        this.offline = false;
        this.updatedAt = new Date().toISOString();
        this.status = { phase: 'loading', current: 'Loading diagrams…', error: null };
        ready = true;
        accept();
      },
      progress: progress => {
        current();
        const type = progress.current.replace(/^_Ent2_/, '');
        this.status.current = progress.attempt > 1
          ? `Deferred types: ${type} · attempt ${progress.attempt}/${progress.maxAttempts} · ${progress.lastError}`
          : `${progress.completed + 1}/${progress.total}: ${type}`;
      },
      onBatch: batch => {
        current();
        if (retry && indexed.size + batch.length > 200000)
          throw new ModelReadError('MODEL_SIZE', 'The model exceeds the supported limit of 200000 objects. The index is incomplete.');
        for (const entry of batch) {
          indexed.set(entry.id, entry);
          this.entries.set(entry.id, entry);
        }
      },
      onClassError: failure => {
        current();
        logger.error({ event: 'native-model-class', ...failure });
      },
    }).then(async result => {
      current();
      if (!ready) throw new Error('Native reader did not validate the model context.');
      this.catalogComplete = result.complete;
      if (result.complete) {
        this.entries = indexed;
        this.details = new Map([...this.details].filter(([id]) => indexed.has(id)));
        this.usingCachedIndex = false;
      }
      this.updatedAt = new Date().toISOString();
      persisting = true;
      await this.persist();
      persisting = false;
      current();
      if (!result.complete && result.errors?.length && result.schemaClasses)
        this.retryCatalog = { indexed, schemaClasses: result.schemaClasses, classes: new Set(result.errors.map(error => error.className)) };
      this.status = result.complete ? { phase: 'ready', current: '', error: null } : {
        phase: 'partial', current: '', error: `Incomplete types after repeated attempts: ${(result.errors ?? []).map(error => `${error.className.replace(/^_Ent2_/, '')} (${error.code})`).join(', ')}.`,
      };
      logger.info?.({event:result.complete ? 'catalog-ready' : 'catalog-partial'});
      if (result.complete) this.diagramJob = this.downloadDiagrams(controller.signal, logger);
      if (this.retryCatalog) this.scheduleRetry(catalogLoader, detailLoader, logger, retryCount);
    }).catch(error => {
      const safe = error instanceof ModelReadError ? error :
        new ModelReadError('MODEL_READ', 'Direct model reading or saving its copy failed. The loaded portion is not marked as a complete model.');
      decline(safe);
      if (generation !== this.generation || controller.signal.aborted) return;
      if (retry && !persisting && (isTransientRead(safe.code) || ['MODEL_CONNECTION','MODEL_TIMEOUTS','MODEL_TIME_LIMIT'].includes(safe.code))) {
        this.retryCatalog = retry;
        this.status = { phase: 'partial', current: '', error: safe.message };
        logger.error({ event: 'native-model-content', code: safe.code, ...(safe.serverCode ? { serverCode: safe.serverCode } : {}) });
        this.scheduleRetry(catalogLoader, detailLoader, logger, retryCount);
        return;
      }
      this.status = { phase: 'error', current: this.status.current, error: safe.message };
      logger.error({ event: 'native-model-content', code: safe.code, ...(safe.serverCode ? { serverCode: safe.serverCode } : {}) });
    });
    await opened;
  }
  cancelRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
  scheduleRetry(catalogLoader, detailLoader, logger, retryCount) {
    this.cancelRetry();
    if (retryCount >= maxAutomaticRetries) {
      this.status.retriesStopped = true;
      this.status.error += ' Automatic retries stopped. Use Load missing types to try again.';
      return;
    }
    const generation = this.generation;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (generation !== this.generation || !this.retryCatalog || this.offline) return;
      this.openNative(this.selection, catalogLoader, detailLoader, logger, true, false, retryCount + 1).catch(error => {
        if (generation === this.generation)
          logger.error({ event: 'native-model-retry', code: error.code ?? 'MODEL_READ' });
      });
    }, this.retryDelay);
    this.retryTimer.unref();
  }
  persist() {
    return this.cache.save({ version: 1, selection: this.selection, entries: [...this.entries.values()],
      details: [...this.details], complete: this.catalogComplete, detailsComplete: this.detailsComplete, updatedAt: this.updatedAt });
  }
  async downloadDiagrams(signal, logger) {
    const diagrams = [...this.entries.values()].filter(entry => isDiagram(entry.type));
    await this.downloadDetails(diagrams, signal, logger, this, 'diagramDownloads');
    if (signal.aborted || this.diagramDownloads.stopped) return;

    const owners = new Map(), probes = new Map();
    for (const entry of diagrams) {
      if (entry.type !== 'Object Sequence Diagram' && entry.nativeClass !== '_Ent2_ObjectSequenceDiagram') continue;
      const detail = this.details.get(entry.id);
      for (const owner of sequenceOwners(detail.relations ?? [])) owners.set(owner.id, owner);
      for (const symbol of detail.diagram?.symbols ?? [])
        if (symbol.nativeClass === '_Ent2_OSDProbe' && symbol.target) owners.set(symbol.target.id, symbol.target);
    }
    if (!owners.size) return;
    await this.downloadDetails([...owners.values()], signal, logger, this.diagramDownloads, 'references');
    if (signal.aborted || this.diagramDownloads.references.stopped) return;
    for (const id of owners.keys())
      for (const probe of sequenceProbes(this.details.get(id).relations ?? [])) probes.set(probe.id, probe);
    if (probes.size) await this.downloadDetails([...probes.values()], signal, logger, this.diagramDownloads, 'references');
  }
  async downloadDetails(entries, signal, logger, state, key) {
    let queue = entries.filter(entry => !this.hasUsableDetail(entry.id));
    const errors = new Map();
    const total = entries.length + (state[key]?.total ?? 0);
    const progress = state[key] = {
      total, saved: total - queue.length, get failed() { return [...errors.values()]; },
    };
    const options = {signal, timeoutMs:60000, cacheExportClass:true, classCache:new Map(), exportClassCache:new Map()};
    let next = 0, attempt = 1, remaining = [], connectionFailed = false;
    const worker = async () => {
      while (!signal.aborted && !connectionFailed && next < queue.length) {
        let entry = queue[next++];
        let connected = false;
        const consume = async read => {
          connected = true;
          while (!signal.aborted) {
            await this.detail(entry.id, false, read);
            progress.saved++;
            errors.delete(entry.id);
            if (!read || connectionFailed || next===queue.length) break;
            entry=queue[next++];
          }
        };
        try {
          if (this.detailLoader === loadNativeDetail && (!this.offline || (this.selection?.modelId && entry.nativeId && entry.nativeClass))
              && !this.hasUsableDetail(entry.id) && !this.pendingDetails.has(entry.id)) {
            await this.detailSession(this.selection,this.nativeContext,consume,options);
          } else await consume();
        } catch (error) {
          if (signal.aborted) return;
          const retry = attempt <= maxAutomaticRetries && !isPermanentReadError(error);
          if (!connected) connectionFailed = true;
          if (retry) remaining.push(entry);
          errors.set(entry.id, `${entry.name} · #${attempt}: ${error.message}`);
          logger.error({event:`${key === 'references' ? 'reference' : 'diagram'}-download-${retry ? 'requeued' : 'failed'}`,code:error.code ?? 'MODEL_READ',attempt,
            status:error.status,serverCode:error.serverCode,source:error.stack?.match(/[/\\]([\w-]+\.mjs:\d+:\d+)\)?(?:\n|$)/)?.[1]});
        }
      }
    };
    while (!signal.aborted && queue.length) {
      await Promise.all(Array.from({length:Math.min(maxConcurrentReads, queue.length)}, worker));
      if (signal.aborted) return;
      if (!remaining.length) break;
      if (connectionFailed) {
        remaining = remaining.concat(queue.slice(next));
        connectionFailed = false;
      }
      queue=remaining; remaining=[]; next=0;
      try { await delay(Math.min(60000,this.retryDelay * 2 ** Math.min(attempt-1,12)),undefined,{signal}); }
      catch(error) { if(signal.aborted)return; throw error; }
      attempt++;
    }
    if (errors.size) progress.stopped = true;
  }
  hasUsableDetail(id) {
    const detail = this.details.get(id);
    if (!detail) return false;
    if (this.offline) return true;
    const needsUml = ['_Ent2_ClassDiagram', '_Ent2_ObjectSequenceDiagram'].includes(this.entries.get(id)?.nativeClass) &&
      detail?.diagram?.schemaVersion !== 3;
    const needsTables = this.entries.get(id)?.nativeClass === '_Ent2_TableRelationshipsDiagram' &&
      (!detail?.diagram?.tableData || detail.diagram.symbols.some(symbol => symbol.nativeClass === '_Ent2_TRDView' &&
        !detail.diagram.tableData.tables.some(table => table.id === symbol.id)));
    const needsStates = this.entries.get(id)?.nativeClass === '_Ent2_StateDiagram' && detail?.diagram?.schemaVersion !== 1;
    return !(needsUml || needsTables || needsStates);
  }
  async detail(id, refresh = false, sessionRead) {
    if (this.pendingDetails.has(id)) return this.pendingDetails.get(id);
    if (!refresh && this.hasUsableDetail(id)) return { ...cachedDetailForDisplay(this.details.get(id)), cached: true };
    const entry = this.entries.get(id);
    if (this.offline && this.selection?.copyId && refresh && this.details.has(id))
      throw Object.assign(new Error('Saved details cannot be replaced in this local copy.'), { status: 409 });
    if (this.offline && (!this.selection?.modelId || !entry?.nativeClass || !entry.nativeId))
      throw Object.assign(new Error('This older copy lacks the identifiers needed to load the remaining details. Open the model online.'), { status: refresh ? 409 : 404 });
    const generation = this.generation, selection = this.selection, signal = this.controller?.signal;
    const operation = (async () => {
      const result = sessionRead ? await sessionRead(entry) : await this.detailLoader(selection, entry, this.nativeContext, {signal});
      if (signal?.aborted || generation !== this.generation) throw Object.assign(new Error('The model selection changed while reading.'), { status: 409 });
      const extra=new Map();
      const remember=entry=>{if(entry)extra.set(entry.id,entry);};
      for (const relation of result.relations ?? []) remember(relation.item);
      for (const symbol of result.diagram?.symbols ?? []) {
        remember(symbol.target);
      }
      for (const item of result.diagram?.uml?.classes ?? []) {
        for (const member of [...item.attributes, ...item.operations])
          remember(member.target);
      }
      for (const table of result.diagram?.tableData?.tables ?? []) {
        for (const column of table.columns)
          remember(column.target);
      }
      this.updatedAt = new Date().toISOString();
      if (this.offline || this.catalogComplete) {
        await this.cache.saveDetail(selection,id,result,[entry,...extra.values()],this.updatedAt);
        if (signal?.aborted || generation!==this.generation) throw Object.assign(new Error('The model selection changed while saving.'),{status:409});
      }
      this.details.set(id,result);
      for(const [key,value] of extra)if(!this.entries.has(key))this.entries.set(key,value);
      if(!this.offline && !this.catalogComplete)await this.persist();
      return result;
    })();
    this.pendingDetails.set(id, operation);
    try { return await operation; }
    finally { if (generation === this.generation) this.pendingDetails.delete(id); }
  }
}

async function body(request) {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (Buffer.byteLength(text) > 16384) throw Object.assign(new Error('The request is too large.'), { status: 413 });
  }
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}

export async function checkRelease(currentVersion, fetchRelease = fetch) {
  const response = await fetchRelease('https://api.github.com/repos/DITEC-dobnak/SelectReader/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SelectReader' },
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub Releases: HTTP ${response.status}`);
  const release = await response.json();
  if (release.draft || release.prerelease) return null;
  const latest = /^v?(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
  if (!latest || !/^\d+\.\d+\.\d+$/.test(currentVersion)) throw new Error('Invalid Reader version format.');
  const installed = currentVersion.split('.').map(Number);
  const difference = latest.split('.').map((part, i) => Number(part) - installed[i]).find(delta => delta !== 0);
  return difference > 0 ? latest : null;
}

export function createServer(defaultReader, cache, {
  port = 4317, directList = listDatastores, prepareLogin = prepareAuthentication, checkLogin = verifyCredentials,
  identityProvider = currentWindowsIdentity, windowsConnect = authenticateWindowsShare, logger = console,
  directModels = listModels, releaseProvider = checkRelease,
  openBrowserUrl = url => new Promise((resolve,reject) => {
    const child = spawn('explorer.exe',[url],{stdio:'ignore',windowsHide:true});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve();});
  }),
  nativeCatalog = loadNativeCatalog, nativeDetail = loadNativeDetail,
  markdownExport = new ExportJob(path.join(dataDirectory(), 'exports')),
  folderPicker = chooseExportFolder, folderOpener = openExportFolder,
  onExit, idleMs = 15000, desktop = false, desktopIdleMs = 2000, registeredPages = new Set(),
} = {}) {
  const views = new Set();
  const windows = new Map();
  const defaultWindow = {reader:defaultReader};
  let exportWindow = defaultWindow;
  function disposeWindow(id, context) {
    clearTimeout(context.releaseTimer);
    context.reader.cancelRetry();
    context.reader.generation++;
    context.reader.controller?.abort();
    windows.delete(id);
    if (context === exportWindow && !markdownExport.state.active) exportWindow = defaultWindow;
  }
  let packageInfo;
  let releaseCheck, nextReleaseCheck = 0;
  let releaseChecking = false;
  const releaseStatus = async (force = false) => {
    packageInfo ??= readFile(path.join(root, 'package.json'), 'utf8')
      .then(text => JSON.parse(text));
    if (!releaseCheck || (!releaseChecking && (force || Date.now() >= nextReleaseCheck))) {
      nextReleaseCheck = Date.now() + 60 * 60 * 1000;
      releaseChecking = true;
      releaseCheck = packageInfo.then(info => releaseProvider(info.version))
        .finally(() => { releaseChecking = false; });
    }
    return { available: await releaseCheck, current: (await packageInfo).version };
  };
  const desktopSessions = new Set();
  let idleTimer, desktopTimer, ending = false;
  const cancelIdle = () => { clearTimeout(idleTimer); idleTimer = null; };
  const finish = command => {
    ending = true;
    cancelIdle();
    clearTimeout(desktopTimer);
    onExit(command);
    // A browser preconnect or unfinished request can otherwise keep server.close() waiting.
    server.closeAllConnections();
  };
  const scheduleIdle = (desktopClose = false, confirmedExport = false) => {
    cancelIdle();
    if (ending || views.size) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (markdownExport.state.active && confirmedExport) {
        markdownExport.cancel();
        confirmedExport = false;
      }
      if (markdownExport.state.active || pickingFolder) scheduleIdle(desktopClose, confirmedExport);
      else finish('stop');
    }, desktopClose ? desktopIdleMs : idleMs);
    idleTimer.unref();
  };
  let checkingCredentials = false;
  // Edge can close without sending pagehide. Its shared worker lives only as long
  // as at least one Reader window, including minimized windows.
  const waitForDesktop = delay => {
    clearTimeout(desktopTimer);
    if (ending || desktopSessions.size) return;
    desktopTimer = setTimeout(() => {
      views.clear();
      if (!idleTimer) scheduleIdle(true);
    }, delay);
    desktopTimer.unref();
  };
  let pickingFolder = false;
  const json = (response, status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };
  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const activePort = server.address()?.port ?? port;
      const origins = [`http://127.0.0.1:${activePort}`, `http://localhost:${activePort}`];
      if (!origins.includes(`http://${request.headers.host}`)) return json(response, 403, { error: 'Host not allowed.' });
      if (request.headers.origin && !origins.includes(request.headers.origin))
        return json(response, 403, { error: 'Request origin not allowed.' });
      const url = new URL(request.url, `http://127.0.0.1:${activePort}`);
      if (ending) return json(response, 503, {error:'Reader is shutting down.'});
      const id = request.headers['x-reader-window'];
      let context = defaultWindow;
      if (id !== undefined) {
        if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))
          return json(response,400,{error:'Invalid window identifier.'});
        context = windows.get(id);
        if (!context) {
          context = {reader:new Reader(cache)};
          windows.set(id,context);
        }
      }
      const reader = context.reader;
      if (request.method === 'GET') {
        if (url.pathname === '/api/update') {
          return json(response, 200, await releaseStatus());
        }
        if (url.pathname === '/api/health') return json(response, 200, { app: 'select-architect-reader', version: 2, transport: 'direct-tcp' });
        if (desktop && onExit && url.pathname === '/api/reader/windows') {
          if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response,403,{error:'The local interface is required.'});
          clearTimeout(desktopTimer);
          cancelIdle();
          desktopSessions.add(response);
          response.once('close', () => {
            desktopSessions.delete(response);
            waitForDesktop(desktopIdleMs);
          });
          response.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-store'});
          return response.write('retry: 300\n\n');
        }
        if (url.pathname === '/api/state') {
          clearTimeout(context.releaseTimer);
          context.page = url.searchParams.get('view');
          if (onExit && url.searchParams.has('view')) {
            if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response,403,{error:'The local interface is required.'});
            const view = url.searchParams.get('view');
            if (!/^[0-9a-f-]{36}$/i.test(view)) return json(response,400,{error:'Invalid tab identifier.'});
            views.add(view);
            cancelIdle();
          }
          return json(response, 200, { ...reader.state(), markdownExport: context===exportWindow ? markdownExport.state : {phase:'idle'}, lifecycle: !!onExit, desktop,
            windowRegistered: registeredPages.has(url.searchParams.get('view')) });
        }
        if (url.pathname === '/api/current-identity') {
          const identity = await identityProvider();
          return json(response, 200, {
            username: identity.username, domain: identity.domain, qualifiedUsername: identity.qualifiedUsername,
            source: 'windows-process', isLocalAccount: identity.isLocalAccount,
          });
        }
        if (url.pathname === '/api/history') return json(response, 200, await cache.history());
        if (url.pathname === '/api/changelog')
          return json(response,200,{markdown:await readFile(path.join(root,'CHANGELOG.md'),'utf8')});
        if (url.pathname === '/api/search') {
          const type = url.searchParams.get('type');
          const kind = url.searchParams.get('kind') ?? '';
          if (!type?.trim() && kind !== 'relationships') return json(response, 400, { error: 'Select a specific object type.' });
          const offset = Number(url.searchParams.get('offset') ?? 0);
          if (!Number.isSafeInteger(offset) || offset < 0) return json(response, 400, { error: 'Invalid pagination.' });
          return json(response, 200, search(reader.entries, reader.details, {
            query: url.searchParams.get('q') ?? '', kind: kind === 'relationships' ? '' : kind,
            type: kind === 'diagrams' && type === '*' ? '' : type ?? '', offset, limit: Infinity,
            showAttributes: url.searchParams.get('attributes') !== 'false', showOperations: url.searchParams.get('operations') !== 'false',
          }));
        }
        if (url.pathname.startsWith('/api/item/')) {
          const id = validateId(decodeURIComponent(url.pathname.slice('/api/item/'.length)));
          if (!reader.entries.has(id)) return json(response, 404, { error: 'The object is not in the local catalog.' });
          return json(response, 200, { entry: reader.entries.get(id), detail: await reader.detail(id, url.searchParams.get('refresh') === '1') });
        }
        const assets = {
          '/': ['index.html', 'text/html'], '/app.mjs': ['app.mjs', 'text/javascript'],
          '/diagram.mjs': ['diagram.mjs', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
          '/uml.mjs': ['uml.mjs', 'text/javascript'], '/relationships.mjs': ['relationships.mjs', 'text/javascript'],
          '/searchable-select.mjs': ['searchable-select.mjs', 'text/javascript'],
          '/changelog.mjs': ['changelog.mjs', 'text/javascript'],
          '/tab-order.mjs': ['tab-order.mjs', 'text/javascript'],
          '/desktop-windows.js': ['desktop-windows.js', 'text/javascript'],
        };
        const asset = assets[url.pathname];
        if (asset) {
          let data = await readFile(path.join(root, 'web', asset[0]));
          if (desktop && asset[0] === 'index.html')
            data = data.toString('utf8').replace('<title>Select Reader</title>', `<title>Select Reader [${process.pid}:${randomUUID()}]</title>`);
          response.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
          return response.end(data);
        }
        return json(response, 404, { error: 'Not found.' });
      }
      if (request.method !== 'POST') return json(response, 405, { error: 'Unsupported method.' });
      if (!request.headers['content-type']?.startsWith('application/json')) return json(response, 415, { error: 'application/json is required.' });
      const input = await body(request);
      if (desktop && url.pathname === '/api/update/download') {
        if (!origins.includes(request.headers.origin)) return json(response,403,{error:'Open updates from the local interface.'});
        const {available} = await releaseStatus();
        if (!available || !/^\d+\.\d+\.\d+$/.test(available) || available!==input?.version)
          return json(response,409,{error:'The available release has changed. Check for updates again.'});
        const releases = 'https://github.com/DITEC-dobnak/SelectReader/releases';
        await openBrowserUrl(`${releases}/tag/v${available}`);
        await openBrowserUrl(`${releases}/download/v${available}/SelectReader-Setup-${available}-win-x64.exe`);
        return json(response,200,{opened:true});
      }
      if (url.pathname === '/api/update') {
        if (!origins.includes(request.headers.origin)) return json(response,403,{error:'Check for updates from the local interface.'});
        return json(response,200,await releaseStatus(true));
      }
      if (url.pathname === '/api/reader/leave') {
        if (!origins.includes(request.headers.origin)) return json(response,403,{error:'The local interface is required.'});
        registeredPages.delete(input?.view);
        const departed = windows.get(input.windowId);
        if (departed && departed.page === input.view) {
          clearTimeout(departed.releaseTimer);
          departed.releaseTimer = setTimeout(()=>{
            if (departed===exportWindow && input.confirmedExport && markdownExport.state.active) markdownExport.cancel();
            disposeWindow(input.windowId,departed);
          },15000);
          departed.releaseTimer.unref();
        }
        if (onExit && views.delete(input?.view)) {
          const desktopClose = desktop && input.desktopClose === true;
          scheduleIdle(desktopClose, desktopClose && input.confirmedExport === true);
        }
        return json(response,200,{accepted:true});
      }
      if (onExit && ['/api/reader/stop','/api/reader/restart'].includes(url.pathname)) {
        if (!origins.includes(request.headers.origin)) return json(response,403,{error:'Control Reader only from the local interface.'});
        if (markdownExport.state.active || pickingFolder) return json(response,409,{error:'Finish or stop the export and close the folder picker first.'});
        ending = true;
        response.once('finish', () => finish(url.pathname.endsWith('/restart') ? 'restart' : 'stop'));
        return json(response,202,{accepted:true});
      }
      if (url.pathname === '/api/compare/diagram') {
        if (!origins.includes(request.headers.origin)) return json(response,403,{error:'Use the local comparison interface.'});
        const selection=validateSelection(input.selection),id=validateId(input.id);
        return json(response,200,await cache.loadDiagram(selection,id));
      }
      if (url.pathname === '/api/compare') {
        if (!origins.includes(request.headers.origin)) return json(response,403,{error:'Compare copies only from the local interface.'});
        let a,b;
        try { a=validateSelection(input?.left); b=validateSelection(input?.right); }
        catch(error) { return json(response,400,{error:error.message}); }
        if(identity(a)===identity(b)) return json(response,400,{error:'Choose two different local copies.'});
        const copies=await Promise.all([cache.load(a),cache.load(b)]);
        if(!copies.every(readyToCompare)) return json(response,409,{error:'Both copies must have a complete catalog and all diagrams saved.'});
        return json(response,200,compareCopies(...copies));
      }
      if (url.pathname === '/api/cache/remove' || url.pathname === '/api/cache/rename') {
        const renaming = url.pathname.endsWith('/rename');
        if (!origins.includes(request.headers.origin)) return json(response, 403, { error: 'Manage copies only from the local interface.' });
        const selection = validateSelection(input);
        if (renaming && (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 500 || /[\u0000-\u001f]/.test(input.name)))
          return json(response, 400, { error: 'Enter a local copy name (1–500 characters).' });
        const labelOnly = renaming && !!selection.copyId;
        if (!labelOnly && [defaultWindow,...windows.values()].some(other => other!==context && other.reader.selection &&
            identity(other.reader.selection)===identity(selection)))
          return json(response,409,{error:'This model is open in another window. Close it there first.'});
        if (!labelOnly && reader.selection && identity(reader.selection) === identity(selection)) {
          if (!input.closeActive) return json(response, 409, { error: 'The copy belongs to an open model. Confirm closing it first.' });
          reader.cancelRetry();
          reader.controller?.abort();
          const generation = reader.generation + 1;
          Object.assign(reader, new Reader(cache), { generation });
        }
        try {
          if (renaming) {
            const renamed = await cache.renameCopy(selection, input.name.trim());
            if (labelOnly) for (const {reader: open} of [defaultWindow,...windows.values()]) {
              if (open.selection?.copyId === renamed.copyId) open.selection.localName = renamed.localName;
            }
            return json(response, 200, { selection: renamed });
          }
          await cache.remove(selection);
        }
        catch (error) {
          if (error.code === 'ENOENT') return json(response, 404, { error: 'The local copy no longer exists.' });
          throw error;
        }
        return json(response, 200, { removed: true });
      }
      if (['/api/export/start', '/api/export/cancel', '/api/export/folder', '/api/export/open-folder'].includes(url.pathname)) {
        if (!origins.includes(request.headers.origin)) return json(response, 403, { error: 'Control exports only from the local interface.' });
        if (url.pathname.endsWith('/folder')) {
          if (pickingFolder || markdownExport.state.active) return json(response, 409, {error:'The folder picker is currently unavailable.'});
          pickingFolder = true;
          try {
            const folder = await folderPicker();
            if (folder) context.selectedExportFolder = folder;
            return json(response, 200, {folder});
          } finally { pickingFolder = false; }
        }
        if (url.pathname.endsWith('/cancel')) {
          if (context!==exportWindow) return json(response,409,{error:'This window has no export to cancel.'});
          markdownExport.cancel();
        }
        else {
          if (input.folder && input.folder !== context.selectedExportFolder)
            return json(response, 400, {error:'Select the destination folder again.'});
          if (url.pathname.endsWith('/open-folder')) {
            await folderOpener(input.folder || markdownExport.base, !input.folder);
            return json(response, 200, {opened:true});
          }
          if (markdownExport.state.active && context!==exportWindow)
            return json(response,409,{error:'An export is running in another window.'});
          if (input.resume && context!==exportWindow) return json(response,409,{error:'This window has no export to resume.'});
          markdownExport.start(reader, input.resume === true, input.folder || markdownExport.base);
          exportWindow = context;
          logger.info?.({event:'export-start'});
          markdownExport.finished?.then(() => {
            const phase = markdownExport.state.phase;
            if (phase === 'failed') logger.error({event:'export-failed'});
            else logger.info?.({event:phase === 'cancelled' ? 'export-cancelled' : 'export-complete'});
          });
        }
        return json(response, 202, markdownExport.state);
      }
      if (url.pathname === '/api/windows-connection') {
        try {
          if (!origins.includes(request.headers.origin)) return json(response, 403, { error: 'Start Windows connections only from the local interface.' });
          const result = await windowsConnect(input?.server);
          if (result.method !== 'windows-smb' || result.shareReadable !== true || result.networkIdentityVerified !== true ||
              typeof result.verifiedUserId !== 'string' || !result.verifiedUserId ||
              result.credentialsRequested !== false || result.persistentMapping !== false)
            throw new Error('Unverified Windows connection');
          return json(response, 200, {
            method: 'windows-smb', shareReadable: true, networkIdentityVerified: true,
            credentialsRequested: false, persistentMapping: false, modelAccessVerified: false, modelReadingSupported: false,
          });
        } catch (error) {
          const safe = error instanceof WindowsShareError ? error : null;
          logger.error({ event: 'windows-authentication', code: safe?.code ?? 'WINDOWS_CONNECTION' });
          return json(response, safe?.status ?? (error?.status === 400 ? 400 : 502), {
            error: safe?.message ?? 'The Windows connection could not be verified; credentials were neither requested nor logged.',
            code: safe?.code ?? 'WINDOWS_CONNECTION',
            ...(safe?.windowsCode !== undefined ? { windowsCode: safe.windowsCode } : {}),
          });
        } finally { if (input && typeof input === 'object') input.password = ''; }
      }
      if (url.pathname === '/api/authentication/prepare' || url.pathname === '/api/authentication/check') {
        const checking = url.pathname.endsWith('/check');
        let ownsCheck = false;
        try {
          if (!origins.includes(request.headers.origin))
            throw new AuthenticationError('AUTH_ORIGIN', 'Account verification is available only from the local application interface.', 403);
          if (checking && checkingCredentials) throw new AuthenticationError('AUTH_BUSY', 'Account verification is already in progress. Wait for the result.', 409);
          if (checking) { checkingCredentials = true; ownsCheck = true; }
          const result = await (checking ? checkLogin(input) : prepareLogin(input));
          const expectedEncryption = input?.allowPlaintext !== true;
          if (result.encrypted !== expectedEncryption || result.mechanism !== 'UserIdent' || !['default', 'user_ident_by_file'].includes(result.context) ||
              (checking ? result.credentialsVerified !== true : result.credentialsRequired !== true))
            throw new AuthenticationError('AUTH_RESPONSE', 'The connection did not return confirmation matching the selected mode.', 502);
          return json(response, 200, {
            encrypted: result.encrypted, plaintextAcknowledged: !expectedEncryption, context: result.context, mechanism: result.mechanism,
            credentialsVerified: checking, credentialsRequired: !checking, modelAccessVerified: false, modelReadingSupported: false,
          });
        } catch (error) {
          const safe = publicAuthenticationError(error);
          logger.error({ event: 'native-authentication', code: safe.code, ...(safe.serverCode ? { serverCode: safe.serverCode } : {}) });
          return json(response, safe.status, { error: safe.message, code: safe.code, ...(safe.serverCode ? { serverCode: safe.serverCode } : {}) });
        } finally {
          if (ownsCheck) checkingCredentials = false;
          if (input && typeof input === 'object') input.password = '';
        }
      }
      if (url.pathname === '/api/repositories' || url.pathname === '/api/direct-repositories')
        return json(response, 200, await directList(input?.server, { port: input?.port ?? 9700 }));
      if (url.pathname === '/api/models') {
        if (!origins.includes(request.headers.origin))
          return json(response, 403, { error: 'Load models only from the local interface.' });
        const selection = validateSelection({ ...input, model: '_' });
        try {
          const result = await directModels(selection.server, selection.repository);
          if (result.complete !== true || !Array.isArray(result.models)) throw new Error('Incomplete model catalog.');
          return json(response, 200, {
            server: selection.server, repository: selection.repository, port: result.port,
            transport: 'direct-tcp', authentication: 'windows-smb', complete: true, elapsedMs: result.elapsedMs,
            models: result.models.map(({ id, name, version }) => ({ id, name, version })),
            modelListingSupported: true, modelReadingSupported: true,
          });
        } catch (error) {
          const safe = error instanceof ModelReadError ? error :
            new ModelReadError('MODEL_CONNECTION', 'Direct model loading failed. Connection details are not disclosed to protect sensitive data.');
          logger.error({ event: 'native-model-list', code: safe.code, ...(safe.serverCode ? { serverCode: safe.serverCode } : {}) });
          return json(response, safe.status, { error: safe.message, code: safe.code, ...(safe.serverCode ? { serverCode: safe.serverCode } : {}) });
        }
      }
      if (url.pathname === '/api/open' || url.pathname === '/api/catalog/missing') {
        const selection = validateSelection(input);
        const missingOnly = url.pathname === '/api/catalog/missing';
        if (!missingOnly && input.offline === true) {
          if (selection.modelId && !origins.includes(request.headers.origin)) return json(response, 403, { error: 'Open models only from the local interface.' });
          await reader.openOffline(selection, nativeDetail, logger);
          logger.info?.({event:'model-open-offline'});
        }
        else {
          if (!origins.includes(request.headers.origin)) return json(response, 403, { error: 'Open models only from the local interface.' });
          await reader.openNative(selection, nativeCatalog, nativeDetail, logger, missingOnly, !missingOnly && input.newCopy === true);
          logger.info?.({event:missingOnly ? 'catalog-retry' : 'model-open-online'});
        }
        return json(response, 200, reader.state());
      }
      return json(response, 404, { error: 'Not found.' });
    } catch (error) {
      const status = error.status ?? (/^(Invalid|Missing)/.test(error.message) ? 400 : 500);
      logger.error({event:'request-failed',status,code:error.code});
      json(response, status, { error: error.message });
    }
  });
  server.once('close', () => {
    clearTimeout(idleTimer);
    for (const [id,context] of windows) disposeWindow(id,context);
  });
  if (desktop && onExit) {
    server.once('listening', () => waitForDesktop(60000));
    server.once('close', () => clearTimeout(desktopTimer));
  }
  return server;
}

async function main(logger) {
  const desktop = process.argv.includes('--desktop');
  const edge = desktop && [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean).map(base => path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(file => existsSync(file));
  if (desktop && !edge) throw new Error('The standalone window requires Microsoft Edge to be installed.');
  const cache = new Cache(path.join(dataDirectory(), '.cache'));
  const reader = new Reader(cache);
  const packaged = process.argv.includes('--desktop-mode');
  const markdownExport = new ExportJob(path.join(dataDirectory(),'exports'));
  const shutdown = command => {
    reader.cancelRetry();
    reader.controller?.abort();
    if (packaged) process.stdin.destroy();
    server.close(async () => {
      await cache.writes;
      await markdownExport.finished;
      process.exitCode = command === 'restart' ? 75 : 0;
      if (packaged) process.exit(process.exitCode);
    });
  };
  const registeredPages = new Set();
  const server = createServer(reader, cache, {logger, desktop: packaged, markdownExport, onExit:shutdown, registeredPages});
  server.once('close', () => logger.info({event:'reader-closed'}));
  let retriedBind = false;
  server.on('error', async error => {
    if (error.code === 'EADDRINUSE') {
      if (packaged && !retriedBind) {
        retriedBind = true;
        setTimeout(() => server.listen(4317,'127.0.0.1'),750);
        return;
      }
      try {
        const response = await fetch('http://127.0.0.1:4317/api/health');
        const health = await response.json();
        if (health.app === 'select-architect-reader' && health.version === 2) {
          console.log('Reader is already running: http://127.0.0.1:4317');
          openWindow();
          return;
        }
      } catch (probeError) { console.error(probeError.message); }
    }
    console.error(`Cannot start the server: ${error.message}`);
    logger.error({event:'server-start-failed',code:error.code});
    process.exitCode = 1;
  });
  server.once('listening', () => {
    if (packaged) {
      createInterface({input:process.stdin}).on('line', command => {
        const seen = /^window-seen ([0-9a-f-]{36})$/.exec(command);
        if (seen) { registeredPages.add(seen[1]); return; }
        if (command !== 'last-window-closed' || !server.listening) return;
        logger.info({event:'desktop-last-window-closed'});
        markdownExport.cancel();
        shutdown('stop');
        server.closeAllConnections();
      });
    }
    logger.info({event:'reader-ready'});
    console.log('Select Reader: http://127.0.0.1:4317 · direct TCP access only');
    console.log('Direct reading of models, properties, relationships and diagram geometry; Windows connection without entering a password in the application.');
    openWindow();
  });
  server.listen(4317, '127.0.0.1');
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
  function openWindow() {
    if (!desktop && !process.argv.includes('--open')) return;
    const url = 'http://127.0.0.1:4317';
    const args = desktop ? [`--app=${url}`, '--new-window', '--start-maximized', '--no-first-run', '--no-default-browser-check','--disable-background-mode',
      `--user-data-dir=${path.join(process.env.LOCALAPPDATA, 'SelectReader', 'Edge')}`] : [url];
    const child = spawn(edge || 'explorer.exe', args, { stdio: 'ignore', detached: !!desktop, windowsHide: !desktop });
    child.on('error', error => {
      console.error(`Could not open the window: ${error.message}`);
      logger.error({event:'window-open-failed',code:error.code});
      if (desktop) {
        process.exitCode = 1;
        if (server.listening) server.close();
      }
    });
    child.unref();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--serve')) {
    const file = diagnosticLog(path.join(dataDirectory(),'logs'));
    const logger = {info:file.info, error(record) { file.error(record); console.error(record); }};
    main(logger).catch(error => {
      logger.error({event:'reader-start-failed',code:error.code});
      console.error(error.message);
      process.exitCode = 1;
    });
  } else {
    // Keep the original Start.cmd console attached across deliberate restarts.
    const launch = open => {
      const child = spawn(process.execPath,[process.argv[1],'--serve',...(open ? ['--open'] : [])],{stdio:'inherit'});
      child.once('error', error => { console.error(error.message); process.exitCode=1; });
      child.once('exit', code => { if(code===75) launch(false); else process.exitCode=code ?? 1; });
    };
    launch(process.argv.includes('--open'));
  }
}
