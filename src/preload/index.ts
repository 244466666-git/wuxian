import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/ipc'
import type { AppApi, EngineEvent } from '../shared/types'

const api: AppApi = {
  providers: {
    list: () => ipcRenderer.invoke(IPC.providersList),
    save: (input) => ipcRenderer.invoke(IPC.providersSave, input),
    remove: (id) => ipcRenderer.invoke(IPC.providersRemove, id),
    test: (input) => ipcRenderer.invoke(IPC.providersTest, input)
  },
  agents: {
    list: () => ipcRenderer.invoke(IPC.agentsList),
    save: (input) => ipcRenderer.invoke(IPC.agentsSave, input),
    setInstructions: (id, instructions) => ipcRenderer.invoke(IPC.agentsSetInstructions, id, instructions),
    setReasoningEffort: (id, effort) => ipcRenderer.invoke(IPC.agentsSetReasoningEffort, id, effort),
    remove: (id) => ipcRenderer.invoke(IPC.agentsRemove, id)
  },
  groups: {
    list: () => ipcRenderer.invoke(IPC.groupsList),
    get: (id) => ipcRenderer.invoke(IPC.groupsGet, id),
    create: (input) => ipcRenderer.invoke(IPC.groupsCreate, input),
    update: (id, input) => ipcRenderer.invoke(IPC.groupsUpdate, id, input),
    remove: (id) => ipcRenderer.invoke(IPC.groupsRemove, id)
  },
  messages: {
    send: (input) => ipcRenderer.invoke(IPC.messagesSend, input)
  },
  work: {
    approvePlan: (workItemId) => ipcRenderer.invoke(IPC.workApprovePlan, workItemId),
    requestChanges: (workItemId, feedback) => ipcRenderer.invoke(IPC.workRequestChanges, workItemId, feedback),
    cancel: (workItemId) => ipcRenderer.invoke(IPC.workCancel, workItemId),
    retry: (workItemId) => ipcRenderer.invoke(IPC.workRetry, workItemId),
    stopAssignment: (assignmentId) => ipcRenderer.invoke(IPC.workStopAssignment, assignmentId),
    assignmentDetail: (assignmentId) => ipcRenderer.invoke(IPC.workAssignmentDetail, assignmentId)
  },
  approvals: {
    respond: (input) => ipcRenderer.invoke(IPC.approvalsRespond, input)
  },
  tasks: {
    overview: () => ipcRenderer.invoke(IPC.tasksOverview)
  },
  snapshots: {
    restore: (snapshotId) => ipcRenderer.invoke(IPC.snapshotsRestore, snapshotId)
  },
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    chooseDirectory: () => ipcRenderer.invoke(IPC.appChooseDirectory),
    chooseFiles: () => ipcRenderer.invoke(IPC.appChooseFiles),
    openPath: (target) => ipcRenderer.invoke(IPC.appOpenPath, target),
    revealPath: (target) => ipcRenderer.invoke(IPC.appRevealPath, target),
    openExternal: (url) => ipcRenderer.invoke(IPC.appOpenExternal, url)
  },
  onEngineEvent: (callback: (event: EngineEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: EngineEvent): void => callback(payload)
    ipcRenderer.on(IPC.engineEvent, listener)
    return () => ipcRenderer.removeListener(IPC.engineEvent, listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
