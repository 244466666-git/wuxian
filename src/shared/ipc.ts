export const IPC = {
  providersList: 'providers:list',
  providersSave: 'providers:save',
  providersRemove: 'providers:remove',
  providersTest: 'providers:test',

  agentsList: 'agents:list',
  agentsSave: 'agents:save',
  agentsSetInstructions: 'agents:setInstructions',
  agentsSetReasoningEffort: 'agents:setReasoningEffort',
  agentsRemove: 'agents:remove',

  groupsList: 'groups:list',
  groupsGet: 'groups:get',
  groupsCreate: 'groups:create',
  groupsUpdate: 'groups:update',
  groupsRemove: 'groups:remove',

  messagesSend: 'messages:send',

  workApprovePlan: 'work:approvePlan',
  workRequestChanges: 'work:requestChanges',
  workCancel: 'work:cancel',
  workRetry: 'work:retry',
  workStopAssignment: 'work:stopAssignment',
  workAssignmentDetail: 'work:assignmentDetail',

  approvalsRespond: 'approvals:respond',
  tasksOverview: 'tasks:overview',
  snapshotsRestore: 'snapshots:restore',

  appInfo: 'app:info',
  appChooseDirectory: 'app:chooseDirectory',
  appChooseFiles: 'app:chooseFiles',
  appOpenPath: 'app:openPath',
  appRevealPath: 'app:revealPath',
  appOpenExternal: 'app:openExternal',

  engineEvent: 'engine:event'
} as const
