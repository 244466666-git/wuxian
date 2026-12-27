import { existsSync } from 'node:fs'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { z } from 'zod'
import type { AppEngine } from '../core/engine'
import { IPC } from '../shared/ipc'
import { AGENT_INSTRUCTIONS_MAX_LENGTH } from '../shared/instructions'
import { REASONING_EFFORTS } from '../shared/reasoning'
import type {
  AgentInput,
  AppInfo,
  ApprovalDecisionInput,
  GroupCreateInput,
  GroupUpdateInput,
  ProviderInput,
  ProviderTestInput,
  SendMessageInput
} from '../shared/types'

const flavorSchema = z.enum(['openai', 'anthropic', 'google'])
const modeSchema = z.enum(['confirm', 'auto'])
const policySchema = z.enum(['conservative', 'standard', 'auto'])
const reasoningEffortSchema = z.enum(REASONING_EFFORTS)
const instructionsSchema = z.string().max(AGENT_INSTRUCTIONS_MAX_LENGTH)
const idSchema = z.string().min(1).max(200)

const providerInputSchema: z.ZodType<ProviderInput> = z.object({
  id: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(100),
  flavor: flavorSchema,
  baseUrl: z.string().max(1000),
  apiKey: z.string().max(4000).optional(),
  clearApiKey: z.boolean().optional(),
  modelIds: z.array(z.string().max(300)).max(1000).optional()
})

const providerTestSchema: z.ZodType<ProviderTestInput> = z.object({
  id: z.string().min(1).max(200).optional(),
  name: z.string().max(100).optional(),
  flavor: flavorSchema,
  baseUrl: z.string().max(1000),
  apiKey: z.string().max(4000).optional()
})

const agentInputSchema: z.ZodType<AgentInput> = z.object({
  id: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(60),
  role: z.string().max(100),
  persona: z.string().max(6000),
  instructions: instructionsSchema.optional(),
  providerId: z.string().min(1).max(200),
  model: z.string().min(1).max(300),
  reasoningEffort: reasoningEffortSchema,
  contextWindow: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  avatarColor: z.string().max(32)
})

const groupCreateSchema: z.ZodType<GroupCreateInput> = z.object({
  name: z.string().min(1).max(80),
  topic: z.string().max(4000),
  workspacePath: z.string().max(2000).optional(),
  memberIds: z.array(z.string().min(1).max(200)).min(2).max(40),
  masterMemberId: z.string().min(1).max(200),
  mode: modeSchema,
  toolPolicy: policySchema
})

const groupUpdateSchema: z.ZodType<GroupUpdateInput> = z.object({
  name: z.string().max(80).optional(),
  topic: z.string().max(4000).optional(),
  memberIds: z.array(z.string().min(1).max(200)).max(40).optional(),
  masterMemberId: z.string().min(1).max(200).optional(),
  mode: modeSchema.optional(),
  toolPolicy: policySchema.optional()
})

const sendMessageSchema: z.ZodType<SendMessageInput> = z.object({
  groupId: idSchema,
  text: z.string().min(1).max(40_000),
  mentionIds: z.array(z.string().max(200)).max(40).optional(),
  attachments: z.array(z.string().max(2000)).max(8).optional()
})

const approvalSchema: z.ZodType<ApprovalDecisionInput> = z.object({
  approvalId: idSchema,
  decision: z.enum(['approved', 'denied']),
  note: z.string().max(1000).optional()
})

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    const message = result.error.issues.map((issue) => issue.message).join('；')
    throw new Error(`参数不合法：${message}`)
  }
  return result.data
}

export function registerIpc(engine: AppEngine, appInfo: AppInfo): void {
  ipcMain.handle(IPC.providersList, async () => engine.listProviders())
  ipcMain.handle(IPC.providersSave, async (_event, value: unknown) => engine.saveProvider(parse(providerInputSchema, value)))
  ipcMain.handle(IPC.providersRemove, async (_event, value: unknown) => {
    engine.removeProvider(parse(idSchema, value))
  })
  ipcMain.handle(IPC.providersTest, async (_event, value: unknown) =>
    engine.testProvider(parse(providerTestSchema, value))
  )

  ipcMain.handle(IPC.agentsList, async () => engine.listAgents())
  ipcMain.handle(IPC.agentsSave, async (_event, value: unknown) => engine.saveAgent(parse(agentInputSchema, value)))
  ipcMain.handle(IPC.agentsSetInstructions, async (_event, id: unknown, instructions: unknown) =>
    engine.setAgentInstructions(parse(idSchema, id), parse(instructionsSchema, instructions))
  )
  ipcMain.handle(IPC.agentsSetReasoningEffort, async (_event, id: unknown, effort: unknown) =>
    engine.setAgentReasoningEffort(parse(idSchema, id), parse(reasoningEffortSchema, effort))
  )
  ipcMain.handle(IPC.agentsRemove, async (_event, value: unknown) => {
    engine.removeAgent(parse(idSchema, value))
  })

  ipcMain.handle(IPC.groupsList, async () => engine.listGroups())
  ipcMain.handle(IPC.groupsGet, async (_event, value: unknown) => engine.getGroupDetail(parse(idSchema, value)))
  ipcMain.handle(IPC.groupsCreate, async (_event, value: unknown) =>
    engine.createGroup(parse(groupCreateSchema, value))
  )
  ipcMain.handle(IPC.groupsUpdate, async (_event, id: unknown, value: unknown) =>
    engine.updateGroup(parse(idSchema, id), parse(groupUpdateSchema, value))
  )
  ipcMain.handle(IPC.groupsRemove, async (_event, value: unknown) => {
    engine.removeGroup(parse(idSchema, value))
  })

  ipcMain.handle(IPC.messagesSend, async (_event, value: unknown) =>
    engine.sendMessage(parse(sendMessageSchema, value))
  )

  ipcMain.handle(IPC.workApprovePlan, async (_event, value: unknown) => {
    engine.approvePlan(parse(idSchema, value))
  })
  ipcMain.handle(IPC.workRequestChanges, async (_event, id: unknown, feedback: unknown) => {
    engine.requestChanges(parse(idSchema, id), z.string().min(1).max(4000).parse(feedback))
  })
  ipcMain.handle(IPC.workCancel, async (_event, value: unknown) => {
    await engine.cancelWork(parse(idSchema, value))
  })
  ipcMain.handle(IPC.workRetry, async (_event, value: unknown) => {
    engine.retryWork(parse(idSchema, value))
  })
  ipcMain.handle(IPC.workStopAssignment, async (_event, value: unknown) => {
    await engine.stopAssignment(parse(idSchema, value))
  })
  ipcMain.handle(IPC.workAssignmentDetail, async (_event, value: unknown) =>
    engine.assignmentDetail(parse(idSchema, value))
  )

  ipcMain.handle(IPC.approvalsRespond, async (_event, value: unknown) => {
    engine.respondApproval(parse(approvalSchema, value))
  })
  ipcMain.handle(IPC.tasksOverview, async () => engine.taskOverview())
  ipcMain.handle(IPC.snapshotsRestore, async (_event, value: unknown) =>
    engine.restoreSnapshot(parse(idSchema, value))
  )

  ipcMain.handle(IPC.appInfo, async () => appInfo)
  ipcMain.handle(IPC.appChooseDirectory, async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const result = owner
      ? await dialog.showOpenDialog(owner, { properties: ['openDirectory'], title: '选择群工作区文件夹' })
      : await dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择群工作区文件夹' })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.appChooseFiles, async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const result = owner
      ? await dialog.showOpenDialog(owner, { properties: ['openFile', 'multiSelections'], title: '添加附件' })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], title: '添加附件' })
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle(IPC.appOpenPath, async (_event, value: unknown) => {
    const target = z.string().min(1).max(2000).parse(value)
    if (!existsSync(target)) throw new Error('文件或文件夹不存在。')
    const error = await shell.openPath(target)
    if (error) throw new Error(error)
  })
  ipcMain.handle(IPC.appRevealPath, async (_event, value: unknown) => {
    const target = z.string().min(1).max(2000).parse(value)
    if (!existsSync(target)) throw new Error('文件或文件夹不存在。')
    shell.showItemInFolder(target)
  })
  ipcMain.handle(IPC.appOpenExternal, async (_event, value: unknown) => {
    const raw = z.string().min(1).max(4000).parse(value)
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new Error('不是有效的链接。')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('只能打开 http/https 链接。')
    await shell.openExternal(url.toString())
  })
}
