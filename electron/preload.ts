import { contextBridge, ipcRenderer } from 'electron';
import type { HotkeyAction, StealthStatus, VeilNoteApi } from '../shared/types';

const api: VeilNoteApi = {
  getStealthStatus: () => ipcRenderer.invoke('stealth:get-status'),
  updateStealth: (patch) => ipcRenderer.invoke('stealth:update', patch),
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('window:maximize-toggle'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  verifyScreenShareProtection: () => ipcRenderer.invoke('stealth:verify'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  getApiKeyStatus: () => ipcRenderer.invoke('keys:status'),
  setApiKey: (provider, key) => ipcRenderer.invoke('keys:set', { provider, key }),
  testProviderConnection: (provider, model) =>
    ipcRenderer.invoke('ai:test-connection', { provider, model }),
  listGeminiModels: () => ipcRenderer.invoke('ai:list-gemini-models'),

  listDisplaySources: () => ipcRenderer.invoke('screen:list-sources'),
  captureStealthScreenshot: (options) => ipcRenderer.invoke('screen:capture', options),

  processAudioChunk: (payload) => ipcRenderer.invoke('ai:process-audio', payload),
  processTextDelta: (payload) => ipcRenderer.invoke('ai:process-text', payload),
  instantInterviewAnswer: (payload) => ipcRenderer.invoke('ai:instant-answer', payload),
  auditNotesAgainstTranscript: (payload) => ipcRenderer.invoke('ai:audit-notes', payload),
  translateNotes: (payload) => ipcRenderer.invoke('ai:translate-notes', payload),
  refineNotes: (payload) => ipcRenderer.invoke('ai:refine-notes', payload),
  catchUpRecent: (payload) => ipcRenderer.invoke('ai:catch-up', payload),
  suggestSmartReplies: (payload) => ipcRenderer.invoke('ai:suggest-reply', payload),
  generateSmartTitle: (payload) => ipcRenderer.invoke('ai:generate-title', payload),
  finalizeMeetingNotes: (payload) => ipcRenderer.invoke('ai:finalize', payload),
  askCopilot: (payload) => ipcRenderer.invoke('ai:copilot', payload),
  generateFollowUp: (payload) => ipcRenderer.invoke('ai:followup', payload),
  importAndSummarizeAudioFile: (payload) => ipcRenderer.invoke('ai:import-audio', payload),

  listMeetings: () => ipcRenderer.invoke('meetings:list'),
  loadMeeting: (id) => ipcRenderer.invoke('meetings:load', id),
  saveMeeting: (meeting) => ipcRenderer.invoke('meetings:save', meeting),
  deleteMeeting: (id) => ipcRenderer.invoke('meetings:delete', id),
  saveMeetingAudio: (meetingId, audioBase64, ext) =>
    ipcRenderer.invoke('meetings:save-audio', { meetingId, audioBase64, ext }),
  readAudioDataUrl: (filePath) => ipcRenderer.invoke('meetings:read-audio', filePath),

  exportPdf: (options) => ipcRenderer.invoke('export:pdf', options),
  exportMarkdown: (payload) => ipcRenderer.invoke('export:markdown', payload),
  exportDocument: (payload) => ipcRenderer.invoke('export:document', payload),
  openPathInExplorer: (filePath) => ipcRenderer.invoke('shell:open-path', filePath),
  getSystemDiagnostics: () => ipcRenderer.invoke('system:diagnostics'),
  setLaunchAtLogin: (enabled) => ipcRenderer.invoke('system:set-launch-at-login', enabled),
  openDataFolder: () => ipcRenderer.invoke('system:open-data-folder'),

  onHotkeyAction: (cb: (action: HotkeyAction) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, action: HotkeyAction) => cb(action);
    ipcRenderer.on('hotkey:action', listener);
    return () => ipcRenderer.removeListener('hotkey:action', listener);
  },

  onStealthChanged: (cb: (status: StealthStatus) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, status: StealthStatus) => cb(status);
    ipcRenderer.on('stealth:changed', listener);
    return () => ipcRenderer.removeListener('stealth:changed', listener);
  },
};

contextBridge.exposeInMainWorld('veilnote', api);
